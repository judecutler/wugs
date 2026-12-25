// Readings (the Glyphs kit): what a script's signs may stand for, kept as
// named hypotheses, and each one tested against chance: its values dealt out
// at random among the same signs, many times, to see how many words a wrong
// reading finds. Every test is counted for the whole project
// (src-tauri/src/readings.rs). Rules in ../glyphs/readings.ts.
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { deleteReading, errorText, lexiconList, readings, readingTried, saveReading, soundChanges, soundWords } from "../api";
import { localDay } from "../dates";
import { emptyState, h } from "../dom";
import { seeded } from "../glyphs/chance";
import { fitLines, gridFit, gridTestId, type Fit } from "../glyphs/gridfit";
import { coverage, draftValues, hitsTsv, HOWS, parseCandidates, parseValues, readWords, seedFor, testId, tester, triedTsv, verdict, verdictLines, type Candidate, type Hit, type How, type Reading, type Setup, type Tried } from "../glyphs/readings";
import { signTable, type Word } from "../glyphs/signs";
import { provide } from "../palette/registry";
import { derive, parseRules } from "../soundchange/sca";
import { dataGeneration, getState, lexiconRevision, showToast } from "../store";
import { askConcordance } from "./concordance";
import type { PanelDef, PanelView } from "./panel";

/** At most this many rows are drawn (all are copied). */
const SHOWN = 300;
const blank = (name: string): Reading => ({ name, mode: "letters", values: "", madeFrom: "", candidates: "", note: "", track: "" });

