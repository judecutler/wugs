// What the person last copied or saved, from any panel, so the Notebook can
// offer to keep it: every Copy table, Copy as examples and Save picture
// already passes through src/clipboard.ts or saveDocument, so no panel has
// to know about the notebook. Held in memory for this run, never written
// until the person keeps it, and only ever offered to the project it came
// from: a result of one project must not slip into another's log.
import { getState } from "../store";
import { holdsOf, SHOWN_RECENT, type Recent } from "./logic";

let recents: Recent[] = [];
let next = 1;
/** The project the results in `recents` were made in. */
let from = "";
const here = (): string => {
  const s = getState();
  return s.kind === "open" ? s.info.path : "";
};
let panel: Element | null = null;
const listeners = new Set<() => void>();

/** Where the last click or key landed: macOS gives a clicked button no focus. */
export function watchPanels() {
  const note = (e: Event) => {
    panel = e.target instanceof Element ? e.target.closest(".panel") : null;
  };
  window.addEventListener("pointerdown", note, true);
  window.addEventListener("keydown", note, true);
  // Voice control and screen readers press a button with a click alone.
  window.addEventListener("click", note, true);
}

const panelId = (el: Element | null): string => [...(el?.classList ?? [])].find((c) => c.startsWith("panel-"))?.slice(6) ?? "";

/** The line a panel writes about its result: how it was counted, over what. */
const saidBy = (el: Element | null): string => {
  for (const n of el?.querySelectorAll<HTMLElement>("[role=status], .note, p[class*='-count']") ?? []) {
    const t = (n.textContent ?? "").trim();
    if (t !== "" && n.offsetParent !== null) return t.slice(0, 1000);
  }
  return "";
};

function remember(r: Omit<Recent, "key" | "panel" | "said">) {
  const id = panelId(panel);
  // The notebook's own copies are kept already.
  if (id === "notebook") return;
  if (here() !== from) recents = [];
  from = here();
  recents = [{ ...r, key: next++, panel: id, said: saidBy(panel) }, ...recents.filter((x) => x.kept !== r.kept)].slice(0, SHOWN_RECENT);
  for (const f of listeners) f();
}

/** Text put on the clipboard: kept in mind when it is a table or several lines. */
export function copied(text: string) {
  const holds = holdsOf(text);
  if (holds !== null) remember({ holds, kept: text, heading: "" });
}

/** A document saved: kept in mind when it is a picture. */
export function saved(title: string, extension: string, contents: string) {
  if (extension === "svg") remember({ holds: "svg", kept: contents, heading: title });
  else if (extension === "png") remember({ holds: "png", kept: contents.replace(/^data:image\/png;base64,/u, ""), heading: title });
}

export const recent = (): readonly Recent[] => (here() === from ? recents : []);
export function dropRecent(key: number) {
  recents = recents.filter((r) => r.key !== key);
  for (const f of listeners) f();
}
export function onRecent(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}
