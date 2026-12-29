// The form that brings in a ready-made corpus from a downloaded file: pick
// it, see what it holds, choose how much. Kept through the Texts panel's
// redraws, because an import can run for minutes. Words in ./corpora.ts.
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { corpusImport, corpusPreview, corpusStop, errorText, onCorpusProgress } from "../api";
import { localDay } from "../dates";
import { h } from "../dom";
import { getState, reloadTexts, selectText, showToast } from "../store";
import { holdsLine, oursAtFirst, progressLine, readsLine, startWith, takeLine, takeOf, type CorpusPreview } from "./corpora";

export function corpusForm(): HTMLElement {
  let path = "";
  let seen: CorpusPreview | null = null;
  let doing: "" | "looking" | "importing" = "";
  let take = "";
  let random = false;
  let licence = "";
  let ours = false;

  const body = h("div", { className: "corpus-body" });
  const status = h("p", { className: "note", role: "status" });
  const el = h(
    "div",
    { className: "wiki-form corpus-form" },
    h("p", { className: "note", textContent: "For many languages someone has already collected text from the web. Download a file, then choose it here: a corpus from the Leipzig Corpora Collection (wortschatz.uni-leipzig.de/en/download, a .tar.gz), or JSON Lines (.jsonl, .jsonl.gz or .jsonl.zst) as MADLAD-400, HPLT and OSCAR give out. Nothing comes in until you have seen what the file holds." }),
    body,
    status,
  );

  async function choose() {
    const picked = await pickFile({
      title: "Choose a corpus you downloaded",
      filters: [
        { name: "Leipzig corpora and JSON Lines", extensions: ["gz", "tgz", "tar", "zst", "jsonl", "ndjson", "json", "txt"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (typeof picked !== "string") return;
    path = picked;
    seen = null;
    doing = "looking";
    draw();
    try {
      seen = await corpusPreview({ path });
      take = String(startWith(seen));
      random = seen.shape === "jsonLines" && seen.items > startWith(seen);
      licence = seen.licence;
      ours = oursAtFirst(seen);
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
    }
    doing = "";
    draw();
  }

  async function bringIn() {
    if (seen === null) return;
    const many = takeOf(seen, take);
    if (many === 0) return;
    const s = getState();
    const project = s.kind === "open" ? s.info.path : "";
    doing = "importing";
    draw();
    status.textContent = "Reading the file…";
    const unlisten = await onCorpusProgress((at) => (status.textContent = progressLine(at, many)));
    try {
      const r = await corpusImport({ asked: { path, take: many, random, licence, oursOnly: ours, date: localDay(new Date()) } });
      showToast({ tone: "info", lines: r.lines });
      const now = getState();
      if (now.kind === "open" && now.info.path === project) {
        await reloadTexts();
        if (r.text !== null) await selectText(r.text);
      }
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
    }
    unlisten();
    doing = "";
    draw();
  }

  function draw() {
    status.textContent = doing === "looking" ? "Looking through the file. A large one takes a minute or two…" : "";
    const pick = h("button", { type: "button", className: seen === null ? "primary" : "", textContent: seen === null ? "Choose the file…" : "Choose another file…", disabled: doing !== "", onclick: () => void choose() });
    if (seen === null) {
      body.replaceChildren(pick);
      return;
    }
    const p = seen;
    const says = h("p", { className: "note corpus-says" });
    const go = h("button", { type: "button", className: "primary corpus-go", textContent: "Bring it in", onclick: () => void bringIn() });
    const count = h("input", { className: "corpus-take", inputMode: "numeric", value: take, disabled: doing !== "" });
    count.setAttribute("aria-label", p.shape === "leipzig" ? "How many sentences" : "How many documents");
    const terms = h("input", { className: "corpus-licence", value: licence, placeholder: "such as CC BY 4.0", spellcheck: false, disabled: doing !== "" });
    terms.setAttribute("aria-label", "Licence");
    const say = () => {
      const k = takeOf(p, take);
      says.textContent = takeLine(p, k, licence);
      go.disabled = doing !== "" || k === 0;
    };
    count.oninput = () => {
      take = count.value;
      say();
    };
    terms.oninput = () => {
      licence = terms.value;
      say();
    };
    const spread = h("input", { type: "checkbox", checked: random, disabled: doing !== "", onchange: () => (random = spread.checked) });
    const mine = h("input", { type: "checkbox", className: "corpus-ours", checked: ours, disabled: doing !== "", onchange: () => (ours = mine.checked) });
    const reads = readsLine(p);
    say();
    body.replaceChildren(
      h("p", { className: "corpus-holds", textContent: holdsLine(p) }),
      h("ul", { className: "corpus-first" }, ...p.first.map((t) => h("li", { textContent: t, dir: "auto" }))),
      h("label", {}, "Bring in ", count, p.shape === "leipzig" ? " sentences" : " documents"),
      p.items > 1 ? h("label", {}, spread, " Pick them at random from the whole file, not the first ones") : "",
      reads === "" ? "" : h("p", { className: "note corpus-reads", textContent: reads }),
      reads === "" ? "" : h("label", {}, mine, " Leave out what reads like another language"),
      h("label", {}, "Licence ", terms),
      says,
      h("div", { className: "share-row" }, go, doing === "importing" ? h("button", { type: "button", className: "corpus-stop", textContent: "Stop", title: "Stop after the texts being written now; what came in stays", onclick: () => void corpusStop() }) : null, pick),
    );
  }

  draw();
  return el;
}