export const readingsPanel: PanelDef = {
  title: "Readings",
  create(): PanelView {
    const el = h("div", { className: "panel panel-readings" });
    let shownFor = "";
    let words: Word[] = [];
    let headwords: Candidate[] = [];
    let rules = "";
    let kept: Reading[] = [];
    let tried: Tried[] = [];
    /** The name on screen as kept; null before the first is saved. */
    let current: string | null = null;
    let hits: Hit[] = [];
    let running = 0;
    let armed = false;

    const pick = h("select", { className: "rd-pick", title: "The reading on screen" });
    pick.setAttribute("aria-label", "Reading");
    const add = h("button", { type: "button", textContent: "New reading" });
    const drop = h("button", { type: "button", className: "rd-delete", textContent: "Delete" });
    const name = h("input", { type: "text", className: "rd-name", maxLength: 80 });
    name.setAttribute("aria-label", "Name of the reading");
    const note = h("textarea", { className: "rd-note", rows: 2, placeholder: "What it claims, and why" });
    note.setAttribute("aria-label", "What it claims");
    const mode = h("select", { className: "rd-mode", title: "How a word is cut into signs" }, h("option", { value: "letters", textContent: "Each letter is a sign" }), h("option", { value: "pieces", textContent: "Signs split by - or . (ko-no-so)" }));
    mode.setAttribute("aria-label", "Signs");
    const trackPick = h("select", { className: "rd-track", title: "The words this reading reads: one track, or every transcription track" });
    trackPick.setAttribute("aria-label", "Track");
    let tracks: { id: string; name: string; words: number }[] = [];
    const fillTracks = (track: string) => {
      trackPick.replaceChildren(h("option", { value: "", textContent: "Every track" }), ...tracks.map((t) => h("option", { value: t.id, textContent: `${t.name} (${t.words.toLocaleString()} words)`, selected: t.id === track })));
      trackPick.hidden = tracks.length < 2;
    };
    const values = h("textarea", { className: "rd-values", rows: 12, spellcheck: false, placeholder: "ko = ko\nno = no\nso = ?" });
    values.setAttribute("aria-label", "What each sign stands for");
    const draft = h("button", { type: "button", textContent: "List the text's signs", title: "Add every sign that has no line yet, commonest first" });
    const problems = h("ul", { className: "sca-problems" });
    const covered = h("p", { className: "note rd-covered" });
    const asRead = h("p", { className: "rd-as-read" });

    const madeFrom = h("textarea", { className: "rd-made", rows: 3, spellcheck: false, placeholder: "ko-no-so\npa-i-to" });
    madeFrom.setAttribute("aria-label", "Words the reading was made from");
    const source = h("select", { className: "rd-source", title: "The words to look for" }, h("option", { value: "lexicon", textContent: "The lexicon's headwords" }), h("option", { value: "typed", textContent: "Words typed here" }));
    source.setAttribute("aria-label", "Candidate words");
    const candidates = h("textarea", { className: "rd-candidates", rows: 5, spellcheck: false, placeholder: "One word a line, its meaning after a tab, = or :" });
    candidates.setAttribute("aria-label", "Words to look for");
    const spell = h("input", { type: "checkbox" });
    const spellLabel = h("label", { title: "Run the rules of the Sound changes panel over the candidate words first, for a script that writes the language its own way (Linear B leaves out the s of Knossos)" }, spell, " Respell them by the project's sound changes");
    const how = h("select", { className: "rd-how" }, ...HOWS.map((x) => h("option", { value: x.id, textContent: x.label, title: x.title })));
    how.setAttribute("aria-label", "What counts as found");
    const least = h("select", { className: "rd-least", title: "Short words match anything" }, ...[2, 3, 4, 5].map((n) => h("option", { value: String(n), textContent: `${n} signs or more`, selected: n === 3 })));
    least.setAttribute("aria-label", "Shortest word tested");
    const deals = h("select", { className: "rd-deals", title: "More random readings give a finer answer" }, h("option", { value: "999", textContent: "999 random readings" }), h("option", { value: "9999", textContent: "9,999 random readings" }));
    deals.setAttribute("aria-label", "Random readings");
    const go = h("button", { type: "button", className: "primary rd-test", textContent: "Test against chance" });
    const goGrid = h("button", { type: "button", className: "rd-grid", textContent: "Test against the grid of signs", title: "Do signs the text itself ties together get the same vowel or consonant? Needs no word list. For syllabaries." });
    const result = h("div", { className: "rd-result" });
    result.setAttribute("role", "status");
    const found = h("div", { className: "rd-found" });
    const log = h("details", { className: "rd-log" });

    const onScreen = (): Reading => ({ name: name.value, mode: mode.value === "pieces" ? "pieces" : "letters", values: values.value, madeFrom: madeFrom.value, candidates: source.value === "typed" ? candidates.value : "", note: note.value, track: trackPick.value });

    const forget = () => {
      running += 1;
      hits = [];
      go.textContent = "Test against chance";
      result.replaceChildren();
      result.className = "rd-result";
      found.replaceChildren();
    };

    const sums = () => {
      const r = onScreen();
      const v = parseValues(r.values);
      problems.replaceChildren(...v.problems.map((p) => h("li", { textContent: `Line ${p.line} ${p.message}.` })));
      const c = coverage(words, r.mode, v.of);
      covered.textContent = words.length === 0 ? "No words to read yet: transcribe or import a text." : c.signs === 0 ? "" : `${v.of.size} ${v.of.size === 1 ? "sign has" : "signs have"} a value. They read ${Math.round((100 * c.read) / c.signs)}% of the running signs and ${c.full.toLocaleString()} of ${c.words.toLocaleString()} different words whole.`;
      const some = v.of.size === 0 ? [] : [...readWords(words, r.mode, v.of)].sort((a, b) => Number(b.full) - Number(a.full) || b.count - a.count).slice(0, 24);
      asRead.replaceChildren(...some.map((w) => h("span", { className: w.full ? "sd-shape" : "sd-shape rd-part", textContent: w.text, title: w.word })));
      candidates.hidden = source.value !== "typed";
      spellLabel.hidden = rules.trim() === "";
    };

    const drawLog = () => {
      log.hidden = tried.length === 0;
      const copy = h("button", { type: "button", textContent: "Copy every test" });
      copy.onclick = () => copyText(triedTsv(tried), `${tried.length} tests copied.`);
      log.replaceChildren(
        h("summary", { textContent: `Tests run in this project (${tried.length})` }),
        h("p", { className: "note", textContent: "Every different test counts, on readings since dropped too: with twenty tries one looks good by luck. Report this number with any result." }),
        h("div", { className: "cc-bar" }, copy),
        h(
          "table",
          { className: "fq-table rd-table" },
          h("thead", {}, h("tr", {}, ...["When", "Reading", "Compared", "Found", "Of", "By chance", "Chance"].map((t) => h("th", { scope: "col", textContent: t })))),
          h("tbody", {}, ...tried.slice(0, SHOWN).map((t) => h("tr", {}, h("td", { textContent: t.when }), h("td", { textContent: t.reading }), h("td", { textContent: t.how === "grid" ? "The grid of signs" : (HOWS.find((x) => x.id === t.how)?.label ?? t.how) }), h("td", { className: "num", textContent: String(t.found) }), h("td", { className: "num", textContent: String(t.words) }), h("td", { className: "num", textContent: t.expected.toFixed(1) }), h("td", { className: "num", textContent: t.p < 0.001 ? "< 0.001" : t.p.toFixed(3) })))),
        ),
      );
    };

    const copyText = (text: string, said: string) =>
      void writeText(text).then(
        () => showToast({ tone: "info", lines: [said] }),
        (e) => showToast({ tone: "error", lines: [errorText(e)] }),
      );

    const drawPick = () => {
      pick.replaceChildren(...kept.map((r) => h("option", { value: r.name, textContent: r.name, selected: r.name === current })));
      pick.hidden = kept.length < 2;
      drop.disabled = current === null;
      armed = false;
      drop.textContent = "Delete";
    };

    // The words of the reading's track; an answer overtaken by a newer question is dropped.
    let asked = 0;
    const readTrack = async () => {
      const mine = ++asked;
      const at = shownFor;
      go.disabled = true;
      try {
        const r = await soundWords({ tierId: trackPick.value === "" ? null : trackPick.value, textId: null });
        if (mine !== asked || at !== shownFor) return;
        words = r.words;
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
      }
      if (mine === asked) go.disabled = false;
      sums();
    };

    const show = (r: Reading, isKept: boolean) => {
      current = isKept ? r.name : null;
      name.value = r.name;
      note.value = r.note;
      mode.value = r.mode;
      fillTracks(r.track ?? "");
      void readTrack();
      values.value = r.values;
      madeFrom.value = r.madeFrom;
      candidates.value = r.candidates;
      source.value = r.candidates === "" ? "lexicon" : "typed";
      forget();
      drawPick();
      sums();
    };

    const freeName = (): string => {
      for (let i = kept.length + 1; ; i++) if (!kept.some((r) => r.name.toLowerCase() === `reading ${i}`)) return `Reading ${i}`;
    };

    // One save after another, so a quick second edit never meets the first half-kept.
    let queue: Promise<void> = Promise.resolve();
    const keep = () => {
      const projectNow = shownFor.split("|")[0];
      queue = queue.then(async () => {
        if (shownFor.split("|")[0] !== projectNow) return;
        const r = onScreen();
        // An untouched new reading is not worth keeping.
        if (current === null && r.values.trim() === "" && r.note.trim() === "" && r.madeFrom.trim() === "" && r.candidates.trim() === "") return;
        try {
          const all = await saveReading({ reading: r, was: current });
          kept = all.readings;
          current = r.name.normalize("NFC").split(/\s+/u).filter((x) => x !== "").join(" ");
          drawPick();
        } catch (e) {
          showToast({ tone: "error", lines: [errorText(e)] });
          if (current !== null) name.value = current;
        }
      });
      return queue;
    };

    const setup = (): Setup => {
      const r = onScreen();
      const list = source.value === "typed" ? parseCandidates(candidates.value) : headwords;
      const by = spell.checked && rules.trim() !== "" ? parseRules(rules).rules : [];
      return {
        words,
        mode: r.mode,
        values: parseValues(r.values).of,
        madeFrom: r.madeFrom.split(/\s+/u).filter((w) => w !== ""),
        candidates: by.length === 0 ? list : list.map((c) => ({ word: derive(c.word, by).output, meaning: c.meaning === "" ? c.word : `${c.word}: ${c.meaning}` })),
        how: how.value as How,
        minSigns: Number(least.value),
      };
    };

    const drawHits = () => {
      if (hits.length === 0) {
        found.replaceChildren();
        return;
      }
      const copy = h("button", { type: "button", textContent: "Copy the words found" });
      copy.onclick = () => copyText(hitsTsv(hits), `${hits.length} words copied.`);
      found.replaceChildren(
        h("div", { className: "cc-bar" }, copy),
        h(
          "table",
          { className: "fq-table rd-table rd-hits" },
          h("thead", {}, h("tr", {}, ...["Word", "Reads", "Found as", "Meaning"].map((t) => h("th", { scope: "col", textContent: t })))),
          h(
            "tbody",
            {},
            ...hits.slice(0, SHOWN).map((x) => {
              const open = h("button", { type: "button", className: "sd-word", textContent: x.word, title: "Every line with it in the Concordance" });
              open.onclick = () => askConcordance(x.word, "word", null);
              return h("tr", {}, h("td", {}, open), h("td", { className: "ipa", textContent: x.text }), h("td", { className: "ipa", textContent: x.candidate.word }), h("td", { textContent: x.candidate.meaning }));
            }),
          ),
        ),
        ...(hits.length > SHOWN ? [h("p", { className: "note", textContent: `The first ${SHOWN} of ${hits.length} are listed; the copy has all.` })] : []),
      );
    };

    /** Keep a test with the project, so every try is counted. */
    const count = async (t: Omit<Tried, "reading" | "when">) => {
      const projectNow = shownFor.split("|")[0];
      const now = new Date();
      try {
        const all = await readingTried({ test: { ...t, reading: name.value.trim(), when: `${localDay(now)} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` } });
        if (shownFor.split("|")[0] === projectNow) tried = all.tried;
      } catch (e) {
        showToast({ tone: "error", lines: [`The test could not be counted: ${errorText(e)}`] });
      }
    };

    /** Signs whose values disagree with most of what the grid ties them to. */
    const drawDoubts = (fit: Fit) => {
      if (fit.doubts.length === 0) return;
      found.replaceChildren(
        h(
          "table",
          { className: "fq-table rd-table rd-doubts" },
          h("thead", {}, h("tr", {}, ...["Sign", "Value", "Agrees with", "Of"].map((t) => h("th", { scope: "col", textContent: t })))),
          h("tbody", {}, ...fit.doubts.map((d) => h("tr", {}, h("td", { className: "ipa", textContent: d.sign }), h("td", { className: "ipa", textContent: d.value }), h("td", { className: "num", textContent: String(d.agree) }), h("td", { className: "num", textContent: String(d.ties) })))),
        ),
      );
    };

    goGrid.onclick = async () => {
      await keep();
      forget();
      const s = setup();
      if (s.values.size === 0) {
        result.replaceChildren(h("p", { textContent: "Give some signs a value first." }));
        return;
      }
      const mine = ++running;
      const projectNow = shownFor.split("|")[0];
      result.replaceChildren(h("p", { textContent: "Working out the grid…" }));
      await new Promise((r) => setTimeout(r, 0));
      const fit = gridFit(s.words, s.mode, s.values, Number(deals.value));
      if (fit !== null) await count({ id: gridTestId(s), how: "grid", found: fit.vowels.agree + fit.consonants.agree, words: fit.vowels.of + fit.consonants.of, expected: Math.max(fit.expected, fit.expectedAlike), p: Math.max(fit.p, fit.pAlike) });
      if (mine !== running || shownFor.split("|")[0] !== projectNow) return;
      const said = fitLines(fit, tried.length);
      result.className = `rd-result rd-${said.tone}`;
      result.replaceChildren(...said.lines.map((l) => h("p", { textContent: l })));
      if (fit !== null && said.tone !== "none") drawDoubts(fit);
      drawLog();
    };

    go.onclick = async () => {
      if (go.textContent === "Stop") {
        forget();
        return;
      }
      await keep();
      forget();
      const s = setup();
      if (s.values.size === 0 || s.candidates.length === 0) {
        result.replaceChildren(h("p", { textContent: s.values.size === 0 ? "Give some signs a value first." : source.value === "typed" ? "Type the words to look for first." : "The lexicon is empty: add the words to look for there, or type them here." }));
        return;
      }
      const mine = ++running;
      const projectNow = shownFor.split("|")[0];
      const t = tester(s);
      const trials = t.words === 0 ? 0 : Number(deals.value);
      const random = seeded(seedFor(s));
      const any: number[] = [];
      const alike: number[] = [];
      go.textContent = "Stop";
      while (alike.length < trials) {
        const until = performance.now() + 40;
        while (alike.length < trials && performance.now() < until) {
          any.push(t.deal(random, false));
          alike.push(t.deal(random, true));
        }
        result.replaceChildren(h("p", { textContent: `Dealing the values out at random: ${alike.length.toLocaleString()} of ${trials.toLocaleString()}…` }));
        await new Promise((r) => setTimeout(r, 0));
        if (mine !== running) return;
      }
      go.textContent = "Test against chance";
      const v = verdict(t, any, alike);
      hits = t.hits;
      if (t.words > 0) {
        await count({ id: testId(s), how: s.how, found: v.found, words: v.words, expected: Math.max(v.expected, v.expectedAlike), p: Math.max(v.p, v.pAlike) });
        if (mine !== running || shownFor.split("|")[0] !== projectNow) return;
      }
      const said = verdictLines(v, tried.length);
      result.className = `rd-result rd-${said.tone}`;
      result.replaceChildren(...said.lines.map((l) => h("p", { textContent: l })));
      drawHits();
      drawLog();
    };

    pick.onchange = () => {
      const r = kept.find((x) => x.name === pick.value);
      if (r) void queue.then(() => show(kept.find((x) => x.name === r.name) ?? r, true));
    };
    add.onclick = () =>
      void keep().then(() => {
        show({ ...blank(freeName()), mode: onScreen().mode, track: trackPick.value }, false);
        name.focus();
        name.select();
      });
    drop.onclick = async () => {
      if (current === null) return;
      if (!armed) {
        armed = true;
        drop.textContent = "Delete it? Its tests stay counted";
        return;
      }
      try {
        const all = await deleteReading({ name: current });
        kept = all.readings;
        tried = all.tried;
        const next = kept[0];
        show(next ?? blank(freeName()), next !== undefined);
      } catch (e) {
        showToast({ tone: "error", lines: [errorText(e)] });
      }
    };
    draft.onclick = () => {
      const m = onScreen().mode;
      const has = new Set(values.value.split(/\r?\n/u).map((l) => l.trim().split(/[\s=]/u)[0]!));
      const missing = signTable(words, m).map((r) => r.sign).filter((x) => !has.has(x));
      if (missing.length === 0) return;
      values.value = [values.value.trimEnd(), draftValues(missing, 200)].filter((x) => x !== "").join("\n");
      sums();
      void keep();
    };
    let timer: number | undefined;
    for (const f of [name, note, mode, values, madeFrom, source, candidates]) {
      f.addEventListener("input", () => {
        if (f !== name && f !== note) forget();
        window.clearTimeout(timer);
        timer = window.setTimeout(sums, 200);
      });
      f.addEventListener("change", () => {
        sums();
        void keep();
      });
    }
    trackPick.onchange = () => {
      forget();
      void keep();
      void readTrack();
    };
    for (const f of [spell, how, least, deals]) f.addEventListener("change", forget);

    // The rules may have been written in the Sound changes panel since.
    el.addEventListener("focusin", (e) => {
      if (e.relatedTarget instanceof Node && el.contains(e.relatedTarget)) return;
      void soundChanges().then(
        (r) => {
          rules = r;
          spellLabel.hidden = r.trim() === "";
        },
        () => {},
      );
    });

    const layout = () =>
      el.replaceChildren(
        h("div", { className: "cc-bar" }, pick, add, drop),
        h("p", { className: "note", textContent: "A reading says what each sign stands for. Any reading turns some words into words of some language, so test it: wugs gives the same values to the wrong signs at random, many times, and counts how many words those find." }),
        h(
          "div",
          { className: "sca-top" },
          h("div", { className: "sca-col" }, name, note, h("div", { className: "cc-bar" }, trackPick, mode, draft), values, problems, covered, asRead),
          h(
            "div",
            { className: "sca-col" },
            h("label", { className: "rd-label", textContent: "Words it was made from" }),
            h("p", { className: "note", textContent: "Names or words you used to work the values out. They fit because you made them fit, so they are left out of the test." }),
            madeFrom,
            h("label", { className: "rd-label", textContent: "Words to look for" }),
            source,
            candidates,
            spellLabel,
            h("div", { className: "cc-bar" }, how, least, deals),
            h("div", { className: "cc-bar" }, go, goGrid),
            result,
          ),
        ),
        found,
        log,
      );

    const unprovide = provide("readings", () => [
      { id: "readings:test", title: "Test this reading against chance", group: "Readings", words: ["decipherment", "hypothesis", "significance", "permutation", "linear b", "script"], run: () => go.click() },
      { id: "readings:grid", title: "Test this reading against the grid of signs", group: "Readings", words: ["decipherment", "kober", "ventris", "syllabary", "vowel", "consonant"], run: () => goGrid.click() },
      { id: "readings:new", title: "New reading of the script", group: "Readings", words: ["decipherment", "hypothesis", "sign values"], run: () => add.click() },
    ]);

    const render = () => {
      const s = getState();
      const key = s.kind === "open" ? `${s.info.projectId}|${dataGeneration()}|${lexiconRevision()}` : "closed";
      if (key === shownFor) return;
      const same = s.kind === "open" && shownFor.split("|")[0] === s.info.projectId;
      shownFor = key;
      if (s.kind !== "open") {
        forget();
        el.replaceChildren(emptyState("Readings", "Open a project to try out readings of its script."));
        return;
      }
      const mine = key;
      if (!same) {
        forget();
        el.replaceChildren(emptyState("Readings", "Reading the texts…"));
      }
      void Promise.all([soundWords({ tierId: null, textId: null }), lexiconList({ query: "" }), readings(), soundChanges()]).then(
        ([w, lex, all, sca]) => {
          if (mine !== shownFor) return;
          tracks = w.tracks;
          headwords = lex.filter((r) => r.lemma.trim() !== "").map((r) => ({ word: r.lemma, meaning: r.glosses.join("; ") }));
          rules = sca;
          kept = all.readings;
          tried = all.tried;
          // Someone at work in a field keeps what is typed; the rest follows the project.
          if (same && el.contains(document.activeElement)) {
            drawPick();
            fillTracks(trackPick.value);
            void readTrack();
          } else {
            const r = kept.find((x) => x.name === current) ?? kept[0];
            if (!same) layout();
            show(r ?? blank(freeName()), r !== undefined);
          }
          drawLog();
        },
        (e) => {
          if (mine === shownFor) el.replaceChildren(emptyState("Readings", errorText(e)));
        },
      );
    };
    return { element: el, render, dispose: unprovide };
  },
};
