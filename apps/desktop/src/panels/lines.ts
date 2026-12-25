// Line positions (Glyphs, offered in Tongues): which words and signs keep to
// the start or the end of lines, or to the top line of a page, more than the
// same words in any order would. A segment is a line, a text a page, as the
// Voynich transliterations come in. Rules in ../glyphs/lines.ts.
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { errorText, soundWords, trackSources } from "../api";
import { emptyState, h } from "../dom";
import { forms } from "../gloss/tokenizer";
import { aboveNote, echoes, echoesNote, echoesTsv, leaning, timesWords, type Echo, type Echoes } from "../glyphs/echoes";
import { chanceWords, lengthNote, lengths, places, placesNote, placesTsv, standsOut, WHAT, WHERE, type Line, type What, type Where } from "../glyphs/lines";
import type { SignMode } from "../glyphs/signs";
import { provide } from "../palette/registry";
import { dataGeneration, getState, showToast } from "../store";
import { askConcordance } from "./concordance";
import type { PanelDef, PanelView } from "./panel";

/** Shared with the Signs panel: how a word is cut into signs. */
const MODE_KEY = "wugs.signs.mode";
const SHOWN = 200;

export const linesPanel: PanelDef = {
  title: "Line positions",
  create(): PanelView {
    const el = h("div", { className: "panel panel-lines" });
    let track = "";
    let where: Where = "first";
    let what: What = "words";
    let loaded: { tracks: { id: string; name: string; words: number }[]; lines: Line[] } | null = null;
    let problem: string | null = null;
    // Worked out once per text and way of cutting signs, and only when asked for.
    let showEchoes = false;
    let echoed: { lines: Line[]; mode: SignMode; found: Echoes | null } | null = null;
    let key = "";
    let seq = 0;

    const load = async () => {
      const mine = ++seq;
      try {
        const { tracks } = await soundWords({ tierId: null, textId: null });
        if (mine !== seq) return;
        // Lines belong to one track: the fullest, until another is picked.
        if (!tracks.some((t) => t.id === track)) track = tracks[0]?.id ?? "";
        const rows = track === "" ? [] : await trackSources({ tierId: track, textId: null });
        if (mine !== seq) return;
        // Capitals begin lines of verse by rule, so case is left out.
        loaded = { tracks, lines: rows.map((r) => ({ page: r.text ?? "", words: forms(r.content.normalize("NFC").toLowerCase()) })) };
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

    const paint = () => {
      if (problem !== null || loaded === null) {
        el.replaceChildren(emptyState("Line positions", problem ?? "Reading the lines…"));
        return;
      }
      const l = loaded;
      const mode: SignMode = localStorage.getItem(MODE_KEY) === "pieces" ? "pieces" : "letters";
      const found = places(l.lines, where, what, mode);
      const rows = standsOut(found);
      const copy = h("button", { type: "button", className: "ln-copy", textContent: "Copy table", disabled: found.rows.length === 0, title: "Every item compared, also those that do not stand out" });
      copy.onclick = () =>
        void writeText(placesTsv(found, where)).then(
          () => showToast({ tone: "info", lines: [`${found.rows.length} rows copied.`] }),
          (err) => showToast({ tone: "error", lines: [errorText(err)] }),
        );
      const bar = h(
        "div",
        { className: "cc-bar" },
        select("ln-track", "Track", l.tracks.map((t) => ({ id: t.id, label: `${t.name} (${t.words.toLocaleString()} words)` })), track, (v) => {
          track = v;
          void load();
        }),
        select("ln-where", "Place", WHERE, where, (v) => {
          where = v as Where;
          paint();
        }),
        select("ln-what", "What to compare", WHAT, what, (v) => {
          what = v as What;
          paint();
        }),
        select("ln-mode", "Signs", [{ id: "letters", label: "Each letter is a sign" }, { id: "pieces", label: "Signs split by - or . (ko-no-so)" }], mode, (v) => {
          try {
            localStorage.setItem(MODE_KEY, v);
          } catch {
            // Kept for this run only.
          }
          paint();
        }),
        copy,
      );
      if (l.lines.length === 0) {
        el.replaceChildren(bar, emptyState("Line positions", "No lines on this track yet. Transcribe or import a text with one line of writing in each segment."));
        return;
      }
      const echo = h("details", { className: "ln-echoes", open: showEchoes }, h("summary", { textContent: "Words that echo the ones before them" }));
      const drawEchoes = () => {
        if (echoed?.lines !== l.lines || echoed.mode !== mode) echoed = { lines: l.lines, mode, found: echoes(l.lines, mode) };
        const e = echoed.found;
        const parts: HTMLElement[] = [h("p", { className: "note ln-echo-note", textContent: echoesNote(e) })];
        if (e !== null) {
          const num = (x: Echo) => h("td", { className: `num ln-${leaning(x)}`, textContent: timesWords(x), title: `${x.seen.toLocaleString()} seen, ${x.expected.toFixed(1)} in any order` });
          const line = (name: string, same: Echo, near: Echo) => h("tr", {}, h("td", { textContent: name }), num(same), num(near));
          const copyEchoes = h("button", { type: "button", className: "ln-echo-copy", textContent: "Copy these numbers" });
          copyEchoes.onclick = () =>
            void writeText(echoesTsv(e)).then(
              () => showToast({ tone: "info", lines: ["The numbers were copied."] }),
              (err) => showToast({ tone: "error", lines: [errorText(err)] }),
            );
          parts.push(
            h(
              "table",
              { className: "fq-table ln-table ln-echo-table" },
              h("thead", {}, h("tr", {}, ...["Compared with", "Same word", "One sign apart"].map((t) => h("th", { scope: "col", textContent: t })))),
              h("tbody", {}, ...e.same.map((s, i) => line(s.at === 1 ? "the next word" : `${s.at} words on`, s, e.near[i]!)), ...(e.above === null ? [] : [line("the word above", e.above.same, e.above.near)])),
            ),
            h("p", { className: "note", textContent: `1× is what the same words give in any order. ${aboveNote(e)}` }),
            copyEchoes,
          );
        }
        echo.replaceChildren(echo.firstElementChild!, ...parts);
      };
      if (showEchoes) drawEchoes();
      echo.ontoggle = () => {
        if (echo.open === showEchoes) return;
        showEchoes = echo.open;
        if (showEchoes) drawEchoes();
      };
      const cell = (item: string) => {
        const b = h("button", { type: "button", className: "sd-sound sg-sign", textContent: item, title: "Its lines in the Concordance" });
        b.onclick = () => askConcordance(what === "words" ? item : what === "begin" ? `${item}*` : `*${item}`, "word", null, false);
        return b;
      };
      const table = h(
        "table",
        { className: "fq-table ln-table" },
        h("thead", {}, h("tr", {}, ...[what === "words" ? "Word" : "Sign", where === "top" ? "Uses" : "Lines with it", "There", "Expected", "", "Chance"].map((t) => h("th", { scope: "col", textContent: t })))),
        h(
          "tbody",
          {},
          ...rows.slice(0, SHOWN).map((r) => h("tr", { className: r.seen > r.expected ? "ln-more" : "ln-less" }, h("td", {}, cell(r.item)), h("td", { className: "num", textContent: r.chances.toLocaleString() }), h("td", { className: "num", textContent: r.seen.toLocaleString() }), h("td", { className: "num", textContent: r.expected.toFixed(1) }), h("td", { textContent: r.seen > r.expected ? "more" : "less" }), h("td", { className: "num", textContent: chanceWords(r.p) }))),
        ),
      );
      const long = where === "top" ? "" : lengthNote(lengths(l.lines, mode));
      el.replaceChildren(
        bar,
        h("p", { className: "note ln-note", textContent: placesNote(found, where, what) }),
        ...(long === "" ? [] : [h("p", { className: "note ln-length", textContent: long })]),
        ...(rows.length === 0 ? [] : [h("div", { className: "sd-scroll" }, table)]),
        ...(rows.length > SHOWN ? [h("p", { className: "note", textContent: `The first ${SHOWN} are shown; Copy table has all of them.` })] : []),
        echo,
      );
    };

    const render = () => {
      const s = getState();
      if (s.kind !== "open") {
        key = "";
        loaded = null;
        el.replaceChildren(emptyState("No project open", "Open a project to see where its words stand."));
        return;
      }
      const now = `${s.info.projectId}|${dataGeneration()}`;
      if (now === key) return;
      key = now;
      void load();
    };

    const unprovide = provide("lines", () => [{ id: "lines:copy", title: "Copy the line positions", group: "Line positions", words: ["decipherment", "line", "page", "first", "last", "verse", "manuscript"], run: () => el.querySelector<HTMLButtonElement>(".ln-copy")?.click() }]);
    return { element: el, render, dispose: unprovide };
  },
};
