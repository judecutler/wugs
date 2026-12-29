"""Starts the real wugs app and drives it through WebDriver.

The app is the debug build with its Rust backend and the system's webview
(WebKitGTK on Linux, WebView2 on Windows), its page served by vite so a test
can also import the app's own modules. `tauri-driver` speaks to the
platform's driver (WebKitWebDriver, msedgedriver). Standard library only.
"""

import base64
import json
import os
import shutil
import signal
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DESKTOP = Path(__file__).resolve().parents[2]
WINDOWS = os.name == "nt"
APP = DESKTOP / "src-tauri" / "target" / "debug" / ("wugs-desktop.exe" if WINDOWS else "wugs-desktop")
PORT, NATIVE = 4488, 4489

# In every script: the app's modules and a few hands.
HANDS = """
const api = await import('/src/api.ts');
const store = await import('/src/store.ts');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { window.__waiting = what; for (let i = 0; i < 200; i++) { const v = f(); if (v) return v; await wait(100); } throw new Error('waited in vain for ' + what); };
const show = async (id) => { const { SHOW_PANEL } = await import('/src/panels/panel.ts'); window.dispatchEvent(new CustomEvent(SHOW_PANEL, { detail: id })); return until(() => { const e = document.querySelector('.panel-' + id); return e && e.offsetParent ? e : null; }, 'the panel ' + id); };
const button = (root, text) => [...root.querySelectorAll('button')].find((b) => b.offsetParent && !b.disabled && b.textContent.trim().startsWith(text));
const press = async (root, text) => { const b = await until(() => button(root, text), 'the button ' + text); b.click(); return b; };
const type = (e, v) => { e.focus(); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
"""


