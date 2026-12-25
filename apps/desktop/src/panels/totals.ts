// Totals (Glyphs, offered in Tongues): which word means "total" in the
// accounts of a script nobody can read. A segment is a line of the document,
// a text the document. Rules in ../glyphs/totals.ts.
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { errorText, soundWords, trackSources } from "../api";
import { emptyState, h } from "../dom";
import { chanceWords, mayTotal, totals, totalsNote, totalsTsv, useLine, type Side, type Total, type Totals, type Written } from "../glyphs/totals";
import { provide } from "../palette/registry";
import { dataGeneration, getState, selectSegment, showToast } from "../store";
import { askConcordance } from "./concordance";
import type { PanelDef, PanelView } from "./panel";

/** Words listed that are not past chance, so a promising one can be watched. */
const NEXT = 10;
const USES_SHOWN = 100;
const SIDES: { id: Side; label: string }[] = [
  { id: "before", label: "Total after its list" },
  { id: "after", label: "Total before its list" },
];

export const totalsPanel: PanelDef = {
  title: "Totals",
  create(): PanelView {
    const el = h("div", { className: "panel panel-totals" });
    let track = "";
    let side: Side = "before";
    let open: string | null = null;
    let loaded: { tracks: { id: string; name: string; words: number }[]; lines: Written[] } | null = null;
    let found: Totals | null = null;
    let problem: string | null = null;
    let key = "";
    let seq = 0;

    const load = async () => {
      const mine = ++seq;
      try {
        const { tracks } = await soundWords({ tierId: null, textId: null });
        if (mine !== seq) return;
        if (!tracks.some((t) => t.id === track)) track = tracks[0]?.id ?? "";
        const rows = track === "" ? [] : await trackSources({ tierId: track, textId: null });
        if (mine !== seq) return;
        loaded = { tracks, lines: rows.map((r) => ({ text: r.text ?? "", segment: r.segment, content: r.content })) };
        found = null;
        problem = null;
      } catch (e) {
        if (mine !== seq) return;
        problem = errorText(e);
      }
      paint();
    };

    const select = (className: string, label: string, options: { id: string; label: string }[], value: string, on: (v: string) => void) => {
      const s = h("select", { className, title: label }, ...options.map((o) => h("option", { value: o.id, textContent: o.label, selected: o.id === value })));
      s.setAttribute("aria-label", label);
      s.onchange = () => on(s.value);
      return s;
    };

    const uses = (r: Total, titles: Map<string, string>) =>
      h(
        "ul",
        { className: "tt-uses" },
        // Sums first; then the misses, nearest first: a broken line or a scribe's slip shows as a small difference.
        ...[...r.uses]
          .sort((a, b) => Number(b.hit) - Number(a.hit) || Math.abs(a.sum - a.stated) - Math.abs(b.sum - b.stated))
          .slice(0, USES_SHOWN)
          .map((u) => {
            const go = h("button", { type: "button", className: "link-button", textContent: titles.get(u.text) ?? "Open", title: "Open this line" });
            go.onclick = () => selectSegment({ textId: u.text, tierId: track, segmentId: u.segment });
            return h("li", { className: u.hit ? "tt-hit" : "tt-miss" }, go, ` ${useLine(u)}`);
          }),
        ...(r.uses.length > USES_SHOWN ? [h("li", { className: "note", textContent: `${r.uses.length - USES_SHOWN} more are not shown.` })] : []),
      );

    const paint = () => {
      if (problem !== null || loaded === null) {
        el.replaceChildren(emptyState("Totals", problem ?? "Reading the numbers…"));
        return;
      }
      const l = loaded;
      const t = (found ??= totals(l.lines, side));
      const state = getState();
      const titles = new Map(state.kind === "open" ? state.texts.map((x) => [x.id, x.title]) : []);
      const copy = h("button", { type: "button", className: "tt-copy", textContent: "Copy table", disabled: t.rows.length === 0, title: "Every word checked, also those no better than luck" });
      copy.onclick = () =>
        void writeText(totalsTsv(t)).then(
          () => showToast({ tone: "info", lines: [`${t.rows.length} rows copied.`] }),
          (err) => showToast({ tone: "error", lines: [errorText(err)] }),
        );
      const bar = h(
        "div",
        { className: "cc-bar" },
        select("tt-track", "Track", l.tracks.map((x) => ({ id: x.id, label: `${x.name} (${x.words.toLocaleString()} words)` })), track, (v) => {
          track = v;
          open = null;
          void load();
        }),
        select("tt-side", "Where the total stands", SIDES, side, (v) => {
          side = v as Side;
          found = null;
          open = null;
          paint();
        }),
        copy,
      );
      const sure = mayTotal(t).length;
      const row = (r: Total, i: number) => {
        const word = h("button", { type: "button", className: "sd-sound sg-sign", textContent: r.word, title: "Its lines in the Concordance" });
        word.onclick = () => askConcordance(r.word, "word", null, true);
        const more = h("button", { type: "button", className: "tt-more", textContent: `${r.hits.toLocaleString()} of ${r.uses.length.toLocaleString()}`, title: open === r.word ? "Hide its lists" : "Show its lists" });
        more.setAttribute("aria-expanded", String(open === r.word));
        more.setAttribute("aria-label", `${r.word}: ${more.textContent} lists add up`);
        more.onclick = () => {
          open = open === r.word ? null : r.word;
          paint();
          [...el.querySelectorAll<HTMLButtonElement>(".tt-more")][i]?.focus();
        };
        const num = (x: string) => h("td", { className: "num", textContent: x });
        return [
          h("tr", { className: i < sure ? "tt-sure" : "ln-less" }, h("td", {}, word), h("td", {}, more), num(r.expected.toFixed(1)), num(i < sure ? chanceWords(r.p) : "could be luck")),
          ...(open === r.word ? [h("tr", { className: "tt-open" }, h("td", { colSpan: 4 }, uses(r, titles)))] : []),
        ];
      };
      const rows = t.rows.slice(0, sure + NEXT);
      const table = h(
        "table",
        { className: "fq-table ln-table tt-table" },
        h("thead", {}, h("tr", {}, ...["Word", "Lists that add up", "By luck", "Chance"].map((x) => h("th", { scope: "col", textContent: x })))),
        h("tbody", {}, ...rows.flatMap(row)),
      );
      el.replaceChildren(
        bar,
        h("p", { className: "note tt-note", textContent: totalsNote(t, side) }),
        ...(sure === 0 ? [] : [h("p", { className: "note", textContent: "A word past chance stands with a total. It may mean “total”, or be part of what is always written beside one, such as a date or a heading. Read its lines before you decide." })]),
        ...(rows.length === 0 ? [] : [h("div", { className: "sd-scroll" }, table)]),
      );
    };

    const render = () => {
      const s = getState();
      if (s.kind !== "open") {
        key = "";
        loaded = found = null;
        el.replaceChildren(emptyState("No project open", "Open a project to look for totals in its accounts."));
        return;
      }
      const now = `${s.info.projectId}|${dataGeneration()}`;
      if (now === key) return;
      key = now;
      void load();
    };

    const unprovide = provide("totals", () => [{ id: "totals:copy", title: "Copy the words that may mean total", group: "Totals", words: ["decipherment", "sum", "account", "tablet", "number", "ku-ro"], run: () => el.querySelector<HTMLButtonElement>(".tt-copy")?.click() }]);
    return { element: el, render, dispose: unprovide };
  },
};
