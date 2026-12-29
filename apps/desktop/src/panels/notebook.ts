// The Notebook (roadmap 38): results from any panel kept in one place, with
// notes, in the person's order, and made into a page to print or share.
// What was copied or saved lately is offered at the top (../notebook/
// recent.ts), so every Copy table and Save picture feeds it. Rules, words
// and the page itself in ../notebook/logic.ts.
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { errorText, notebookAdd, notebookDelete, notebookFront, notebookMove, notebookSet, notebookView, projectLanguage, saveDocument } from "../api";
import { writeText } from "../clipboard";
import { localDay } from "../dates";
import { emptyState, h } from "../dom";
import { madeLine, notebookMarkdown, notebookPage, PANEL_ROWS, pictureUrl, rowsOf, sizeLine, type Entry, type Notebook, type Recent } from "../notebook/logic";
import { dropRecent, onRecent, recent } from "../notebook/recent";
import { dataGeneration, getState, showToast } from "../store";
import { provide } from "../palette/registry";
import type { PanelDef, PanelView } from "./panel";
import { isPanelId, PANELS } from "./registry";

const openProject = (): string | null => {
  const s = getState();
  return s.kind === "open" ? s.info.path : null;
};
const titleOf = (id: string): string => (isPanelId(id) ? PANELS[id].title : "");