class App:
    def __init__(self, scratch: Path, shots: Path, second=False):
        """`second`: another computer beside the first app, with folders of its own (Linux only)."""
        self.shots = shots
        self.port, native_port = (PORT + 10, NATIVE + 10) if second else (PORT, NATIVE)
        shots.mkdir(parents=True, exist_ok=True)
        if not APP.is_file():
            sys.exit(f"{APP} is missing: run `cargo build` in apps/desktop/src-tauri first")
        env = dict(os.environ)
        # The app and its driver talk over 127.0.0.1; a proxy would swallow that.
        for k in [k for k in env if k.lower().endswith("_proxy")]:
            env.pop(k)
        self.procs = []
        if WINDOWS:
            # The app's own folders cannot be moved on Windows, so this never runs over a person's.
            if not os.environ.get("CI"):
                sys.exit("On Windows this runs only in CI: it would use your own wugs folders.")
            edge = os.environ.get("EDGEWEBDRIVER")
            native = str(Path(edge) / "msedgedriver.exe") if edge else shutil.which("msedgedriver")
        else:
            home = scratch / "home"
            env.update(HOME=str(home), XDG_DATA_HOME=str(home / "data"), XDG_CONFIG_HOME=str(home / "config"), XDG_CACHE_HOME=str(home / "cache"))
            home.mkdir(parents=True)
            # No screen and no graphics card needed.
            env.update(DISPLAY=":77", WEBKIT_DISABLE_DMABUF_RENDERER="1", LIBGL_ALWAYS_SOFTWARE="1", NO_AT_BRIDGE="1")
            if not second:
                self.start(["Xvfb", ":77", "-screen", "0", "1440x900x24"], env)
            native = shutil.which("WebKitWebDriver")
        if native is None:
            sys.exit("the platform's WebDriver is missing (webkit2gtk-driver on Debian and Ubuntu)")
        self.log = open(shots / ("second.log" if second else "app.log"), "w", encoding="utf-8")
        npm = shutil.which("npm")
        if not second:
            self.start([npm, "run", "dev"], env)
        self.wait_for("http://localhost:1420")
        driver = os.environ.get("TAURI_DRIVER") or shutil.which("tauri-driver")
        if driver is None:
            sys.exit("tauri-driver is missing: cargo install tauri-driver --locked")
        bus = [] if WINDOWS or shutil.which("dbus-run-session") is None else ["dbus-run-session", "--"]
        self.start([*bus, driver, "--port", str(self.port), "--native-port", str(native_port), "--native-driver", native], env, self.log)
        self.wait_for(f"http://127.0.0.1:{self.port}/status")
        made = self.call("POST", "/session", {"capabilities": {"alwaysMatch": {"tauri:options": {"application": str(APP)}}}})
        self.session = made["sessionId"]
        self.call("POST", f"/session/{self.session}/timeouts", {"script": 180_000})
        for _ in range(100):
            if self.call("POST", f"/session/{self.session}/execute/sync", {"script": "return document.readyState === 'complete' && document.querySelectorAll('button').length > 3", "args": []}):
                break
            time.sleep(0.3)
        # What goes wrong in the page, and what the app tells the person.
        self.run(
            """window.__errors = []; window.__toasts = [];
            addEventListener('error', (e) => window.__errors.push(e.message));
            addEventListener('unhandledrejection', (e) => window.__errors.push('unhandled: ' + String(e.reason?.message ?? e.reason)));
            const was = console.error; console.error = (...x) => { window.__errors.push(x.map(String).join(' ').slice(0, 300)); was(...x); };
            new MutationObserver(() => { for (const t of document.querySelectorAll('.toast')) { const s = t.innerText.replace(/\\s+/g, ' ').trim(); if (s && !window.__toasts.includes(s)) window.__toasts.push(s); } }).observe(document.body, { subtree: true, childList: true, characterData: true });"""
        )

    def start(self, command, env, out=None):
        out = out or subprocess.DEVNULL
        apart = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if WINDOWS else {"start_new_session": True}
        self.procs.append(subprocess.Popen([str(c) for c in command], cwd=DESKTOP, env=env, stdout=out, stderr=out, **apart))

    def wait_for(self, url):
        for _ in range(120):
            try:
                urllib.request.urlopen(url, timeout=2)
                return
            except urllib.error.HTTPError:
                return
            except OSError:
                time.sleep(0.5)
        sys.exit(f"{url} never answered")

    def call(self, method, path, body=None):
        q = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", method=method, data=None if body is None else json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        # No proxy, whatever the environment says.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            return json.load(opener.open(q, timeout=240))["value"]
        except urllib.error.HTTPError as e:
            raise RuntimeError(e.read().decode(errors="replace")[:1500]) from None

    def run(self, body, *args):
        """The body of an async function run in the app's page: what it returns, or its error raised here."""
        script = "const done = arguments[arguments.length - 1]; const args = [...arguments].slice(0, -1); (async () => {" + HANDS + body + "})().then((v) => done({ ok: v ?? null }), (e) => done({ err: String(e?.message ?? e) }));"
        try:
            r = self.call("POST", f"/session/{self.session}/execute/async", {"script": script, "args": list(args)})
        except RuntimeError as e:
            if "script timeout" not in str(e):
                raise
            last = self.call("POST", f"/session/{self.session}/execute/sync", {"script": "return [window.__waiting ?? '', document.visibilityState, document.hasFocus()];", "args": []})
            raise RuntimeError(f"the page never finished; its last wait was for {last[0]!r} (page {last[1]}, focus {last[2]}): {body[:200]}") from None
        if "err" in r:
            raise RuntimeError(r["err"])
        return r["ok"]

    def double_click(self, x, y):
        """A real double-click at a point of the page, as the system would send it."""
        tap = [{"type": "pointerDown", "button": 0}, {"type": "pointerUp", "button": 0}]
        self.call("POST", f"/session/{self.session}/actions", {"actions": [{"type": "pointer", "id": "mouse", "parameters": {"pointerType": "mouse"}, "actions": [{"type": "pointerMove", "duration": 0, "x": round(x), "y": round(y), "origin": "viewport"}, *tap, *tap]}]})

    def said(self):
        """Toasts and page errors since the last call."""
        return self.run("const r = [window.__toasts, window.__errors]; window.__toasts = []; window.__errors = []; return r;")

    def shot(self, name):
        (self.shots / f"{name}.png").write_bytes(base64.b64decode(self.call("GET", f"/session/{self.session}/screenshot")))

    def close(self):
        try:
            self.call("DELETE", f"/session/{self.session}")
        except Exception:
            pass
        for p in reversed(self.procs):
            try:
                if WINDOWS:
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                else:
                    os.killpg(p.pid, signal.SIGTERM)
            except OSError:
                pass
