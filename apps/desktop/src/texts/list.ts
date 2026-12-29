// The Texts panel's list: open a text, find one, rename the one on screen,
// choose several to delete, bring deleted ones back. The element is kept
// through the panel's redraws, so typing in it is never lost. Rules and
// words in ./logic.ts.
import { deletedTexts, deleteTexts, errorText, renameText, restoreTexts } from "../api";
import { h } from "../dom";
import { clearText, getState, refreshAll, selectText, showToast } from "../store";
import { deletedLines, deletedToggle, deleteLabel, DRAWN, drawn, FIND_FROM, found, nameOf, nextShown, type Deleted, type Row } from "./logic";

export type TextList = { element: HTMLElement; draw(project: string, texts: readonly Row[], shown: string | null): void };

export function textList(): TextList {
  const el = h("div", { className: "texts-box" });
  const find = h("input", { type: "search", placeholder: "Find a text", spellcheck: false });
  find.setAttribute("aria-label", "Find a text");
  let project = "";
  let all: readonly Row[] = [];
  let shown: string | null = null;
  let gone: Deleted[] = [];
  let goneFor = "";
  let choosing = false;
  let chosen = new Set<string>();
  let renaming = false;
  let showGone = false;
  let busy = false;
  let most = DRAWN;
  find.oninput = () => {
    most = DRAWN;
    paint();
  };

  async function act(f: () => Promise<void>) {
    if (busy) return;
    busy = true;
    paint();
    try {
      await f();
    } catch (e) {
      showToast({ tone: "error", lines: [errorText(e)] });
    } finally {
      busy = false;
      paint();
    }
  }

  async function readGone() {
    const mine = project;
    try {
      const rows = await deletedTexts();
      if (mine !== project) return;
      gone = rows;
      if (gone.length === 0) showGone = false;
      paint();
    } catch {
      // The list is an extra; the texts themselves are on screen.
    }
  }

  const restore = (ids: string[], show: string | null) =>
    act(async () => {
      await restoreTexts({ textIds: ids });
      await refreshAll();
      await readGone();
      if (show !== null) await selectText(show);
    });

  const remove = () =>
    act(async () => {
      const rows = all.filter((t) => chosen.has(t.id));
      const before = shown;
      const next = nextShown(all, chosen, shown);
      await deleteTexts({ textIds: rows.map((t) => t.id) });
      const ids = rows.map((t) => t.id);
      const mine = project;
      choosing = false;
      chosen = new Set();
      // The text on screen goes first, so nothing asks for a deleted one.
      if (next === null) clearText();
      else if (next !== before) await selectText(next);
      await refreshAll();
      await readGone();
      showToast({
        tone: "info",
        lines: deletedLines(rows),
        action: {
          label: "Undo",
          run: () => {
            const s = getState();
            if (s.kind === "open" && s.info.projectId === mine) void restore(ids, before !== null && ids.includes(before) ? before : null);
          },
        },
      });
    });

  function renameForm(row: Row) {
    const input = h("input", { value: row.title, maxLength: 300 });
    input.setAttribute("aria-label", "New title");
    const close = () => {
      renaming = false;
      paint();
    };
    input.onkeydown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    const form = h("form", { className: "texts-rename" }, input, h("button", { type: "submit", className: "primary", textContent: "Rename", disabled: busy }), h("button", { type: "button", textContent: "Cancel", onclick: close }));
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input.value.trim() === "") return;
      void act(async () => {
        await renameText({ textId: row.id, title: input.value });
        renaming = false;
        await refreshAll();
      });
    };
    return { form, input };
  }

  function item(t: Row) {
    const name = h("span", { textContent: nameOf(t) });
    const count = h("span", { className: "count", textContent: String(t.segments) });
    if (choosing) {
      const box = h("input", { type: "checkbox", checked: chosen.has(t.id), disabled: busy });
      box.onchange = () => {
        if (box.checked) chosen.add(t.id);
        else chosen.delete(t.id);
        paint();
      };
      return h("li", {}, h("label", {}, box, name), count);
    }
    const li = h("li", { className: t.id === shown ? "selected" : "", tabIndex: 0, onclick: () => void selectText(t.id) }, name, count);
    li.dataset.text = t.id;
    if (t.id === shown) li.setAttribute("aria-current", "true");
    li.onkeydown = (e) => {
      if (e.target === li && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault();
        void selectText(t.id);
      }
    };
    return li;
  }

  function paint() {
    const held = document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? document.activeElement : null;
    const heldText = held?.dataset.text;
    const rows = all.length >= FIND_FROM || find.value !== "" ? found(all, find.value) : [...all];
    const some = drawn(rows, shown, most);
    const current = all.find((t) => t.id === shown);
    const rename = renaming && current !== undefined ? renameForm(current) : null;
    const button = (label: string, title: string, onclick: () => void, className = "") => h("button", { type: "button", textContent: label, title, className, disabled: busy, onclick });
    el.replaceChildren(
      ...(all.length >= FIND_FROM ? [find] : []),
      all.length === 0
        ? h("p", { className: "empty", textContent: "No texts yet. Make one above, or import a file from ELAN, FLEx, Praat or Toolbox below." })
        : h("ul", { className: "text-list" }, ...some.rows.map(item)),
      ...(some.more > 0
        ? [
            h(
              "p",
              { className: "note texts-more" },
              `${some.more.toLocaleString("en")} more. Type part of a title to find one, or `,
              h("button", { type: "button", className: "link-button", textContent: `show ${Math.min(DRAWN, some.more)} more`, onclick: () => ((most += DRAWN), paint()) }),
              ".",
            ),
          ]
        : []),
      ...(all.length > 0 && rows.length === 0 ? [h("p", { className: "note", textContent: "No text has that in its title." })] : []),
      ...(rename !== null
        ? [rename.form]
        : choosing
          ? [
              h(
                "div",
                { className: "texts-actions" },
                h("button", { type: "button", className: "danger texts-delete", textContent: busy ? "Deleting…" : deleteLabel(chosen.size), disabled: busy || chosen.size === 0, onclick: () => void remove() }),
                button(rows.every((t) => chosen.has(t.id)) ? "Choose none" : rows.length > some.rows.length ? `Choose all ${rows.length.toLocaleString("en")}` : "Choose all listed", "Tick or untick every text found", () => {
                  const every = rows.every((t) => chosen.has(t.id));
                  for (const t of rows) {
                    if (every) chosen.delete(t.id);
                    else chosen.add(t.id);
                  }
                  paint();
                }),
                button("Cancel", "Keep every text", () => {
                  choosing = false;
                  chosen = new Set();
                  paint();
                }),
              ),
            ]
          : [
              h(
                "div",
                { className: "texts-actions" },
                current === undefined
                  ? null
                  : button("Rename", "Change the title of the text on screen", () => {
                      renaming = true;
                      paint();
                      const input = el.querySelector<HTMLInputElement>(".texts-rename input");
                      input?.focus();
                      input?.select();
                    }),
                all.length === 0
                  ? null
                  : button("Delete…", "Choose one or more texts to delete. They can be brought back.", () => {
                      choosing = true;
                      chosen = new Set(shown === null ? [] : [shown]);
                      paint();
                    }),
                gone.length === 0
                  ? null
                  : button(deletedToggle(gone.length), "Texts you deleted, to bring back", () => {
                      showGone = !showGone;
                      paint();
                    }),
              ),
            ]),
      ...(showGone && gone.length > 0
        ? [
            h(
              "ul",
              { className: "text-list texts-gone" },
              ...gone.map((t) => h("li", {}, h("span", { textContent: nameOf(t) }), h("span", { className: "count", textContent: String(t.segments) }), h("button", { type: "button", textContent: "Bring back", ariaLabel: `Bring back ${nameOf(t)}`, disabled: busy, onclick: () => void restore([t.id], t.id) }))),
            ),
          ]
        : []),
    );
    if (held !== null && el.contains(held)) held.focus();
    else if (heldText !== undefined) el.querySelector<HTMLElement>(`[data-text="${CSS.escape(heldText)}"]`)?.focus();
  }

  return {
    element: el,
    draw(nextProject, texts, nextShownText) {
      if (nextProject !== project) {
        project = nextProject;
        gone = [];
        choosing = renaming = showGone = false;
        chosen = new Set();
        find.value = "";
      }
      // Another text on screen ends a rename meant for the last one.
      if (nextShownText !== shown) renaming = false;
      all = texts;
      shown = nextShownText;
      const there = new Set(texts.map((t) => t.id));
      chosen = new Set([...chosen].filter((id) => there.has(id)));
      const key = `${project}|${texts.map((t) => t.id).join(",")}`;
      if (key !== goneFor) {
        goneFor = key;
        void readGone();
      }
      // A redraw from elsewhere leaves a title being typed alone.
      if (!(renaming && el.querySelector(".texts-rename input") === document.activeElement)) paint();
    },
  };
}
