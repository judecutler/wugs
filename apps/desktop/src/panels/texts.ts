import { allomorphSets, setNote, soundsLine } from "../affixes/allomorphs";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { glottologPlace, lexiconList, wordOrder, orthographyGet, projectAffixes, projectProgress, soundWords, typologyAnswers, typologyProfile } from "../api";
import { corpusForm } from "../texts/corpus-form";
import { featuresOf, grammarSketch, graphemesOf, morphemesOf, sketchAbbreviations, type Feature } from "../grammar/sketch";
import { defaultTrack } from "../sounds/ipa";
import { toGrid } from "../orthography/logic";
import { SOURCES } from "../typology/logic";
import { marked, slotChart, slotLabel } from "../affixes/logic";
import { abbreviationMeanings, chatMorSummary, chatReadMor, createText, readTierGlossing, tierGlossing, topicsOverview, errorText, exportArchiveSheet, exportCldf, exportFlashcards, exportParallel, exportTables, exportSpelling, exportUnimorph, exportWebsite, exportCorpus, exportDictionary, exportLexicon, exportLexiconTable, exportText, importLexiconTable, glossGet, glottologFind, importFile, projectLanguage, saveDocument, textMetadata, sealProject, setProjectLanguage, wikipediaImport, type LexiconFormat, type TextDetail, type TextFormat } from "../api";
import { CARD_ORDERS, corpusLines, dictionaryLines, flashcardLines, parallelLines, tablesLines, spellingLines, unimorphLines, sheetLines, glottocodeProblem, isoProblem, languoidLine, pickedLanguage, publishedLines, siteLines, worthLooking, type Language, type Languoid } from "../cldf/logic";
import { glossed, numbering, textDocument } from "../gloss/document";
import { sentencesOf } from "../interlinear/logic";
import { abbreviationList, abbreviationsOf } from "../gloss/abbreviations";
import { EXAMPLE_FORMATS, type Example, type ExampleFormat } from "../gloss/example";
import { translationLines } from "../gloss/translation";
import { detailsSection, importMetadataTable } from "../metadata/section";
import { megabytes } from "../assist/logic";
import { localDay } from "../dates";
import { readerDetails, readerGlossary, readerHtml, type GlossedWord, type ReaderSentence } from "../reader/booklet";
import { emptyState, h } from "../dom";
import { attempt, getState, refreshAll, reloadTexts, selectText, showToast, touchLexicon } from "../store";
import { morOfferLines, morReadLines } from "../chat/mor";
import { readGlossingLines, tierGlossingLines, type TierGlossing } from "../elan/glossing";
import { batchLines, exportedAllLines, saymoreLines, type BatchResult } from "../drop/logic";
import { importSessions, projectTitle, setProjectTitle } from "../api";
import { alignLine, pairNote, toWrite, writtenLine, type Alignment } from "../align/logic";
import { alignPreview, alignWrite } from "../api";
import { loanSources, tableImportLines } from "../lexicon/logic";
import { textList } from "../texts/list";
import { sliced, type PanelDef } from "./panel";
import { provide } from "../palette/registry";

async function newText(title: string) {
  if (title === "") return;
  await attempt(async () => {
    const textId = await createText({ title });
    await reloadTexts();
    await selectText(textId);
  });
}

const TEXT_FORMATS: [TextFormat, string][] = [
  ["elan", "ELAN (.eaf)"],
  ["flextext", "FLEx (.flextext)"],
  ["textgrid", "Praat (.TextGrid)"],
  ["conllu", "CoNLL-U, Universal Dependencies (.conllu)"],
  ["tei", "TEI P5 (.xml)"],
  ["pangloss", "Pangloss archive XML (.xml)"],
  ["vertical", "CWB vertical: CQPweb, Sketch Engine (.vert)"],
  ["antconc", "AntConc, words tagged word_TAG (.txt)"],
  ["toolboxtext", "Toolbox interlinear text (.txt)"],
  ["plaintext", "Plain text, a line per segment (.txt)"],
  ["table", "Spreadsheet, a row per sentence (.csv)"],
  ["srt", "Subtitles for a video, SubRip (.srt)"],
  ["vtt", "Subtitles for the web, WebVTT (.vtt)"],
  ["audacity", "Audacity labels (.txt)"],
  ["chat", "CHAT for CLAN, CHILDES and TalkBank (.cha)"],
  ["exmaralda", "EXMARaLDA Partitur Editor (.exb)"],
];
const LEXICON_FORMATS: [LexiconFormat | "table", string][] = [
  ["lift", "LIFT (FLEx, WeSay)"],
  ["toolbox", "Toolbox (.txt)"],
  ["table", "Spreadsheet, a row per sense (.csv)"],
  ["teilex0", "TEI Lex-0 dictionary (.xml)"],
];

// Kept across redraws, so a choice survives a text being added elsewhere.
let textFormat: TextFormat = "elan";
let lexiconFormat: LexiconFormat | "table" = "lift";
let busy: string | null = null;
// The project's language, fetched once per project; the CLDF choice resets with it.
let language: { project: string; value: Language } | null = null;
/** The project's own title, as read for that project; a draft while typed. */
let title: { project: string; value: string } | null = null;
let titleDraft: string | null = null;
let languageFor: string | null = null;
let includeRestricted = false;
/** Whether a CLDF dataset carries a sound clip per timed example (remembered on this computer). */
const AUDIO_KEY = "wugs.cldf.audio";
let cldfAudio = ((): boolean => {
  try {
    return localStorage.getItem(AUDIO_KEY) !== "off";
  } catch {
    return true;
  }
})();
// What is typed but not saved yet, so a redraw while typing keeps it.
const drafts: Partial<Language> = {};
let exampleFormat: ExampleFormat = "expex";
// Every open copy of the panel, so the one showing when work ends redraws,
// even if the panel was closed and reopened while it ran.
const live = new Set<() => void>();
const redrawAll = () => {
  for (const draw of live) draw();
};

async function chooseFolder(title: string): Promise<string | null> {
  const folder = await pickFile({ directory: true, title });
  return typeof folder === "string" ? folder : null;
}

/** Run one import or export at a time, showing what it is doing on its button. */
async function work(label: string, action: () => Promise<void>) {
  if (busy !== null) return;
  busy = label;
  redrawAll();
  try {
    await action();
  } catch (e) {
    showToast({ tone: "error", lines: [errorText(e)] });
  }
  busy = null;
  redrawAll();
}