export const notebookPanel: PanelDef = {
  title: "Notebook",
  create(): PanelView {
    const el = h("div", { className: "panel panel-notebook" });
    let book: Notebook | null = null;
    let seen = "";
    let epoch = 0;
    // One write after another, so a note saved on leaving it never races the button pressed next.
    let queue: Promise<void> = Promise.resolve();
    const cards = new Map<string, { entry: Entry; card: HTMLElement }>();

    const title = h("input", { className: "nb-title", maxLength: 300, placeholder: "Title" });
    title.setAttribute("aria-label", "Title of the notebook");
    const by = h("input", { maxLength: 300, placeholder: "Your name" });
    by.setAttribute("aria-label", "Written by");
    const front = () => {
      if (book === null || (title.value.trim() === book.title && by.value.trim() === book.by)) return;
      const [t, b] = [title.value, by.value];
      void write(() => notebookFront({ title: t, by: b }));
    };
    title.onchange = by.onchange = front;

    /** Do one change and show what the notebook is then; `then` runs only when it worked. */
    function write(f: () => Promise<Notebook>, then?: () => void): Promise<void> {
      const mine = epoch;
      queue = queue.then(async () => {
        if (mine !== epoch) return;
        try {
          const next = await f();
          if (mine !== epoch) return;
          book = next;
          draw();
          then?.();
        } catch (e) {
          showToast({ tone: "error", lines: [errorText(e)] });
          draw();
        }
      });
      return queue;
    }

    const keep = (r: Recent) =>
      write(
        () => notebookAdd({ entry: { heading: r.heading !== "" ? r.heading : titleOf(r.panel), note: "", holds: r.holds, kept: r.kept, from: titleOf(r.panel), said: r.said, made: localDay(new Date()) } }),
        () => {
          dropRecent(r.key);
          el.querySelector<HTMLElement>(".nb-entries > :last-child .nb-heading")?.focus();
        },
      );

    function kept(e: Entry) {
      if (e.holds === "table") {
        const [head = [], ...body] = rowsOf(e.kept);
        const rest = body.length - PANEL_ROWS;
        return h(
          "div",
          { className: "nb-kept" },
          h("table", {}, h("thead", {}, h("tr", {}, ...head.map((c) => h("th", { textContent: c })))), h("tbody", {}, ...body.slice(0, PANEL_ROWS).map((r) => h("tr", {}, ...r.map((c) => h("td", { textContent: c })))))),
          rest > 0 ? h("p", { className: "note", textContent: `and ${rest.toLocaleString("en")} more ${rest === 1 ? "row" : "rows"}, all kept` }) : null,
        );
      }
      if (e.holds === "text") return h("pre", { className: "nb-kept", textContent: e.kept });
      const url = pictureUrl(e);
      return url === "" ? null : h("div", { className: "nb-kept" }, h("img", { src: url, alt: e.heading }));
    }

    function card(e: Entry) {
      const heading = h("input", { className: "nb-heading", value: e.heading, maxLength: 300, placeholder: e.holds === "note" ? "Heading (optional)" : "What this shows" });
      heading.setAttribute("aria-label", "Heading");
      heading.onchange = () => void write(() => notebookSet({ id: e.id, heading: heading.value, note: null }));
      const note = h("textarea", { className: "nb-note", value: e.note, rows: 2, placeholder: e.holds === "note" ? "Write here…" : "What do you see in it?" });
      note.setAttribute("aria-label", "Note");
      const fit = () => {
        note.style.height = "auto";
        note.style.height = `${note.scrollHeight + 2}px`;
      };
      note.oninput = fit;
      note.onchange = () => void write(() => notebookSet({ id: e.id, heading: null, note: note.value }));
      const move = (up: boolean) => h("button", { type: "button", className: "lx-x", textContent: up ? "↑" : "↓", title: up ? "Move up" : "Move down", ariaLabel: up ? "Move up" : "Move down", onclick: () => void write(() => notebookMove({ id: e.id, up })) });
      const gone = h("button", {
        type: "button",
        className: "lx-x",
        textContent: "×",
        title: "Take this out of the notebook",
        ariaLabel: "Take this out of the notebook",
        onclick: () =>
          void write(
            () => notebookDelete({ id: e.id, back: false }),
            () => showToast({ tone: "info", lines: ["Taken out of the notebook."], action: { label: "Undo", run: () => void write(() => notebookDelete({ id: e.id, back: true })) } }),
          ),
      });
      const made = e.holds === "note" ? "" : madeLine(e);
      const li = h("li", {}, h("div", { className: "nb-head" }, heading, move(true), move(false), gone), note, kept(e), made === "" ? null : h("p", { className: "note nb-made", textContent: made }));
      window.requestAnimationFrame(fit);
      return li;
    }

    /** The same card through redraws, its words brought up to date in place:
     * leaving a note saves it, and a card made again at that moment would take
     * the button being pressed away from under the pointer. */
    function cardFor(e: Entry) {
      const have = cards.get(e.id);
      if (have !== undefined && have.entry.kept === e.kept && have.entry.holds === e.holds) {
        const [hd, nt] = [have.card.querySelector<HTMLInputElement>(".nb-heading"), have.card.querySelector<HTMLTextAreaElement>(".nb-note")];
        if (hd !== null && document.activeElement !== hd) hd.value = e.heading;
        if (nt !== null && document.activeElement !== nt) nt.value = e.note;
        cards.set(e.id, { entry: e, card: have.card });
        return have.card;
      }
      const made = card(e);
      cards.set(e.id, { entry: e, card: made });
      return made;
    }

    const lately = h("ul", { className: "nb-recent" });
    const latelyBox = h("section", { className: "nb-lately", hidden: true }, h("h4", { textContent: "Copied or saved just now" }), lately);
    let drawnRecent = "";
    const drawRecent = () => {
      const rows = recent();
      const keys = rows.map((r) => r.key).join(" ");
      if (keys === drawnRecent) return;
      drawnRecent = keys;
      latelyBox.hidden = rows.length === 0;
      lately.replaceChildren(
        ...rows.map((r) => {
          const first = r.holds === "svg" || r.holds === "png" ? r.heading : rowsOf(r.kept)[0]!.join(" · ").slice(0, 80);
          return h("li", {}, h("span", {}, h("strong", { textContent: titleOf(r.panel) || "Copied" }), ` ${sizeLine(r)}`, h("span", { className: "nb-first", textContent: first })), h("button", { type: "button", className: "nb-keep", textContent: "Keep", ariaLabel: `Keep ${titleOf(r.panel)} ${sizeLine(r)}`, onclick: () => void keep(r) }));
        }),
      );
    };

    async function savePage() {
      if (book === null) return;
      const folder = await pickFile({ directory: true, title: "Choose where the page goes" });
      if (typeof folder !== "string") return;
      // Whatever is still being typed is saved first.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      await queue;
      const now = book;
      try {
        const language = (await projectLanguage()).name;
        const r = await saveDocument({ folder, title: now.title === "" ? "Notebook" : now.title, extension: "html", contents: notebookPage(now, language, localDay(new Date())) });
        showToast({ tone: "info", lines: [`Saved ${r.path}. It opens in any browser, prints from there, and needs no other file.`, "It quotes your texts: check what the speakers agreed to before you share it."] });
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
      }
    }
    const copyMarkdown = async () => {
      if (book === null) return;
      try {
        await writeText(notebookMarkdown(book));
        showToast({ tone: "info", lines: ["Copied as Markdown. Pictures are named but not included; save them from their panels."] });
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
      }
    };

    const entries = h("ol", { className: "nb-entries" });
    const none = h("p", { className: "note", textContent: "In any panel, press Copy table, Copy as examples or Save picture…. The result shows up here, ready to keep. Then write what you see in it. When you have enough, save the notebook as a page for a colleague, a class or a blog." });
    const addNote = h("button", { type: "button", textContent: "Write a note", onclick: () => void write(() => notebookAdd({ entry: { heading: "", note: "", holds: "note", kept: "", from: "", said: "", made: localDay(new Date()) } }), () => el.querySelector<HTMLElement>(".nb-entries > :last-child .nb-note")?.focus()) });
    const save = h("button", { type: "button", className: "primary nb-save", textContent: "Save as a page…", title: "One HTML file with every entry, its note and how it was made: open it in a browser, print it, or put it on a web site", onclick: () => void savePage() });
    const md = h("button", { type: "button", textContent: "Copy as Markdown", title: "For a blog, a README or a notes app", onclick: () => void copyMarkdown() });

    function draw() {
      if (openProject() === null) {
        el.replaceChildren(emptyState("Notebook", "Open a project first. Results you keep stay with it."));
        return;
      }
      if (book === null) {
        el.replaceChildren(emptyState("Notebook", "Loading…"));
        return;
      }
      if (document.activeElement !== title) title.value = book.title;
      if (document.activeElement !== by) by.value = book.by;
      const ids = new Set(book.entries.map((e) => e.id));
      for (const id of cards.keys()) if (!ids.has(id)) cards.delete(id);
      const active = document.activeElement;
      const now = book.entries.map(cardFor);
      if (now.length !== entries.children.length || now.some((c, i) => entries.children[i] !== c)) entries.replaceChildren(...now);
      none.hidden = book.entries.length > 0;
      save.disabled = md.disabled = book.entries.length === 0;
      if (el.firstChild !== title.parentElement) el.replaceChildren(h("div", { className: "nb-front" }, title, by), h("div", { className: "nb-actions" }, addNote, save, md), latelyBox, none, entries);
      drawRecent();
      if (active instanceof HTMLElement && el.contains(active) && document.activeElement !== active) active.focus();
    }

    async function load() {
      const mine = ++epoch;
      queue = Promise.resolve();
      try {
        const v = await notebookView();
        if (mine !== epoch) return;
        book = v;
        draw();
      } catch (e) {
        if (mine === epoch) el.replaceChildren(emptyState("Notebook", errorText(e)));
      }
    }

    draw();
    const unrecent = onRecent(drawRecent);
    const unprovide = provide("notebook", () => (openProject() === null || book === null || book.entries.length === 0 ? [] : [{ id: "notebook:save", title: "Save the notebook as a page", group: "Publish", words: ["report", "html", "findings", "blog", "print", "results"], run: () => void savePage() }]));
    return {
      element: el,
      render: () => {
        const now = `${openProject() ?? ""}|${dataGeneration()}`;
        if (now === seen) return;
        if (seen.split("|")[0] !== now.split("|")[0]) {
          book = null;
          cards.clear();
        }
        seen = now;
        draw();
        if (openProject() !== null) void load();
      },
      dispose: () => {
        epoch++;
        unrecent();
        unprovide();
      },
    };
  },
};
