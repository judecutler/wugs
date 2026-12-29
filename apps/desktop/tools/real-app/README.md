# The real app, tested

`tools/screens` draws every panel against a made-up backend. This starts wugs itself, with its Rust backend and the system's own webview, and works it through WebDriver: the tutorial, every panel in every kit, and the features where a wrong command name or a wrong field would only show here.

CI runs it on Linux (WebKitGTK) and Windows (WebView2). macOS has no WebDriver for app webviews, so it is not covered.

On Debian or Ubuntu:

```
sudo apt-get install webkit2gtk-driver xvfb dbus-daemon    # webkitgtk-webdriver from Ubuntu 26.04 on
cargo install tauri-driver --locked
cd apps/desktop && npm ci && (cd src-tauri && cargo build)
python3 tools/real-app/test.py
```

Port 1420 must be free: the test starts vite there. Screenshots and the app's log go to `--out` (a folder in the system's temporary one). `--only split` runs the steps with "split" in their name.

To add a step, write a function in `test.py` with `@step`. `app.run` takes the body of an async function that runs in the app's page, with `api`, `store`, `show(panel)`, `press(root, "Button text")`, `type(field, "text")` and `until(condition, "what")` at hand. A system dialog cannot be driven, so call the command behind it with a path. Steps share one project and run in order.

On Windows it runs only in CI, because the app's folders cannot be moved aside there and it would use yours.

On Windows the CI job tells WebView2 to open its debugging port by a machine
policy and fetches the driver of WebView2's own version (see the workflow):
current WebView2 versions ignore the variable `msedgedriver` sets, and the
runner's own driver follows Edge.