async function importOne() {
  const path = await pickFile({
    title: "Import a file from ELAN, FLEx, Praat, Toolbox, CoNLL-U or TEI, or plain text",
    filters: [
      { name: "ELAN, FLEx, Praat, Toolbox, CoNLL-U, TEI, tables of sentences, CHAT, EXMARaLDA, subtitles, Audacity labels, IVTFF, plain text", extensions: ["eaf", "flextext", "lift", "TextGrid", "textgrid", "db", "sfm", "lex", "conllu", "conll", "xml", "tei", "csv", "tsv", "xlsx", "xls", "ods", "srt", "vtt", "cha", "exb", "txt"] },
      { name: "All files", extensions: ["*"] },
    ],
    multiple: true,
  });
  const paths = typeof path === "string" ? [path] : Array.isArray(path) ? path : [];
  if (paths.length === 0) return;
  if (paths.length > 1) {
    await importMany(paths);
    return;
  }
  await work("import", async () => {
    const r = await importFile({ path: paths[0]! });
    // The report first: a failed refresh below must not hide that the import worked.
    showToast({ tone: "info", lines: [`Imported ${r.format}.`, ...r.lines] });
    if (r.lexicon) touchLexicon();
    await attempt(async () => {
      await reloadTexts();
      if (r.text !== null) await selectText(r.text);
    });
    // An ELAN file that keeps its glossing in tiers: offer to read them as glossing.
    if (r.format === "ELAN" && r.text !== null) {
      const text = r.text;
      await attempt(async () => {
        const g = (await tierGlossing(text))[0];
        if (g !== undefined) showToast({ tone: "info", lines: [`Imported ${r.format}.`, ...r.lines, ...tierGlossingLines(g)], action: { label: "Read as glossing", run: () => void readGlossingOf(text, g) } });
      });
    }
    // A CHAT transcript with CLAN's %mor (and %gra): offer to read them as tags and trees.
    if (r.format === "CHAT transcript" && r.text !== null) {
      const text = r.text;
      await attempt(async () => {
        const offer = morOfferLines(await chatMorSummary(text));
        if (offer !== null) showToast({ tone: "info", lines: [`Imported ${r.format}.`, ...r.lines, ...offer], action: { label: "Read %mor", run: () => void readMorOf(text) } });
      });
    }
  });
}

/** Several files picked at once: one after another, with progress, and one report. */
async function importMany(paths: readonly string[]) {
  await work("import", async () => {
    const results: BatchResult[] = [];
    let lexicon = false;
    let last: string | null = null;
    for (const [i, path] of paths.entries()) {
      const name = path.split(/[\\/]/u).pop() ?? path;
      showToast({ tone: "info", lines: [`Importing ${i + 1} of ${paths.length}: «${name}»…`] });
      try {
        const r = await importFile({ path });
        results.push({ name, format: r.format, error: null });
        lexicon ||= r.lexicon;
        last = r.text ?? last;
      } catch (e) {
        results.push({ name, format: null, error: errorText(e) });
      }
    }
    showToast({ tone: results.some((r) => r.error !== null) ? "warn" : "info", lines: batchLines(results) });
    if (lexicon) touchLexicon();
    await attempt(async () => {
      await reloadTexts();
      if (last !== null) await selectText(last);
    });
  });
}

/** Read a text's word, morph and gloss tiers as its glossing. */
async function readGlossingOf(textId: string, g: TierGlossing) {
  await attempt(async () => {
    const r = await readTierGlossing(textId, g.index);
    showToast({ tone: "info", lines: readGlossingLines(r) });
    await refreshAll();
  });
}

async function readMorOf(textId: string) {
  await attempt(async () => {
    showToast({ tone: "info", lines: morReadLines(await chatReadMor(textId)) });
    await refreshAll();
  });
}

/** The palette's way in for CHAT: the text on screen's %mor and %gra. */
async function offerMorOfShown() {
  const s = getState();
  if (s.kind !== "open" || s.text === null) {
    showToast({ tone: "warn", lines: ["Open a text first."] });
    return;
  }
  const textId = s.text.id;
  await attempt(async () => {
    const offer = morOfferLines(await chatMorSummary(textId));
    if (offer === null) showToast({ tone: "info", lines: ["This text has no %mor tiers to read."] });
    else showToast({ tone: "info", lines: offer, action: { label: "Read %mor", run: () => void readMorOf(textId) } });
  });
}

/** The palette's way in: the text on screen's glossing tiers, or why there are none. */
async function offerGlossingOfShown() {
  const s = getState();
  if (s.kind !== "open" || s.text === null) {
    showToast({ tone: "warn", lines: ["Open a text first."] });
    return;
  }
  const textId = s.text.id;
  await attempt(async () => {
    const g = (await tierGlossing(textId))[0];
    if (g === undefined) {
      showToast({ tone: "info", lines: ["This text has no tiers of words under its sentences to read as glossing."] });
      return;
    }
    showToast({ tone: "info", lines: tierGlossingLines(g), action: { label: "Read as glossing", run: () => void readGlossingOf(textId, g) } });
  });
}

async function importDetails() {
  const path = await pickFile({
    title: "Import document details: a table with a row per text (a title or file column, then author, date, genre…)",
    filters: [
      { name: "Tables", extensions: ["csv", "tsv", "txt", "xlsx", "xls", "ods"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (typeof path !== "string") return;
  await work("details", () => importMetadataTable(path));
}

async function importLexTable() {
  const path = await pickFile({
    title: "Import a lexicon table: a row per sense, with a word (lemma or headword) column and a gloss column; category, definition and glosses in other languages are read too",
    filters: [
      { name: "Tables", extensions: ["csv", "tsv", "txt", "xlsx", "xls", "ods"] },
      { name: "CLDF Dictionary", extensions: ["json", "csv"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (typeof path !== "string") return;
  await work("lexicon-table", async () => {
    const r = await importLexiconTable({ path });
    touchLexicon();
    showToast({ tone: r.ambiguous.length > 0 ? "warn" : "info", lines: tableImportLines(r) });
  });
}

async function exportOne(textId: string) {
  const folder = await chooseFolder("Choose where the exported text goes");
  if (folder === null) return;
  await work("text", async () => {
    const r = await exportText({ textId, format: textFormat, folder });
    showToast({ tone: r.notes.length > 0 ? "warn" : "info", lines: [`Saved ${r.path}.`, ...r.notes] });
  });
}

/** Every text in the chosen format, one file each, into one folder (each export as Export… writes it). */
async function exportAll(texts: { id: string; title: string }[]) {
  const folder = await chooseFolder("Choose where the exported texts go");
  if (folder === null) return;
  await work("all", async () => {
    let saved = 0;
    let notes = 0;
    const failed: { title: string; error: string }[] = [];
    for (const [i, t] of texts.entries()) {
      showToast({ tone: "info", lines: [`Exporting ${i + 1} of ${texts.length}: «${t.title || "untitled"}»…`] });
      try {
        const r = await exportText({ textId: t.id, format: textFormat, folder });
        saved += 1;
        if (r.notes.length > 0) notes += 1;
      } catch (e) {
        failed.push({ title: t.title, error: errorText(e) });
      }
    }
    showToast({ tone: failed.length > 0 ? "warn" : "info", lines: exportedAllLines(saved, texts.length, folder, failed, notes) });
  });
}

/** A SayMore project's sessions, each as a text with its recording and details. */
async function importSaymoreProject() {
  const folder = await chooseFolder("Choose the SayMore or lameta project's folder (the one holding Sessions), or a folder of IMDI files");
  if (folder === null) return;
  await work("saymore", async () => {
    const r = await importSessions({ folder });
    showToast({ tone: r.failed.length > 0 ? "warn" : "info", lines: saymoreLines(r) });
    await reloadTexts();
    if (r.text !== null) await selectText(r.text);
    await refreshAll();
  });
}

async function exportLex() {
  const folder = await chooseFolder("Choose where the exported lexicon goes");
  if (folder === null) return;
  await work("lexicon", async () => {
    if (lexiconFormat === "table") {
      const path = await exportLexiconTable({ folder });
      showToast({ tone: "info", lines: [`Saved ${path}.`, "A row per sense; Excel, LibreOffice and Google Sheets open it, and Import a lexicon table reads it back."] });
      return;
    }
    const r = await exportLexicon({ format: lexiconFormat, folder });
    showToast({ tone: "info", lines: [`Saved ${r.path}.`, ...r.notes] });
  });
}

async function exportSheet() {
  const folder = await chooseFolder("Choose where the catalogue sheet goes");
  if (folder === null) return;
  await work("sheet", async () => {
    const r = await exportArchiveSheet({ folder });
    showToast({ tone: r.withoutRecording > 0 ? "warn" : "info", lines: sheetLines(r) });
  });
}

async function seal() {
  const folder = await chooseFolder("Choose where the archive package goes");
  if (folder === null) return;
  await work("seal", async () => {
    const r = await sealProject({ folder, date: localDay(new Date()) });
    showToast({
      tone: r.restricted ? "warn" : "info",
      lines: [
        `Sealed ${r.texts} text${r.texts === 1 ? "" : "s"} and ${r.lexemes} lexicon entr${r.lexemes === 1 ? "y" : "ies"} into ${r.path} (${r.files} files, ${megabytes(r.bytes)}).`,
        "It holds ELAN, FLEx and LIFT copies, archive metadata, every recording and the full history, with checksums (BagIt), ready to deposit.",
        ...(r.restricted ? ["Some of the project is restricted, and the package holds it too: treat the package as restricted."] : []),
      ],
    });
  });
}

async function loadLanguage(project: string) {
  if (languageFor === project) return;
  languageFor = project;
  includeRestricted = false;
  lookup += 1;
  matchesBox.replaceChildren();
  for (const k of Object.keys(drafts) as (keyof Language)[]) delete drafts[k];
  titleDraft = null;
  try {
    language = { project, value: await projectLanguage() };
  } catch {
    language = { project, value: { name: "", glottocode: "", iso: "" } };
  }
  title = { project, value: await projectTitle().catch(() => "") };
  redrawAll();
}

async function saveLanguage(project: string, next: Language) {
  const problem = glottocodeProblem(next.glottocode) ?? isoProblem(next.iso);
  if (problem !== null) {
    showToast({ tone: "warn", lines: [problem] });
    return;
  }
  const now = language?.value;
  if (now !== undefined && now.name === next.name.trim() && now.glottocode === next.glottocode.trim().toLowerCase() && now.iso === next.iso.trim().toLowerCase()) return;
  try {
    const saved = await setProjectLanguage({ language: next });
    if (languageFor === project) language = { project, value: saved };
  } catch (e) {
    showToast({ tone: "error", lines: [errorText(e)] });
  }
  redrawAll();
}

/** The Glottolog matches under the Language row, filled in place as the
 * person types (never by a redraw, so the field keeps its focus). */
let lookup = 0;
const matchesBox = h("div", { className: "glotto-matches" });
matchesBox.setAttribute("role", "list");
matchesBox.setAttribute("aria-label", "Glottolog matches");

function showMatches(project: string, hits: Languoid[], typedName: string) {
  matchesBox.replaceChildren(
    ...hits.map((l) => {
      const b = h("button", { type: "button", className: "glotto-match", textContent: languoidLine(l), title: "Use this language's Glottocode and ISO code" });
      b.setAttribute("role", "listitem");
      // Picking with the mouse keeps focus in the field, so its half-typed
      // text is not saved as the name first.
      b.onmousedown = (ev) => ev.preventDefault();
      b.onclick = () => {
        const now = language?.project === project ? language.value : { name: "", glottocode: "", iso: "" };
        for (const k of Object.keys(drafts) as (keyof Language)[]) delete drafts[k];
        matchesBox.replaceChildren();
        void saveLanguage(project, pickedLanguage(now, l, typedName));
      };
      return b;
    }),
    ...(hits.length > 0 ? [h("p", { className: "note", textContent: "From Glottolog 5.4 (CC BY 4.0), kept in the app: nothing is sent." })] : []),
  );
}

/** Look a typed name or code up in Glottolog, a moment after typing stops. */
function lookUp(project: string, typed: string, fromName: boolean) {
  const mine = ++lookup;
  if (!worthLooking(typed)) {
    matchesBox.replaceChildren();
    return;
  }
  window.setTimeout(async () => {
    if (mine !== lookup) return;
    try {
      const hits = await glottologFind({ query: typed });
      if (mine === lookup) showMatches(project, hits, fromName ? typed : "");
    } catch {
      matchesBox.replaceChildren();
    }
  }, 150);
}

/** Name, Glottocode and ISO 639-3, each saved on Enter or when focus leaves
 * it; typing a name or a code offers Glottolog's matches under the row. */
function languageRow(project: string): HTMLElement {
  const v = language?.project === project ? language.value : { name: "", glottocode: "", iso: "" };
  const field = (key: keyof Language, placeholder: string, title: string, size: number) => {
    const input = h("input", { value: drafts[key] ?? v[key], placeholder, title, size, spellcheck: false });
    input.setAttribute("aria-label", `Language: ${placeholder}`);
    input.oninput = () => {
      drafts[key] = input.value;
      if (key !== "iso") lookUp(project, input.value, key === "name");
    };
    const commit = () => {
      delete drafts[key];
      void saveLanguage(project, { ...v, [key]: input.value });
    };
    input.onchange = commit;
    input.onkeydown = (ev: KeyboardEvent) => {
      if (ev.key === "Enter" && !ev.isComposing) commit();
      if (ev.key === "Escape") matchesBox.replaceChildren();
    };
    return input;
  };
  const titleInput = h("input", {
    value: titleDraft ?? (title?.project === project ? title.value : ""),
    placeholder: v.name.trim() === "" ? "Project title" : `${v.name.trim()} documentation`,
    title: "The project's title, as sealed packages and archive records name it (OLAC, the BagIt package); shared with every device",
    size: 30,
    spellcheck: false,
  });
  titleInput.setAttribute("aria-label", "Project title");
  titleInput.oninput = () => (titleDraft = titleInput.value);
  const commitTitle = () => {
    titleDraft = null;
    const next = titleInput.value.trim();
    if (title?.project === project && title.value === next) return;
    void setProjectTitle({ title: next }).then(
      () => {
        if (languageFor === project) title = { project, value: next };
      },
      (e) => showToast({ tone: "error", lines: [errorText(e)] }),
    );
  };
  titleInput.onchange = commitTitle;
  titleInput.onkeydown = (ev: KeyboardEvent) => {
    if (ev.key === "Enter" && !ev.isComposing) commitTitle();
  };
  return h(
    "div",
    { className: "glotto" },
    h("div", { className: "share-row" }, h("span", { className: "share-label", textContent: "Project" }), titleInput),
    h(
      "div",
      { className: "share-row" },
      h("span", { className: "share-label", textContent: "Language" }),
      field("name", "Name", "The language this project documents, as you call it; typing it offers Glottolog's matches", 14),
      field("glottocode", "Glottocode", "From glottolog.org, like stan1293: lets the data join other datasets. Typing a name or code here offers matches too", 9),
      field("iso", "ISO 639-3", "Three letters, like tur: archives use it in their catalogue", 9),
    ),
    matchesBox,
  );
}

async function exportDict() {
  const folder = await chooseFolder("Choose where the dictionary goes");
  if (folder === null) return;
  await work("dictionary", async () => {
    const r = await exportDictionary({ folder, date: localDay(new Date()), includeRestricted });
    showToast({ tone: r.restrictedLeftOut > 0 ? "warn" : "info", lines: dictionaryLines(r) });
  });
}

async function exportCards() {
  const folder = await chooseFolder("Choose where the flashcards go");
  if (folder === null) return;
  await work("flashcards", async () => {
    const order = (CARD_ORDERS.find((o) => o.id === cardOrder) ?? CARD_ORDERS[0]!).order;
    const r = await exportFlashcards({ folder, date: localDay(new Date()), includeRestricted, order });
    showToast({ tone: "info", lines: flashcardLines(r) });
  });
}

async function exportParallelCorpus() {
  const folder = await chooseFolder("Choose where the parallel corpus goes");
  if (folder === null) return;
  await work("parallel", async () => {
    const r = await exportParallel({ folder, date: localDay(new Date()), includeRestricted });
    showToast({ tone: r.restrictedLeftOut > 0 ? "warn" : "info", lines: parallelLines(r) });
  });
}

async function exportForCode() {
  const folder = await chooseFolder("Choose where the tables go");
  if (folder === null) return;
  await work("tables", async () => {
    const r = await exportTables({ folder, date: localDay(new Date()), includeRestricted });
    showToast({ tone: r.restrictedLeftOut > 0 ? "warn" : "info", lines: tablesLines(r) });
  });
}

async function exportSpellingFiles() {
  const folder = await chooseFolder("Choose where the spelling dictionary goes");
  if (folder === null) return;
  await work("spelling", async () => {
    const r = await exportSpelling({ folder, date: localDay(new Date()) });
    showToast({ tone: "info", lines: spellingLines(r) });
  });
}

async function exportUnimorphForms() {
  const folder = await chooseFolder("Choose where the UniMorph forms go");
  if (folder === null) return;
  await work("unimorph", async () => {
    const r = await exportUnimorph({ folder, date: localDay(new Date()) });
    showToast({ tone: r.unknown.length > 0 ? "warn" : "info", lines: unimorphLines(r) });
  });
}

async function exportCwb() {
  const folder = await chooseFolder("Choose where the corpus goes");
  if (folder === null) return;
  await work("cwb", async () => {
    const r = await exportCorpus({ folder, date: localDay(new Date()), includeRestricted });
    showToast({ tone: r.notes.length > 0 || r.restrictedLeftOut > 0 ? "warn" : "info", lines: corpusLines(r) });
  });
}

async function publishCldf() {
  const folder = await chooseFolder("Choose where the CLDF dataset goes");
  if (folder === null) return;
  await work("cldf", async () => {
    const r = await exportCldf({ folder, date: localDay(new Date()), includeRestricted, audio: cldfAudio });
    showToast({ tone: r.notes.length > 0 ? "warn" : "info", lines: publishedLines(r) });
  });
}

async function publishSite() {
  const folder = await chooseFolder("Choose where the website goes");
  if (folder === null) return;
  await work("site", async () => {
    const r = await exportWebsite({ folder, date: localDay(new Date()), includeRestricted, audio: cldfAudio });
    showToast({ tone: r.restrictedLeftOut > 0 || r.clipsMissing > 0 ? "warn" : "info", lines: siteLines(r) });
  });
}

/** A grammar sketch to start from: what the project knows about its sounds,
 * spelling, morphemes, typology and texts, with places to write. */
async function exportSketch() {
  const folder = await chooseFolder("Choose where the grammar sketch goes");
  if (folder === null) return;
  await work("sketch", async () => {
    const [language, progress, entries, ortho] = await Promise.all([projectLanguage(), projectProgress(), lexiconList({ query: "" }), orthographyGet()]);
    const first = await soundWords({ tierId: null, textId: null });
    const track = defaultTrack(first.tracks);
    const words = track === null ? first : await soundWords({ tierId: track, textId: null });
    let features: Feature[] = [];
    let featureSource = "";
    if (language.glottocode !== "") {
      for (const [source] of SOURCES) {
        const ours = await typologyAnswers({ source });
        if (ours.length === 0) continue;
        const profile = await typologyProfile({ glottocode: language.glottocode, source });
        const found = featuresOf(profile.features, ours);
        if (found.length > features.length) {
          features = found;
          featureSource = profile.edition;
        }
      }
    }
    const morphemes = morphemesOf(entries);
    const affixes = await projectAffixes().catch(() => null);
    const slots = affixes === null ? [] : slotChart(affixes.affixes).map((c) => ({ label: slotLabel(c.slot), affixes: c.affixes.map((a) => `${marked(a)} ${a.gloss}`.trim()) }));
    const allomorphs =
      affixes === null
        ? []
        : allomorphSets(affixes.affixes).map((s) => ({ gloss: s.gloss, forms: s.members.map((m) => ({ form: marked(m.affix), uses: m.affix.uses, next: soundsLine(m.next), vowel: soundsLine(m.vowel) })), note: setNote(s) }));
    const graphemes = graphemesOf(toGrid(ortho.profile));
    const order = await wordOrder().catch(() => undefined);
    const place = language.glottocode === "" ? null : await glottologPlace({ glottocode: language.glottocode }).catch(() => null);
    const topics = await topicExamples().catch(() => []);
    // The abbreviations the sketch's glosses use, with the project's meanings, else Leipzig's.
    const usedAbbrs = sketchAbbreviations({ slots, allomorphs, morphemes, topics });
    const abbrMeanings = usedAbbrs.length === 0 ? [] : await abbreviationMeanings(usedAbbrs).catch(() => usedAbbrs.map(() => null));
    const abbreviations = abbreviationList(usedAbbrs, new Map(usedAbbrs.flatMap((a, i) => (abbrMeanings[i] ? [[a, abbrMeanings[i]!] as [string, string]] : []))));
    const html = grammarSketch({
      indices: affixes?.indices,
      abbreviations,
      topics,
      place,
      order,
      language,
      words: track === null ? [] : words.words,
      soundTrack: first.tracks.find((t) => t.id === track)?.name ?? "",
      graphemes,
      morphemes,
      slots,
      allomorphs,
      entries: progress.entries,
      loans: loanSources(entries),
      pronouns: entries.map((e) => ({ lemma: e.homograph === null ? e.lemma : `${e.lemma}${e.homograph}`, category: e.posOfSpeech, gloss: e.glosses[0] ?? "" })),
      features,
      featureSource,
      texts: progress.texts.map((t) => ({ title: t.title, sentences: t.sentences, words: t.words, glossed: t.glossedWords, morphs: t.morphs })),
      date: localDay(new Date()),
      generator: "wugs",
    });
    const r = await saveDocument({ folder, title: `${language.name.trim() || "Language"} grammar sketch`, extension: "html", contents: html });
    const missing = [track === null && "sounds (no transcriptions)", graphemes.length === 0 && "an orthography (no profile kept)", morphemes.length === 0 && "affixes (no entries written like -ler or ni-)", features.length === 0 && "typology (no answers in the Typology panel)"].filter((x): x is string => typeof x === "string");
    showToast({
      tone: "info",
      lines: [`Saved a grammar sketch in ${r.path}. Open it in Word or LibreOffice and write in the bracketed places.`, ...(missing.length > 0 ? [`Still to fill: ${missing.join(", ")}.`] : [])],
    });
  });
}

/** The sentences filed under each grammar topic as glossed examples, at most
 * `TOPIC_EXAMPLES` a topic, for the grammar sketch. */
const TOPIC_EXAMPLES = 30;
async function topicExamples(): Promise<{ name: string; examples: Example[] }[]> {
  const t = await topicsOverview();
  const out: { name: string; examples: Example[] }[] = [];
  for (const topic of t.topics) {
    const examples: Example[] = [];
    for (const s of topic.sentences.slice(0, TOPIC_EXAMPLES)) {
      const v = await glossGet({ textId: s.textId, segmentId: s.segmentId });
      const words = v.words.map((w) => ({ form: w.form, morphs: w.morphs.map((m) => ({ surface: m.surface, type: m.type, gloss: m.gloss })) }));
      examples.push({ number: 0, translation: s.translation, words: words.length > 0 ? words : [{ form: s.content, morphs: [] }] });
    }
    out.push({ name: topic.name, examples });
  }
  return out;
}

/** The text's sentences as the Interlinear tab reads them: the utterance
 * track's, else every speaker's track (a CHAT conversation). */
function sentenceSegments(text: TextDetail) {
  const tiers = text.tiers.map((t) => ({ id: t.id, utterance: t.utterance === true, role: t.role, name: t.name }));
  return sentencesOf(
    text.segments.map((s) => ({ ...s, parent: s.parent ?? null })),
    tiers,
    new Map(),
  );
}

/** The text's glossed sentences as numbered examples, read through the Gloss panel's own view. */
async function examplesOf(text: TextDetail): Promise<{ examples: Example[]; skipped: number }> {
  const segs = sentenceSegments(text);
  const numbers = numbering(segs);
  const examples: Example[] = [];
  let skipped = 0;
  for (const seg of [...segs].sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0))) {
    const v = await glossGet({ textId: text.id, segmentId: seg.id });
    const translation = translationLines(seg, text.segments, text.tiers).find((l) => l.segment !== null)?.segment?.content ?? null;
    const ex: Example = { number: numbers.get(seg.id) ?? 0, translation, words: v.words.map((w) => ({ form: w.form, morphs: w.morphs.map((m) => ({ surface: m.surface, type: m.type, gloss: m.gloss })) })) };
    if (glossed(ex)) examples.push(ex);
    else skipped += 1;
  }
  return { examples, skipped };
}

async function exportExamples(text: TextDetail) {
  const folder = await chooseFolder("Choose where the glossed examples go");
  if (folder === null) return;
  await work("examples", async () => {
    const { examples, skipped } = await examplesOf(text);
    if (examples.length === 0) {
      showToast({ tone: "warn", lines: ["No sentence of this text is glossed yet. Break a sentence into morphs in the Gloss panel first."] });
      return;
    }
    const used = abbreviationsOf(examples);
    const meanings = used.length === 0 ? [] : await abbreviationMeanings(used);
    const abbreviations = abbreviationList(used, new Map(used.flatMap((a, i) => (meanings[i] ? [[a, meanings[i]!] as [string, string]] : []))));
    const unexplained = abbreviations.filter((a) => a.source === "none").length;
    const doc = textDocument(text.title || "Examples", examples, exampleFormat, abbreviations);
    const r = await saveDocument({ folder, title: `${text.title || "text"} examples`, extension: doc.extension, contents: doc.contents });
    const label = EXAMPLE_FORMATS.find((f) => f.id === exampleFormat)?.label ?? "";
    showToast({
      tone: "info",
      lines: [
        `Saved ${examples.length} glossed ${examples.length === 1 ? "example" : "examples"} for ${label} in ${r.path}.`,
        ...(skipped > 0 ? [`${skipped} ${skipped === 1 ? "sentence is" : "sentences are"} not glossed yet and left out.`] : []),
        ...(abbreviations.length > 0 ? [`The ${abbreviations.length} ${abbreviations.length === 1 ? "abbreviation" : "abbreviations"} the glosses use are listed after the examples.`] : []),
        ...(unexplained > 0 ? [`${unexplained} of them ${unexplained === 1 ? "has" : "have"} no meaning yet and ${unexplained === 1 ? "shows" : "show"} “?”: write ${unexplained === 1 ? "it" : "them"} under Abbreviations in the Interlinear panel.`] : []),
        ...(doc.extension === "tex" ? ["Compile it with XeLaTeX or LuaLaTeX, which read IPA and every script."] : []),
      ],
    });
  });
}

let readerLayout: "beside" | "under" = "beside";
/** Whether the reader ends with the words it uses and their meanings. */
let readerWords = true;
/** Which flashcards, in what order (`CARD_ORDERS` id), kept on this computer. */
let cardOrder = (() => {
  try {
    return localStorage.getItem("wugs.flashcards.order") ?? "alphabet";
  } catch {
    return "alphabet";
  }
})();

/** The Wikipedia form: open or not, and what is typed in it (the code kept on this computer). */
const WIKI_KEY = "wugs.texts.wiki";
let wikiOpen = false;
// Pairing the selected text with a text that translates it: which text, and the last preview (for that pair).
let alignOpen = false;
let alignWith = "";
let alignShown: { source: string; translation: string; result: Alignment } | null = null;
/** At most this many pairs are drawn in the preview. */
const ALIGN_SHOWN = 300;

function alignForm(text: TextDetail | null, texts: { id: string; title: string }[]): HTMLElement | null {
  if (!alignOpen || text === null) return null;
  const others = texts.filter((t) => t.id !== text.id);
  if (others.length === 0) return h("div", { className: "align-form" }, h("p", { className: "note", textContent: "Import or make the translation as a text of its own first (a plain-text file, a sentence a line or as prose), then pair it with this one here." }));
  if (!others.some((t) => t.id === alignWith)) alignWith = others[0]?.id ?? "";
  const pick = h("select", {}, ...others.map((t) => h("option", { value: t.id, textContent: t.title || "(untitled)", selected: t.id === alignWith })));
  pick.setAttribute("aria-label", "The text that translates it");
  pick.onchange = () => {
    alignWith = pick.value;
    alignShown = null;
    redrawAll();
  };
  const shown = alignShown !== null && alignShown.source === text.id && alignShown.translation === alignWith ? alignShown.result : null;
  const translationTitle = others.find((t) => t.id === alignWith)?.title || "(untitled)";
  const preview = () =>
    void work("align", async () => {
      alignShown = { source: text.id, translation: alignWith, result: await alignPreview({ source: text.id, translation: alignWith }) };
    });
  const write = () =>
    void work("align", async () => {
      const r = await alignWrite({ source: text.id, translation: alignWith });
      alignShown = { source: text.id, translation: alignWith, result: await alignPreview({ source: text.id, translation: alignWith }) };
      showToast({ tone: "info", lines: [writtenLine(r, translationTitle)] });
      await refreshAll();
    });
  const adds = shown === null ? 0 : toWrite(shown);
  return h(
    "div",
    { className: "align-form" },
    h("p", { className: "note", textContent: "A translation kept as a text of its own, such as a published translation or a parallel text, becomes this text's translation sentence by sentence. Sentences are paired by their lengths, so one translation sentence may cover two of them. Check the pairs before writing." }),
    h("label", {}, "Translated in ", pick),
    h(
      "div",
      { className: "share-row" },
      h("button", { type: "button", textContent: busy === "align" ? "Pairing…" : "Pair the sentences", disabled: busy !== null, onclick: preview }),
      shown === null ? null : h("button", { type: "button", className: "primary", textContent: adds === 0 ? "Nothing to write" : `Write ${adds} ${adds === 1 ? "translation" : "translations"}`, disabled: busy !== null || adds === 0, onclick: write }),
    ),
    shown === null ? null : h("p", { className: "note align-line", textContent: alignLine(shown) }),
    shown === null
      ? null
      : h(
          "table",
          { className: "align-pairs" },
          ...shown.pairs.slice(0, ALIGN_SHOWN).map((p) => {
            const note = pairNote(p);
            return h(
              "tr",
              { className: [note === null ? "" : "align-odd", p.hasOne ? "align-done" : ""].filter(Boolean).join(" "), title: p.hasOne ? "Already translated; left as it is" : (note ?? "") },
              h("td", { textContent: p.source.join(" ‖ ") || "—" }),
              h("td", { textContent: p.translation.join(" ") || "—" }),
            );
          }),
        ),
    shown !== null && shown.pairs.length > ALIGN_SHOWN ? h("p", { className: "note", textContent: `The first ${ALIGN_SHOWN} of ${shown.pairs.length} pairs are shown; writing writes them all.` }) : null,
  );
}

let wikiCode = (() => {
  try {
    return localStorage.getItem(WIKI_KEY) ?? "";
  } catch {
    return "";
  }
})();
let wikiTitles = "";
let wikiRandom = 0;

async function gatherWikipedia() {
  const wiki = wikiCode.trim().toLowerCase();
  const titles = wikiTitles.split(/\r?\n/u).map((t) => t.trim()).filter((t) => t !== "");
  if (wiki === "" || (titles.length === 0 && wikiRandom <= 0)) {
    showToast({ tone: "warn", lines: ["Give the Wikipedia's code (sw for sw.wikipedia.org) and an article title a line, or a number of articles at random."] });
    return;
  }
  try {
    localStorage.setItem(WIKI_KEY, wiki);
  } catch {
    // Kept for this run only.
  }
  await work("wikipedia", async () => {
    const r = await wikipediaImport({ wiki, titles, random: wikiRandom, date: localDay(new Date()) });
    showToast({ tone: "info", lines: r.lines });
    wikiTitles = "";
    await attempt(async () => {
      await reloadTexts();
      if (r.text !== null) await selectText(r.text);
    });
  });
}

let corpusOpen = false;
/** Made once: an import running in it goes on while the panel redraws or closes. */
let corpus: HTMLElement | null = null;

/** The form under the import buttons: which Wikipedia, which articles. */
function wikipediaForm(): HTMLElement | null {
  if (!wikiOpen) return null;
  const code = h("input", { className: "wiki-code", value: wikiCode, placeholder: "sw", spellcheck: false, title: "The start of the Wikipedia's address: sw for sw.wikipedia.org, yo for Yoruba, zh-yue for Cantonese" });
  code.setAttribute("aria-label", "Wikipedia's code");
  code.oninput = () => (wikiCode = code.value);
  const titles = h("textarea", { className: "wiki-titles", rows: 3, value: wikiTitles, placeholder: "Article titles, a line each", spellcheck: false });
  titles.setAttribute("aria-label", "Article titles");
  titles.oninput = () => (wikiTitles = titles.value);
  const random = h("input", { className: "wiki-random", type: "number", min: "0", max: "200", value: String(wikiRandom), title: "How many articles to add at random as well (at most 200)" });
  random.setAttribute("aria-label", "Articles at random");
  random.oninput = () => (wikiRandom = Math.max(0, Math.min(200, Math.floor(Number(random.value) || 0))));
  return h(
    "div",
    { className: "wiki-form" },
    h("p", { className: "note", textContent: "A written corpus to start from, for a language with a Wikipedia of its own. Each article comes in as a text, cut into sentences, with its address and licence (CC BY-SA 4.0) as details. This asks Wikipedia over the internet." }),
    h("label", {}, "Wikipedia ", code, ".wikipedia.org"),
    titles,
    h("label", {}, "and ", random, " at random"),
    h("button", { type: "button", className: "primary", textContent: busy === "wikipedia" ? "Reading Wikipedia…" : "Add the articles", disabled: busy !== null, onclick: () => void gatherWikipedia() }),
  );
}

/** The text read aloud on paper: its sentences in order with their translations, for a reader or a class handout. */
async function exportReader(text: TextDetail) {
  const segs = sentenceSegments(text).filter((s) => s.content.trim() !== "");
  const speakers = new Set(segs.map((s) => s.tier)).size > 1;
  if (segs.length === 0) {
    showToast({ tone: "warn", lines: ["This text has no transcribed sentences yet."] });
    return;
  }
  const folder = await chooseFolder("Choose where the reader goes");
  if (folder === null) return;
  await work("reader", async () => {
    const numbers = numbering(segs);
    const rows: ReaderSentence[] = [...segs]
      .sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0))
      .map((seg) => ({
        number: numbers.get(seg.id) ?? 0,
        text: seg.content,
        translation: translationLines(seg, text.segments, text.tiers).find((l) => l.segment !== null)?.segment?.content ?? null,
        ...(speakers ? { speaker: text.tiers.find((t) => t.id === seg.tier)?.name ?? "" } : {}),
      }));
    const [language, meta] = await Promise.all([projectLanguage(), textMetadata({ textId: text.id })]);
    // The words for the list at the end: each sentence's glossed words, read as the Gloss panel reads them.
    const words: GlossedWord[] = [];
    if (readerWords) for (const seg of segs) words.push(...(await glossGet({ textId: text.id, segmentId: seg.id })).words);
    const glossary = readerWords ? readerGlossary(words) : undefined;
    const html = readerHtml({
      title: text.title || "Untitled",
      language: language.name,
      details: readerDetails(meta.fields.map((f) => [f.key, f.value] as [string, string])),
      sentences: rows,
      layout: readerLayout,
      date: localDay(new Date()),
      ...(glossary === undefined ? {} : { glossary }),
    });
    const r = await saveDocument({ folder, title: `${text.title || "text"} reader`, extension: "html", contents: html });
    const missing = rows.filter((x) => x.translation === null || x.translation.trim() === "").length;
    showToast({
      tone: "info",
      lines: [
        `Saved a reader of ${rows.length} ${rows.length === 1 ? "sentence" : "sentences"} in ${r.path}. Open it in a browser or Word to print it.`,
        ...(missing > 0 ? [`${missing} ${missing === 1 ? "sentence has" : "sentences have"} no translation yet and ${missing === 1 ? "prints" : "print"} alone.`] : []),
        ...(glossary === undefined ? [] : [glossary.length === 0 ? "No word of it is glossed yet, so it has no word list at the end; gloss it in the Gloss panel first." : `It ends with ${glossary.length === 1 ? "1 word" : `${glossary.length} words`} and their meanings.`]),
      ],
    });
  });
}

function select<T extends string>(options: [T, string][], value: T, onchange: (v: T) => void): HTMLSelectElement {
  const el = h("select", {}, ...options.map(([id, label]) => h("option", { value: id, textContent: label, selected: id === value })));
  el.onchange = () => onchange(el.value as T);
  return el;
}

export const textsPanel: PanelDef = {
  title: "Texts",
  create() {
    const el = h("div", { className: "panel panel-texts" });
    const texts = textList();
    const slice = () => {
      const s = getState();
      return s.kind === "open" ? `${s.info.projectId}|${s.text?.id ?? ""}|${JSON.stringify(s.texts)}` : "closed";
    };
    const draw = () => {
      const s = getState();
      if (s.kind === "closed") {
        el.replaceChildren(emptyState("No project open", "Open or create a project from the top bar."));
        return;
      }
      const title = h("input", { placeholder: "New text title" });
      const form = h(
        "form",
        {
          className: "new-text",
          onsubmit: (ev: SubmitEvent) => {
            ev.preventDefault();
            void newText(title.value.trim());
          },
        },
        title,
        h("button", { type: "submit", textContent: "New text" }),
      );
      texts.draw(s.info.projectId, s.texts, s.text?.id ?? null);
      const text = s.text;
      const share = h(
        "section",
        { className: "share" },
        h("h3", { textContent: "Import and export" }),
        languageRow(s.info.projectId),
        h(
          "div",
          { className: "share-row" },
          h("button", {
            type: "button",
            textContent: busy === "import" ? "Importing…" : "Import a file…",
            title: "ELAN .eaf, FLEx .flextext or .lift, Praat .TextGrid, Toolbox .db/.sfm, CoNLL-U .conllu (tags and trees kept), TEI .xml, a .csv/.tsv table of sentences, or plain text .txt (a segment per sentence)",
            disabled: busy !== null,
            onclick: () => void importOne(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "lexicon-table" ? "Importing…" : "Import a lexicon table…",
            title: "A dictionary kept in Excel or Google Sheets (.csv or .tsv): a row per sense, with a word column and a gloss column. Rows already in the lexicon are skipped, so the same table twice adds nothing",
            disabled: busy !== null,
            onclick: () => void importLexTable(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "saymore" ? "Reading sessions…" : "Import sessions (SayMore, lameta, IMDI)…",
            title: "Every session of a SayMore or lameta project, or of a folder of IMDI files from an archive, as a text: its ELAN transcription, its recording and its date, place, genre and speakers",
            disabled: busy !== null,
            onclick: () => void importSaymoreProject(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "details" ? "Importing…" : "Import details…",
            title: "A .csv or .tsv with a row per text: a title (or file name) column, then any details, such as author, date, genre or speaker. Corpus searches can then pick texts by them.",
            disabled: busy !== null,
            onclick: () => void importDetails(),
          }),
          h("button", {
            type: "button",
            className: wikiOpen ? "active" : "",
            textContent: "From Wikipedia…",
            title: "Add articles from a Wikipedia in the language as texts, to start a written corpus",
            disabled: busy !== null,
            onclick: () => {
              wikiOpen = !wikiOpen;
              redrawAll();
            },
          }),
          h("button", {
            type: "button",
            className: corpusOpen ? "active" : "",
            textContent: "From a ready-made corpus…",
            title: "Bring in a corpus someone has already collected: a Leipzig Corpora Collection download, or a web corpus in JSON Lines",
            onclick: () => {
              corpusOpen = !corpusOpen;
              redrawAll();
            },
          }),
        ),
        wikipediaForm(),
        corpusOpen ? (corpus ??= corpusForm()) : null,
        h(
          "div",
          { className: "share-row" },
          h("span", { className: "share-label", textContent: text === null ? "Select a text to export it" : `«${text.title || "untitled"}» as` }),
          text === null ? null : select(TEXT_FORMATS, textFormat, (v) => (textFormat = v)),
          text === null
            ? null
            : h("button", {
                type: "button",
                textContent: busy === "text" ? "Exporting…" : "Export…",
                disabled: busy !== null,
                onclick: () => void exportOne(text.id),
              }),
          text === null || s.texts.length < 2
            ? null
            : h("button", {
                type: "button",
                textContent: busy === "all" ? "Exporting…" : `Every text…`,
                title: `Export all ${s.texts.length} texts in this format, a file each, into one folder: for a deposit or to move a project into another tool`,
                disabled: busy !== null,
                onclick: () => void exportAll(s.texts),
              }),
          text === null
            ? null
            : h("button", {
                type: "button",
                className: alignOpen ? "active" : "",
                textContent: "Pair with a translation…",
                title: "Make another text, which translates this one, into this text's translations, sentence by sentence",
                disabled: busy !== null,
                onclick: () => {
                  alignOpen = !alignOpen;
                  redrawAll();
                },
              }),
        ),
        alignForm(text, s.texts),
        text === null
          ? null
          : h(
              "div",
              { className: "share-row" },
              h("span", { className: "share-label", textContent: "Glossed examples for" }),
              select(EXAMPLE_FORMATS.map((f) => [f.id, f.label] as [ExampleFormat, string]), exampleFormat, (v) => (exampleFormat = v)),
              h("button", {
                type: "button",
                textContent: busy === "examples" ? "Exporting…" : "Export…",
                title: "Every glossed sentence of this text as numbered interlinear examples, in one file for a grammar, a paper or a handout",
                disabled: busy !== null,
                onclick: () => void exportExamples(text),
              }),
            ),
        text === null
          ? null
          : h(
              "div",
              { className: "share-row" },
              h("span", { className: "share-label", textContent: "Reader to print," }),
              select(
                [
                  ["beside", "translation beside"],
                  ["under", "translation under"],
                ],
                readerLayout,
                (v) => (readerLayout = v),
              ),
              h("label", { className: "share-check", title: "End with the words the text uses and what they mean, read from its glosses (roots only, by their dictionary form)" }, h("input", { type: "checkbox", checked: readerWords, onchange: (e: Event) => (readerWords = (e.target as HTMLInputElement).checked) }), " words at the end"),
              h("button", {
                type: "button",
                textContent: busy === "reader" ? "Saving…" : "Save…",
                title: "This text sentence by sentence with its translation, in large type with no glosses: for the people who told it, a literacy class or a community booklet",
                disabled: busy !== null,
                onclick: () => void exportReader(text),
              }),
            ),
        h(
          "div",
          { className: "share-row" },
          h("span", { className: "share-label", textContent: "Lexicon as" }),
          select(LEXICON_FORMATS, lexiconFormat, (v) => (lexiconFormat = v)),
          h("button", {
            type: "button",
            textContent: busy === "lexicon" ? "Exporting…" : "Export…",
            disabled: busy !== null,
            onclick: () => void exportLex(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "dictionary" ? "Making…" : "Dictionary to print…",
            title: "The lexicon as a dictionary in the alphabet's order: senses, glosses, domains and an example from the texts for each sense, with an index of glosses. One HTML file to print to PDF or open in Word",
            disabled: busy !== null,
            onclick: () => void exportDict(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "sketch" ? "Making…" : "Grammar sketch…",
            title: "A grammar to start writing: the sound inventory from the transcriptions, the orthography profile, the lexicon's affixes and clitics, your typology answers and the texts, under a grammar's usual headings with places to write. One HTML file for Word or LibreOffice",
            disabled: busy !== null,
            onclick: () => void exportSketch(),
          }),
          select(
            CARD_ORDERS.map((o) => [o.id, o.label] as [string, string]),
            cardOrder,
            (v) => {
              cardOrder = v;
              try {
                localStorage.setItem("wugs.flashcards.order", v);
              } catch {
                // Kept for this session.
              }
            },
          ),
          h("button", {
            type: "button",
            textContent: busy === "flashcards" ? "Making…" : "Flashcards…",
            title: "Every glossed entry as a flashcard for learners: Anki (each word asked both ways, with its sound when a pronunciation is heard in an open recording) and Quizlet. Importing a newer set into Anki updates the cards and keeps progress",
            disabled: busy !== null,
            onclick: () => void exportCards(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "spelling" ? "Making…" : "Spelling dictionary…",
            title: "A spell checker for the language: the lexicon's words and every word the texts use twice or more, as a Hunspell dictionary for LibreOffice, Firefox and other programs, with a plain word list",
            disabled: busy !== null,
            onclick: () => void exportSpellingFiles(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "unimorph" ? "Making…" : "Inflected forms for UniMorph…",
            title: "Every inflected form as lemma, form and features (UniMorph's format, for computational morphology and the SIGMORPHON tasks): the Lexicon's paradigm grids, and glossed words whose root is linked to an entry, their affixes' Leipzig glosses read as features",
            disabled: busy !== null,
            onclick: () => void exportUnimorphForms(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "parallel" ? "Making…" : "Parallel corpus…",
            title: "Every translated sentence beside its translation, for machine translation and alignment: a table, the two sides line for line (Moses, OPUS) and TMX for translation memories. Texts that are not open are left out unless the box below is ticked",
            disabled: busy !== null,
            onclick: () => void exportParallelCorpus(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "tables" ? "Making…" : "Tables for Python and R…",
            title: "Texts, sentences, words, morphemes and meanings as CSV tables that join, with a Jupyter notebook and an R script that read them: for the question no panel answers. Texts that are not open are left out unless the box below is ticked",
            disabled: busy !== null,
            onclick: () => void exportForCode(),
          }),
        ),
        h(
          "div",
          { className: "share-row" },
          h("button", {
            type: "button",
            textContent: busy === "cldf" ? "Publishing…" : "Publish as CLDF…",
            title: "The lexicon and every glossed sentence as a CLDF Dictionary dataset (CSV files with metadata), what Zenodo, pycldf and CLLD dictionaries read",
            disabled: busy !== null,
            onclick: () => void publishCldf(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "site" ? "Publishing…" : "Publish as a website…",
            title: "Every text sentence by sentence, glossed, with its translation and a button that plays it, and the dictionary: a folder of web pages that open from disk, a USB stick or any web host, for the community",
            disabled: busy !== null,
            onclick: () => void publishSite(),
          }),
          h(
            "label",
            { className: "share-label", title: "A WAV clip of each timed example, cut from its text's recording at the recording's own quality, listed in the dataset's media table" },
            h("input", {
              type: "checkbox",
              checked: cldfAudio,
              onchange: (ev: Event) => {
                cldfAudio = (ev.target as HTMLInputElement).checked;
                try {
                  localStorage.setItem(AUDIO_KEY, cldfAudio ? "on" : "off");
                } catch {
                  /* not remembered */
                }
              },
            }),
            " With sound clips",
          ),
          h("button", {
            type: "button",
            textContent: busy === "cwb" ? "Exporting…" : "Corpus for CQPweb…",
            title: "Every text as one corpus (a CWB vertical file with lemmas, tags and each text's details, plus the commands that encode it) for CQPweb, cqp, NoSketch Engine or Sketch Engine",
            disabled: busy !== null,
            onclick: () => void exportCwb(),
          }),
          h(
            "label",
            { className: "share-label", title: "Sentences from texts marked restricted or community-only. Leave this off unless the speakers agreed to publication." },
            h("input", { type: "checkbox", checked: includeRestricted, onchange: (ev: Event) => (includeRestricted = (ev.target as HTMLInputElement).checked) }),
            " Include texts that are not open",
          ),
        ),
        h(
          "div",
          { className: "share-row" },
          h("button", {
            type: "button",
            textContent: busy === "seal" ? "Sealing…" : "Seal a version for the archive…",
            title: "A self-describing package (BagIt) with every text, the lexicon, recordings and full history, for ELAR, PARADISEC or AILLA",
            disabled: busy !== null,
            onclick: () => void seal(),
          }),
          h("button", {
            type: "button",
            textContent: busy === "sheet" ? "Saving…" : "Catalogue sheet…",
            title: "A spreadsheet with a row per text: title, date, place, speakers, genre, language and codes, recording and length, sharing level and how far it is transcribed, translated and glossed. What an archive's item forms ask for",
            disabled: busy !== null,
            onclick: () => void exportSheet(),
          }),
        ),
      );
      void loadLanguage(s.info.projectId);
      // A redraw keeps focus on the details field in use.
      const active = document.activeElement as HTMLElement | null;
      const focusKey = active !== null && el.contains(active) && active.closest(".meta") !== null ? active.dataset.key : undefined;
      el.replaceChildren(form, texts.element, text === null ? h("span") : detailsSection(text, draw), share);
      if (focusKey !== undefined) el.querySelector<HTMLElement>(`.meta [data-key="${CSS.escape(focusKey)}"]`)?.focus();
    };
    const view = sliced(el, slice, draw);
    live.add(draw);
    // The publishing and export buttons, findable by name in the palette.
    const open = () => getState().kind === "open";
    const unprovide = provide("texts", () =>
      open()
        ? [
            {
              id: "texts:wikipedia",
              title: "Add articles from Wikipedia as texts",
              group: "Import",
              words: ["corpus", "web", "written texts", "wiki", "download"],
              run: () => {
                wikiOpen = true;
                redrawAll();
              },
            },
            {
              id: "texts:corpus",
              title: "Add texts from a ready-made corpus",
              group: "Import",
              words: ["leipzig", "madlad", "hplt", "oscar", "jsonl", "web", "download", "common crawl", "sentences"],
              run: () => {
                corpusOpen = true;
                redrawAll();
              },
            },
            { id: "texts:chat-mor", title: "Read the text's CHAT %mor and %gra as tags and trees", group: "Import", words: ["chat", "clan", "childes", "mor", "gra", "lemma", "pos", "tags", "dependency", "grasp"], run: () => void offerMorOfShown() },
            { id: "texts:tier-glossing", title: "Read glossing from the text's ELAN tiers", group: "Import", words: ["elan", "words", "morphs", "glosses", "tiers", "interlinear", "toolbox"], run: () => void offerGlossingOfShown() },
            { id: "texts:dictionary", title: "Print the dictionary", group: "Publish", words: ["lexicon", "html", "print", "word list"], run: () => void exportDict() },
            { id: "texts:flashcards", title: "Make flashcards for learners", group: "Publish", words: ["anki", "quizlet", "learn", "vocabulary"], run: () => void exportCards() },
            { id: "texts:parallel", title: "Save a parallel corpus (sentences and translations)", group: "Publish", words: ["machine translation", "mt", "tmx", "moses", "opus", "bitext", "aligned"], run: () => void exportParallelCorpus() },
            { id: "texts:tables", title: "Save tables for Python and R", group: "Publish", words: ["pandas", "jupyter", "notebook", "rstudio", "statistics", "csv", "data", "colab", "analysis"], run: () => void exportForCode() },
            { id: "texts:unimorph", title: "Save inflected forms for UniMorph", group: "Publish", words: ["morphology", "paradigm", "sigmorphon", "inflection", "computational"], run: () => void exportUnimorphForms() },
            { id: "texts:spelling", title: "Save a spelling dictionary (spell checker)", group: "Publish", words: ["hunspell", "libreoffice", "firefox", "spellcheck", "orthography"], run: () => void exportSpellingFiles() },
            { id: "texts:website", title: "Publish as a website", group: "Publish", words: ["community", "web", "app", "site", "share"], run: () => void publishSite() },
            { id: "texts:cldf", title: "Publish as CLDF", group: "Publish", words: ["dataset", "cldf", "zenodo", "data paper"], run: () => void publishCldf() },
            { id: "texts:sketch", title: "Start a grammar sketch", group: "Publish", words: ["grammar", "description", "phonology", "morphology"], run: () => void exportSketch() },
            { id: "texts:cwb", title: "Export the corpus for CQPweb", group: "Publish", words: ["cwb", "sketch engine", "corpus", "vertical"], run: () => void exportCwb() },
            { id: "texts:sheet", title: "Save an archive catalogue sheet", group: "Publish", words: ["archive", "elar", "paradisec", "metadata", "deposit"], run: () => void exportSheet() },
            { id: "texts:seal", title: "Seal a version for the archive", group: "Publish", words: ["bagit", "deposit", "archive", "snapshot"], run: () => void seal() },
          ]
        : [],
    );
    return {
      ...view,
      dispose: () => {
        unprovide();
        live.delete(draw);
        view.dispose?.();
      },
    };
  },
};
