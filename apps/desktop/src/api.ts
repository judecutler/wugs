// The only module that talks to Rust. Shapes mirror the structs in
// src-tauri/src/session.rs, which serialize with camelCase field names.
import { saved } from "./notebook/recent";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { SegmentCheck, SegmentState } from "./timeline/undo";
import type { MorphSpec, Suggestion } from "./gloss/suggest";
import type { Machine } from "./assist/logic";
import type { Kit } from "./kits/logic";
import type { Scope } from "./search/logic";
import type { Available } from "./updates/logic";

export type ProjectInfo = {
  projectId: string;
  path: string;
  texts: number;
  conflicts: number;
  /** Set when this folder is a copy of another one. */
  relocation: { from: string; originalStillPresent: boolean } | null;
};

export type TextRow = {
  id: string;
  title: string;
  kind: string | null;
  segments: number;
  /** The recording the text was transcribed from, when it has audio (roadmap 72). */
  recording: string | null;
};

export type TierRow = {
  id: string;
  name: string;
  kind: string | null;
  /** What the track is for: transcription, translation, note, or a kit's own. */
  role: string | null;
  language: string | null;
  /** The person (People panel) who speaks on it, when set. */
  speaker?: string | null;
  /** The tier a symbolic tier depends on (a paired translation track's sentences). */
  parent?: string | null;
  /** Where segments go when no tier is named (Auto-segment with nothing selected). */
  utterance?: boolean;
};

export type SegmentRow = {
  id: string;
  tier: string;
  startMs: number | null;
  endMs: number | null;
  content: string;
  pos: string;
  /** The segment this one belongs to (a translation's sentence), when it has one. */
  parent?: string | null;
  /** Set while the transcription is still the one a phone model wrote. */
  machine: Machine | null;
};

export type TextDetail = {
  id: string;
  title: string;
  tiers: TierRow[];
  segments: SegmentRow[];
  /** The part of its recording it is about; null for all of it. */
  span?: import("./timeline/split-text").Span | null;
};

export type EditResult = {
  content: string;
  findings: string[];
};

type ProjectArgs = { path: string; researcher: string };

export const openProject = (args: ProjectArgs) => invoke<ProjectInfo>("open_project", args);
export const createProject = (args: ProjectArgs) => invoke<ProjectInfo>("create_project", args);
export type ConcordanceResult = { hits: import("./concordance/logic").Hit[]; total: number };
/** Every occurrence of a word, morph, gloss or translation word, with its segment's words (roadmap 71). */
export const frequencies = (args: { kind: import("./concordance/logic").FreqKind; textId: string | null; within?: import("./metadata/logic").Where | null; size?: number }) =>
  invoke<import("./frequencies/logic").Frequencies>("frequencies", args);
export const collocates = (args: { node: string; kind: "word" | "translation" | "lemma"; left: number; right: number; minTogether: number; textId: string | null; within?: import("./metadata/logic").Where | null; tag?: string | null }) =>
  invoke<import("./collocates/logic").Collocates>("collocates", args);
export const collexemes = (args: { query: string; slot: number; lemma: boolean; textId: string | null }) => invoke<import("./collexemes/logic").Collexemes>("collexemes", args);
export const distinctiveCollexemes = (args: { first: string; firstSlot: number; second: string; secondSlot: number; lemma: boolean; textId: string | null }) => invoke<import("./collexemes/logic").Distinctive>("distinctive_collexemes", args);
export const phonPairs = () => invoke<import("./sounds/accuracy").PhonPairs>("phon_pairs");
export const brownMorphemes = () => invoke<import("./progress/brown").BrownTrack[]>("brown_morphemes");
export const lexiconUses = () => invoke<Record<string, number>>("lexicon_uses");
export const similarWords = (args: { word: string; kind: "word" | "translation" | "lemma"; window: number; minFreq: number; textId: string | null; within?: import("./metadata/logic").Where | null }) =>
  invoke<import("./similar/logic").Similar>("similar_words", args);
export const keywords = (args: { kind: import("./keywords/logic").KeywordKind; textId: string | null; within?: import("./metadata/logic").Where | null; againstText?: string | null; against?: import("./metadata/logic").Where | null; minCount: number; size?: number }) => invoke<import("./keywords/logic").Keywords>("keywords", args);
/** One sentence's words, tags and dependency tree (src-tauri/src/sentence.rs); a correction returns it whole. */
export const sentenceGet = (args: { textId: string; segmentId: string }) => invoke<import("./sentence/logic").SentenceView>("sentence_get", args);
export const sentenceCheckStatus = (args: { textId: string }) => invoke<import("./sentence/logic").CheckView>("sentence_check_status", args);
/** Mark machine tags checked without changing them; no segment ids means the whole text. */
export const sentenceMarkChecked = (args: { textId: string; segmentIds: string[] }) => invoke<import("./sentence/logic").CheckView>("sentence_mark_checked", args);
export const sentenceSet = (args: { textId: string; segmentId: string; tokenId: string; column: string; value: string }) => invoke<import("./sentence/logic").SentenceView>("sentence_set", args);
export const concordance = (args: { query: string; kind: import("./concordance/logic").QueryKind; exact?: boolean; textId?: string | null; within?: import("./metadata/logic").Where | null }) => invoke<ConcordanceResult>("concordance", args);
/** Where an item occurs, text by text, and how evenly (src-tauri/src/dispersion.rs): the Concordance's Plot. */
export const dispersion = (args: { query: string; kind: import("./concordance/logic").ConcordanceKind; exact?: boolean; textId?: string | null; within?: import("./metadata/logic").Where | null }) =>
  invoke<import("./concordance/plot").Dispersion>("dispersion", args);
/** The project's own meanings of these gloss abbreviations, in the order asked (null where nobody wrote one). */
/** Ten seconds of a recording's spectrogram as raw bytes (src-tauri/src/spectrogram.rs; layout in src/timeline/spectro.ts). */
export const spectrogramChunk = (args: { source: string; index: number; narrow: boolean }) => invoke<ArrayBuffer>("spectrogram", args);
/** Morphs glossed more than one way across the project (src-tauri/src/consistency.rs). */
export const glossConsistency = () => invoke<import("./checks/logic").Inconsistent[]>("gloss_consistency");
/** Gloss every morph of `key` and `kind` that reads `from` as `to`; returns how many changed. */
export const glossMissing = () => invoke<import("./checks/logic").Missing[]>("gloss_missing");
export const glossSenseDrift = () => invoke<import("./checks/logic").Drift[]>("gloss_sense_drift");
export const unclearPassages = () => invoke<import("./checks/unclear").Unclear>("unclear_passages");
export const consentGaps = () => invoke<import("./checks/logic").ConsentGaps>("consent_gaps");
export const archiveReadiness = () => invoke<import("./checks/logic").Readiness>("archive_readiness");
export const glossSettleDrift = (args: { senseId: string; textGloss: string; useLexicon: boolean }) => invoke<number>("gloss_settle_drift", args);
export const glossAddMissing = (args: { keys: string[] }) => invoke<import("./checks/logic").Added>("gloss_add_missing", args);
export const glossSegmentations = () => invoke<import("./checks/logic").Segmented[]>("gloss_segmentations");
/** Give every analysed word of this token's form its breakdown; returns how many changed. */
export const glossUseBreakdown = (args: { tokenId: string }) => invoke<number>("gloss_use_breakdown", args);
export type Unglossed = { surface: string; key: string; kind: string; count: number; textId: string; textTitle: string; tierId: string; segmentId: string; elsewhere: [string, number][] };
export const glossUnglossedMorphs = () => invoke<Unglossed[]>("gloss_unglossed_morphs");
export const glossFill = (args: { key: string; kind: string; gloss: string }) => invoke<number>("gloss_fill", args);
export const glossForms = () => invoke<import("./checks/leipzig").GlossForm[]>("gloss_forms");
export const glossRegloss = (args: { from: string; to: string }) => invoke<number>("gloss_regloss", args);
export const glossUnify = (args: { key: string; kind: string; from: string; to: string }) => invoke<number>("gloss_unify", args);
export const abbreviationMeanings = (abbreviations: string[]) => invoke<(string | null)[]>("abbreviation_meanings", { abbreviations });
export const setAbbreviationMeaning = (abbreviation: string, meaning: string) => invoke<void>("set_abbreviation_meaning", { abbreviation, meaning });
/** A CQP-style query over tokens and their annotation (src-tauri/src/cqp.rs); a query that does not parse is refused with what and where. */
export const concordanceQuery = (args: { query: string; textId?: string | null }) => invoke<ConcordanceResult>("concordance_query", args);
/** The tutorial project (roadmap 68), built the first time in this computer's app data. */
export const openSample = (args: { researcher: string }) => invoke<ProjectInfo>("open_sample", args);
export const listTexts = () => invoke<TextRow[]>("list_texts");
export const getText = (args: { textId: string }) => invoke<TextDetail>("get_text", args);
export const createText = (args: { title: string }) => invoke<string>("create_text", args);
export const conflictCount = () => invoke<number>("conflict_count");

export type AddedSegment = {
  id: string;
  findings: string[];
  /** The segments as the edit left them (a split: first, then second), for an undo's check. */
  states: SegmentState[];
};

export const addSegment = (args: {
  textId: string;
  tierId: string | null;
  startMs: number | null;
  endMs: number | null;
  content: string;
}) => invoke<AddedSegment>("add_segment", args);
/** A translation paired with `segmentId` on the paired track `tierId` (null: the segment's tier's track, made when missing). */
export const addTranslation = (args: { textId: string; tierId: string | null; segmentId: string; content: string }) => invoke<string>("add_translation", args);

/** With `expect` (a timeline undo or redo), refused when it no longer holds: the segment was edited since. */
/** `base`: what the field said when the person began typing; an edit that arrived meanwhile is kept beside theirs. */
export const editSegmentContent = (args: { textId: string; segmentId: string; content: string; base?: string; expect?: SegmentCheck[] }) =>
  invoke<EditResult>("edit_segment_content", args);

/** Writes only the edges given. Resolves with the commit's findings (warnings; never a block). `expect` as for editSegmentContent. */
export const setSegmentTimes = (args: { textId: string; segmentId: string; startMs?: number; endMs?: number; expect?: SegmentCheck[] }) =>
  invoke<string[]>("set_segment_times", args);

export const deleteSegment = (args: { textId: string; segmentId: string }) =>
  invoke<string[]>("delete_segment", args);

/** `states`: the touched segments after the edit; `before`: as they were (merge only). */
export type SegmentsEdit = { findings: string[]; states: SegmentState[]; before: SegmentState[] };
export type DeletedSegments = { deleted: string[]; kept: string[]; findings: string[] };

/** The timeline's undo and redo, one txn each. Deletes only segments whose
 * check still holds: with `keepChanged`, the edited ones are kept and the
 * rest go; without, any change refuses the whole step. */
export const deleteSegments = (args: { textId: string; expect: SegmentCheck[]; keepChanged: boolean }) => invoke<DeletedSegments>("delete_segments", args);
export const restoreSegments = (args: { textId: string; segmentIds: string[] }) => invoke<SegmentsEdit>("restore_segments", args);

/** Cut at `atMs`; the transcription stays on the first part. Returns the new part. */
export const splitSegment = (args: { textId: string; segmentId: string; atMs: number }) => invoke<AddedSegment>("split_segment", args);
/** Join a segment with the next one on its tier (states: first, then second). `expect` as for editSegmentContent. */
export const mergeSegments = (args: { textId: string; firstId: string; secondId: string; expect?: SegmentCheck[] }) => invoke<SegmentsEdit>("merge_segments", args);
/** Take a merge back, or redo a split, in one txn: restore the second part, move the first's end back, and put its text back when given. */
export const unmergeSegments = (args: {
  textId: string;
  firstId: string;
  secondId: string;
  firstEndMs: number;
  firstContent: string | null;
  expect: SegmentCheck[];
}) => invoke<SegmentsEdit>("unmerge_segments", args);

/** Where speech starts and ends in a recording, `[startMs, endMs]` in time order, per utterance or per word (cached per recording and granularity). */
export const speechSpans = (args: { source: string; granularity: "utterance" | "word" }) => invoke<[number, number][]>("speech_spans", args);

export type AutoSegmented = { ids: string[]; skipped: number; tier: string; findings: string[]; states: SegmentState[] };
/** One machine segment per stretch of speech not already covered on the tier (the utterance tier when null). */
export const autoSegment = (args: { textId: string; source: string; tierId: string | null; granularity: "utterance" | "word" }) => invoke<AutoSegmented>("auto_segment", args);
/** The track's sentences (no times yet) laid over the recording's speech by length (`src-tauri/src/rough_align.rs`). */
export type RoughTimed = { tier: string; tierName: string; sentences: number; spans: number; states: SegmentState[] };
export const roughTime = (args: { textId: string; source: string; tierId: string | null }) => invoke<RoughTimed>("rough_time", args);
export const roughUntime = (args: { textId: string; expect: { id: string; startMs?: number; endMs?: number }[] }) => invoke<null>("rough_untime", args);
/** Rename a track and set the language its text is in (a code such as en, or a Glottocode; empty clears). */
/** The project's own title (empty when not set), carried by sealed packages and archive records. */
export const projectTitle = () => invoke<string>("project_title");
export const setProjectTitle = (args: { title: string }) => invoke<null>("set_project_title", args);
/** Who speaks on a track: a person of the People panel, or null to clear. */
export const setTierSpeaker = (args: { tierId: string; person: string | null }) => invoke<null>("set_tier_speaker", args);
export const setTier = (args: { tierId: string; name: string; language: string }) => invoke<null>("set_tier", args);
export const shiftTrack = (args: { textId: string; tierId: string; deltaMs: number; expect: { id: string; startMs?: number; endMs?: number }[] }) => invoke<RoughTimed>("shift_track", args);

export type TierTemplate = "transcription" | "translation" | "notes" | "custom";

export const addTier = (args: { template: TierTemplate; name: string | null }) =>
  invoke<TierRow>("add_tier", args);

export type { MorphSpec, Suggestion };

export type MorphView = MorphSpec & {
  id: string;
  /** `lemma – gloss` of the linked sense. */
  senseLabel: string | null;
  /** The linked sense's entry's part of speech. */
  category?: string | null;
};

export type WordView = {
  id: string;
  form: string;
  morphs: MorphView[];
  /** Earlier analyses of this form, best first; empty once the word has an analysis. */
  suggestions: Suggestion[];
  /** Other unanalysed tokens spelled like this one, across the project. */
  othersUnanalysed: number;
  /** Validator findings on this word or its morphs. Warnings only. */
  findings: string[];
  /** Its part-of-speech tag from the sentence's tagging (UPOS, else XPOS), when it has one. */
  tag?: string | null;
};

/** Edits from another device on a word or morph the current analysis leaves out. */
export type HiddenEdit = { parent: string; member: string; label: string; fields: string[] };

/** The other side of a conflict on a word's morphs or the segment's words, offered as "use that instead". */
export type Alternative = { parent: string; members: string[]; surfaces: string[]; glosses: string[] };

/** `readsAs`: the words as the transcription spells them (a CoNLL-U multi-word token as one), to tell whether it changed. */
export type GlossView = { segmentId: string; words: WordView[]; readsAs: string[]; hidden: HiddenEdit[]; alternatives: Alternative[]; segmentNotes: NoteView[]; topics: string[] };
/** A note on a sentence (an Annotation of kind `note`). */
export type NoteView = { id: string; body: string };
/** Every edit answers with the segment's fresh view, and notes worth a toast. */
export type GlossEdit = { view: GlossView; notes: string[] };
export type ApplyAllResult = { applied: number; texts: number; skippedAnalysed: number; view: GlossView };
export type LexiconMatch = { lexeme: string; sense: string; lemma: string; gloss: string };

type SegmentArgs = { textId: string; segmentId: string };

/** The project's sentences most like this one, best first, with their translations. */
/** What was done in the project day by day (the op log), newest first. */
/** A search's categories and its lines sorted into them (CQPweb's categorise). */
export const hitCategories = (args: { kind: string; query: string }) => invoke<import("./concordance/categories").Sorted>("hit_categories", args);
export const setHitCategories = (args: { kind: string; query: string; categories: string[] }) => invoke<import("./concordance/categories").Sorted>("set_hit_categories", args);
export const setHitCategory = (args: { kind: string; query: string; segmentId: string; at: number; category: string }) => invoke<import("./concordance/categories").Sorted>("set_hit_category", args);
export const workLog = (args: { offsetMinutes: number; days: number }) => invoke<import("./progress/worklog").Day[]>("work_log", args);
export const likeSentences = (args: { segmentId: string }) => invoke<import("./gloss/like").Like[]>("like_sentences", args);
export const glossGet = (args: SegmentArgs) => invoke<GlossView>("gloss_get", args);
export const glossTokenize = (args: SegmentArgs & { forms: string[] }) => invoke<GlossEdit>("gloss_tokenize", args);
/** Unchanged words keep their analysis; the notes say how many analysed words did not. */
export const glossRetokenize = (args: SegmentArgs & { forms: string[] }) => invoke<GlossEdit>("gloss_retokenize", args);
export const glossApply = (args: SegmentArgs & { tokenId: string; morphs: MorphSpec[] }) => invoke<GlossEdit>("gloss_apply", args);
export const glossApplyAll = (args: SegmentArgs & { form: string; morphs: MorphSpec[] }) => invoke<ApplyAllResult>("gloss_apply_all", args);
/** A word form with uses not yet analysed, and the analysis it would most likely get. */
export type WordTypeRow = { form: string; unanalysed: number; uses: number; suggestion: Suggestion | null; /** Translation words that stand with it, best first. */ meanings: import("./wordtypes/logic").Meaning[]; /** The guess is the word's own lexicon entry (one root, one entry, one sense). */ headword: boolean };
export type WordTypes = { rows: WordTypeRow[]; unbrokenWords: number; unbrokenSentences: number; types: number };
export const glossWordTypes = (args: { textId: string | null }) => invoke<WordTypes>("gloss_word_types", args);
/** For each form, the translation words that stand with it most often, best first. */
/** How alike the texts are in their most frequent words (Cosine Delta). */
export const textsAlike = (kind: "word" | "translation") => invoke<import("./keywords/alike").Alike>("texts_alike", { kind });
export const likelyMeanings = (forms: string[]) => invoke<import("./wordtypes/logic").Meaning[][]>("likely_meanings", { forms });
export const glossBreakAll = (args: { textId: string | null }) => invoke<number>("gloss_break_all", args);
export const glossApplyType = (args: { form: string; morphs: MorphSpec[] }) => invoke<{ applied: number; texts: number; linked: number }>("gloss_apply_type", args);
/** `lang` null sets the primary gloss, a tag sets `gloss:<tag>`. */
export const glossSet = (args: SegmentArgs & { morphId: string; gloss: string; lang: string | null; base?: string }) => invoke<GlossEdit>("gloss_set", args);
/** Add a note to the sentence; retype one (empty deletes it). */
export const glossAddTopic = (args: SegmentArgs & { name: string }) => invoke<GlossEdit>("gloss_add_topic", args);
export const glossRemoveTopic = (args: SegmentArgs & { name: string }) => invoke<GlossEdit>("gloss_remove_topic", args);
export const topicsOverview = () => invoke<import("./topics/logic").Topics>("topics_overview");
export const fileUnderTopic = (lines: { textId: string; segmentId: string }[], name: string) => invoke<{ filed: number; already: number }>("file_under_topic", { lines, name });
export const renameTopic = (from: string, to: string) => invoke<import("./topics/logic").Topics>("rename_topic", { from, to });
export const glossAddNote = (args: SegmentArgs & { body: string }) => invoke<GlossEdit>("gloss_add_note", args);
export const glossSetNote = (args: SegmentArgs & { noteId: string; body: string; base?: string }) => invoke<GlossEdit>("gloss_set_note", args);
export const glossPickSense = (args: SegmentArgs & { morphId: string; senseId: string; gloss: string }) => invoke<GlossEdit>("gloss_pick_sense", args);
export const glossAddLexeme = (args: SegmentArgs & { morphId: string; lemma: string; gloss: string }) => invoke<GlossEdit>("gloss_add_lexeme", args);
/** Put a hidden word or morph back into its parent's list. */
export const glossRestore = (args: SegmentArgs & { parentId: string; memberId: string }) => invoke<GlossEdit>("gloss_restore", args);
/** Take the other side of a conflict: the parent's list becomes `members`. */
export const glossChooseList = (args: SegmentArgs & { parentId: string; members: string[] }) => invoke<GlossEdit>("gloss_choose_list", args);
export const glossLexicon = (args: { surface: string }) => invoke<LexiconMatch[]>("gloss_lexicon", args);

export type SourceRow = {
  id: string;
  label: string;
  kind: string | null;
  access: string | null;
  hasMedia: boolean;
  /** Date, place, recorded by… as [key, value], sorted by key. */
  details: [string, string][];
};
/** A recording's peak, loudness, noise floor and clips; null when its audio is not here. */
export const recordingLevels = (args: { sourceId: string }) => invoke<import("./media/levels").Levels | null>("recording_levels", args);
export const sourceSetDetail = (args: { source: string; key: string; value: string; base?: string }) => invoke<SourceRow[]>("source_set_detail", args);

export type SearchRow = {
  target: string;
  kind: string;
  field: string;
  snippet: string;
  textId: string | null;
  textTitle: string | null;
  tierId: string | null;
  tierName: string | null;
  startMs: number | null;
  endMs: number | null;
};

export const listSources = () => invoke<SourceRow[]>("list_sources");
export const search = (args: { query: string; scope: Scope }) => invoke<SearchRow[]>("search", args);

export type PeaksInfo = {
  frames: number;
  sampleRate: number;
  channels: number;
  durationMs: number;
  /** Absolute path of the media file; serve it with convertFileSrc. */
  mediaPath: string;
};

export type PeaksSlice = {
  bucketFrames: number;
  firstFrame: number;
  mins: number[];
  maxs: number[];
};

/** WAV only for now; anything else rejects with an error naming WAV. */
export const importMedia = (args: { path: string }) => invoke<SourceRow>("import_media", args);
export const peaksInfo = (args: { sourceId: string }) => invoke<PeaksInfo>("peaks_info", args);
/** Remember which recording a text was transcribed from (null forgets it). */
export const linkRecording = (args: { textId: string; sourceId: string | null }) => invoke<void>("link_recording", args);
/** A media bin card's waveform: 120 points of 16-bit peaks, or the audio is not here. */
export type MediaOverview = { state: "ready"; durationMs: number; mins: number[]; maxs: number[] } | { state: "missing" };
export const mediaOverview = (args: { sourceId: string }) => invoke<MediaOverview>("media_overview", args);
export const peaksQuery = (args: {
  sourceId: string;
  channel: number;
  startFrame: number;
  endFrame: number;
  pixels: number;
}) => invoke<PeaksSlice>("peaks_query", args);

// Layouts: dockview's toJSON() as a string, one file per kit in app data.
export const saveLayout = (args: { kit: string; layout: string }) => invoke<void>("save_layout", args);
export const loadLayout = (args: { kit: string }) => invoke<string | null>("load_layout", args);

// Kits: src-tauri/src/kits.rs. The built-in kits are read-only; user kits are
// files in app data. Problems in a kit come back as one error, a line each.
export type KitEntry = { kit: Kit; bundled: boolean };
export type KitsView = { active: string; kits: KitEntry[]; broken: { file: string; problems: string[] }[]; starters: StarterKit[] };
/** A kit wugs offers to install (kits::STARTERS), not installed yet. */
export type StarterKit = { id: string; name: string; subtitle: string; summary: string };
export const kitsList = () => invoke<KitsView>("kits_list");
export const kitCode = (args: { id: string }) => invoke<string>("kit_code", args);
export const kitSave = (args: { id: string; kit: Kit }) => invoke<KitEntry>("kit_save", args);
export const kitSaveCode = (args: { id: string; code: string }) => invoke<KitEntry>("kit_save_code", args);
export const kitDuplicate = (args: { source: string; name: string }) => invoke<KitEntry>("kit_duplicate", args);
export const kitDelete = (args: { id: string }) => invoke<KitsView>("kit_delete", args);
/** Who shares a kit, under what terms and where (publish::SharingDto). */
export type KitSharing = { license: string; source: string; authors: string[]; summary: string };
export const kitSetSharing = (args: { id: string; sharing: KitSharing }) => invoke<KitEntry>("kit_set_sharing", args);
type PkView = import("./packages/logic").PackagesView;
export const packagesView = () => invoke<PkView>("packages_view");
export const packagesRefresh = () => invoke<PkView>("packages_refresh");
export const packagesAddIndex = (args: { address: string }) => invoke<PkView>("packages_add_index", args);
export const packagesRemoveIndex = (args: { url: string }) => invoke<PkView>("packages_remove_index", args);
export const packageInstall = (args: { index: string; kind: string; id: string; version: string }) => invoke<import("./packages/logic").InstalledPackage>("package_install", args);
/** A folder ready to publish: the repository's files, the index entry and the steps. */
export const kitPrepare = (args: { id: string; folder: string }) => invoke<{ folder: string; files: number; bytes: number }>("kit_prepare", args);
export const kitAddStarter = (args: { id: string }) => invoke<KitEntry>("kit_add_starter", args);
export const kitInstall = (args: { path: string }) => invoke<KitEntry>("kit_install", args);
/** What installing a kit file would add, before anything is written (src-tauri/src/kits.rs). */
export type KitFileView = {
  kit: Kit;
  license: string;
  authors: string[];
  summary: string;
  requires: { kind: string; id: string; version: string; why: string; capability: string | null; inFile: boolean; bytes: number }[];
  examples: boolean;
  listed: boolean;
  alreadyInstalled: boolean;
};
export const kitInspect = (args: { path: string }) => invoke<KitFileView>("kit_inspect", args);
/** Save a kit as a self-contained .wugskit in `folder`; returns the file's path. */
export const kitShare = (args: { id: string; folder: string }) => invoke<string>("kit_share", args);
export const kitSetActive = (args: { id: string }) => invoke<void>("kit_set_active", args);

export type IdentityInfo = {
  publicKey: string;
  fingerprint: string;
  store: "keychain" | "file";
  fallbackReason: string | null;
};

export type Standing = "member" | "guest" | "revoked" | "unknown";

export type DeviceRow = {
  key: string;
  fingerprint: string;
  label: string;
  standing: Standing;
  guest: boolean;
  contested: boolean;
  thisDevice: boolean;
};

export type DevicesView = {
  paired: boolean;
  devices: DeviceRow[];
  copyWarning: string | null;
};

export type PairOffer = { digits: string; port: number; expiresIn: number };
export type JoinResult = { project: ProjectInfo; standing: Standing };
export type ListenInfo = { port: number; discoveryError: string | null };

export type SyncResult = {
  peerLabel: string | null;
  peerGuest: boolean;
  pulledOps: number;
  answered: number;
  txnsHeld: number;
  conflicts: number;
  warnings: string[];
};

export type ServedSession = {
  peerLabel: string | null;
  outcome: string;
  pulledOps: number;
  warnings: string[];
};

export type PairFinished = { kind: "enrolled"; device: DeviceRow } | { kind: "failed"; error: string };

export const deviceIdentity = () => invoke<IdentityInfo>("device_identity");
export const devicesList = () => invoke<DevicesView>("devices_list");
export const deviceMarkLost = (args: { key: string }) => invoke<DevicesView>("device_mark_lost", args);
export const mintDeviceIdentity = () => invoke<DevicesView>("mint_device_identity");
export const relocationAcceptMove = () => invoke<void>("relocation_accept_move");
export const pairStart = (args: { label: string; guest: boolean }) => invoke<PairOffer>("pair_start", args);
export const pairJoin = (args: { path: string; researcher: string; addr: string; code: string; label: string }) =>
  invoke<JoinResult>("pair_join", args);
export const syncNow = (args: { addr: string }) => invoke<SyncResult>("sync_now", args);
export const syncListen = (args: { label: string }) => invoke<ListenInfo>("sync_listen", args);
export const discoverPeers = () => invoke<string[]>("discover_peers");

export const onPairFinished = (f: (e: PairFinished) => void): Promise<UnlistenFn> =>
  listen<PairFinished>("pair-finished", (ev) => f(ev.payload));
export const onSyncServed = (f: (e: ServedSession) => void): Promise<UnlistenFn> =>
  listen<ServedSession>("sync-served", (ev) => f(ev.payload));

/** Commands reject with the Rust error string; anything else is a bug. */
export function errorText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}

export const captureBegin = (args: { sampleRate: number; channels: number }) => invoke<string>("capture_begin", args);
/** The PCM16 bytes travel as the raw request body; the id rides in a header. */
export const captureChunk = (captureId: string, pcm16: Uint8Array) =>
  invoke<void>("capture_chunk", pcm16, { headers: { "x-capture-id": captureId } });
export const captureFinish = (args: { captureId: string; label: string }) => invoke<SourceRow>("capture_finish", args);
/** Deletes the take. Only ever called after the user confirmed Discard. */
export const captureDiscard = (args: { captureId: string }) => invoke<void>("capture_discard", args);
/** "Keep for later": the file stays in `recordings-pending/` and comes back as a Recovered recording. */
export const captureKeep = (args: { captureId: string }) => invoke<void>("capture_keep", args);
/** A fresh page owns no captures: closes any the old page left, keeping the files. */
export const captureReset = () => invoke<number>("capture_reset");

/** A recording a crash, close or failed import left in `recordings-pending/`. */
export type Recovered = { id: string; bytes: number; durationMs: number; modifiedMs: number };
export const captureRecoveredList = () => invoke<Recovered[]>("capture_recovered_list");
export const captureRecoveredImport = (args: { id: string; label: string }) => invoke<SourceRow>("capture_recovered_import", args);
export const captureRecoveredDiscard = (args: { id: string }) => invoke<void>("capture_recovered_discard", args);

// ---------------------------------------------------------------- lexicon (roadmap 22)

export type EntryRow = { id: string; lemma: string; homograph: number | null; posOfSpeech: string; glosses: string[]; used: boolean; borrowedFrom: string; heard: boolean; examples: boolean; domains: boolean; inDomains: [string, string][] };
export type DomainRef = { id: string; code: string; label: string };
export type SenseView = {
  id: string;
  gloss: string;
  glossesByLang: Record<string, string>;
  definition: string;
  usage: string;
  /** The linguist's own notes on this meaning. */
  notes: string;
  domains: DomainRef[];
  occurrences: number;
  examples: ExampleView[];
  /** A picture of what it means; `path` is the file here, absent when it is not on this computer. */
  picture: { blob: string; name: string; path: string | null } | null;
};
/** An example sentence of a sense; `from` is the sentence it was taken from, while it is there. */
export type ExampleView = {
  id: string;
  sentence: string;
  translation: string;
  reference: string;
  from: { textId: string; textTitle: string; tierId: string; segmentId: string; startMs: number | null; endMs: number | null } | null;
};
export type EntryView = {
  id: string;
  lemma: string;
  citation: string;
  posOfSpeech: string;
  homograph: number | null;
  /** The linguist's own notes on the whole entry. */
  notes: string;
  /** Where the word comes from, and a loanword's source language ("" for none). */
  etymology: string;
  borrowedFrom: string;
  senses: SenseView[];
  /** Other entries with exactly this lemma: [id, homograph]. */
  sameLemma: [string, number | null][];
  /** Other spellings of the entry (allomorphs): [form id, surface]. */
  allomorphs: [string, string][];
  /** How the entry is said, each with where to hear it. */
  pronunciations: PronunciationView[];
  /** Synonyms, antonyms and the like, read from this entry's side. */
  relations: RelationView[];
};
export type RelationView = {
  id: string;
  /** Its type from this entry's side: synonym, antonym, compare, part, whole, or as a file wrote it. */
  relation: string;
  hereSense: number | null;
  otherId: string;
  otherLemma: string;
  otherHomograph: number | null;
  otherSense: number | null;
};
export type PronunciationView = {
  id: string;
  form: string;
  audio: { sourceId: string; label: string; startMs: number; endMs: number } | null;
};
export type EntryEdit = { entry: EntryView | null; notes: string[] };
export type DomainItem = { id: string; code: string; label: string; description: string; depth: number; words?: number };
export type DomainsLoaded = { created: number; already: number; notes: string[] };
export type LexemeField = "lemma" | "citation" | "pos-of-speech" | "notes" | "etymology" | "borrowed-from";

export const lexiconList = (args: { query: string }) => invoke<EntryRow[]>("lexicon_list", args);
export const lexiconEntry = (args: { id: string }) => invoke<EntryView>("lexicon_entry", args);
export const lexiconAdd = (args: { lemma: string; gloss: string }) => invoke<EntryEdit>("lexicon_add", args);
export const lexiconSetField = (args: { id: string; field: LexemeField; value: string; base?: string }) => invoke<EntryEdit>("lexicon_set_field", args);
export const lexiconSetHomograph = (args: { id: string; number: number | null }) => invoke<EntryEdit>("lexicon_set_homograph", args);
export const lexiconNumberHomographs = (args: { id: string }) => invoke<EntryEdit>("lexicon_number_homographs", args);
export const lexiconDelete = (args: { id: string }) => invoke<EntryEdit>("lexicon_delete", args);
export const lexiconMerge = (args: { keep: string; other: string }) => invoke<EntryEdit>("lexicon_merge", args);
export const lexiconAddSense = (args: { id: string; gloss: string }) => invoke<EntryEdit>("lexicon_add_sense", args);
export const lexiconSetSenseGloss = (args: { senseId: string; gloss: string; lang: string | null; base?: string }) =>
  invoke<EntryEdit>("lexicon_set_sense_gloss", args);
export const lexiconSetSenseText = (args: { senseId: string; field: "definition" | "usage" | "notes"; text: string; base?: string }) =>
  invoke<EntryEdit>("lexicon_set_sense_text", args);
// Facsimiles (src-tauri/src/facsimile.rs): a text's page images and where each segment stands on them.
export const facsimileView = (args: { text: string }) => invoke<import("./facsimile/logic").FacsimileView>("facsimile_view", args);
export const facsimileAddPage = (args: { text: string; path: string }) => invoke<import("./facsimile/logic").FacsimileView>("facsimile_add_page", args);
export const facsimilePageImage = (args: { text: string; source: string; path: string }) => invoke<import("./facsimile/logic").FacsimileView>("facsimile_page_image", args);
export const facsimileRemovePage = (args: { text: string; source: string }) => invoke<import("./facsimile/logic").FacsimileView>("facsimile_remove_page", args);
export const facsimileMovePage = (args: { text: string; source: string; by: number }) => invoke<import("./facsimile/logic").FacsimileView>("facsimile_move_page", args);
export const facsimileAddLine = (args: { text: string; area: import("./facsimile/logic").Area }) => invoke<{ segment: string; tier: string; view: import("./facsimile/logic").FacsimileView }>("facsimile_add_line", args);
export const facsimileSetArea = (args: { text: string; segment: string; area: import("./facsimile/logic").Area | null }) => invoke<import("./facsimile/logic").FacsimileView>("facsimile_set_area", args);
export const lexiconSetPicture = (args: { sense: string; path: string }) => invoke<EntryEdit>("lexicon_set_picture", args);
export const lexiconClearPicture = (args: { sense: string }) => invoke<EntryEdit>("lexicon_clear_picture", args);
export const lexiconAddAllomorph = (args: { id: string; form: string }) => invoke<EntryEdit>("lexicon_add_allomorph", args);
export const lexiconDeleteAllomorph = (args: { id: string; formId: string }) => invoke<EntryEdit>("lexicon_delete_allomorph", args);
export const lexiconAddPronunciation = (args: { id: string; form: string; segmentId: string | null }) => invoke<EntryEdit>("lexicon_add_pronunciation", args);
export const lexiconSetPronunciation = (args: { id: string; pronunciationId: string; form: string; base?: string }) => invoke<EntryEdit>("lexicon_set_pronunciation", args);
export const lexiconPronunciationAudio = (args: { id: string; pronunciationId: string; segmentId: string | null }) =>
  invoke<EntryEdit>("lexicon_pronunciation_audio", args);
export const lexiconAddRelation = (args: { id: string; relation: string; target: string }) => invoke<EntryEdit>("lexicon_add_relation", args);
export const lexiconDeleteRelation = (args: { id: string; relationId: string }) => invoke<EntryEdit>("lexicon_delete_relation", args);
export const lexiconDeletePronunciation = (args: { id: string; pronunciationId: string }) => invoke<EntryEdit>("lexicon_delete_pronunciation", args);
export const lexiconAddExample = (args: { senseId: string; sentence: string; translation: string }) => invoke<EntryEdit>("lexicon_add_example", args);
export const lexiconExampleFrom = (args: { senseId: string; segmentId: string }) => invoke<EntryEdit>("lexicon_example_from", args);
export const lexiconExampleGaps = () => invoke<{ without: number; fillable: number }>("lexicon_example_gaps");
export const lexiconExamplesFromTexts = () => invoke<number>("lexicon_examples_from_texts");
export const lexiconSetExample = (args: { exampleId: string; field: "sentence" | "translation"; text: string; base?: string }) => invoke<EntryEdit>("lexicon_set_example", args);
export const lexiconDeleteExample = (args: { exampleId: string }) => invoke<EntryEdit>("lexicon_delete_example", args);
export const lexiconDeleteSense = (args: { senseId: string }) => invoke<EntryEdit>("lexicon_delete_sense", args);
export const lexiconAssignDomain = (args: { senseId: string; domainId: string }) => invoke<EntryEdit>("lexicon_assign_domain", args);
export const lexiconUnassignDomain = (args: { senseId: string; domainId: string }) => invoke<EntryEdit>("lexicon_unassign_domain", args);

// Paradigms (roadmap 50): `axes` are a template's features and values (src/lexicon/paradigms.ts).
export type ParadigmAxis = { feature: string; values: string[] };
export type ParadigmTemplate = import("./lexicon/paradigms").Template;
export type ParadigmForm = { id: string; form: string; features: Record<string, string> };
export type ParadigmCell = { features: Record<string, string>; forms: ParadigmForm[] };
export type ParadigmView = { lexeme: string; cells: ParadigmCell[]; others: ParadigmForm[] };
export type ParadigmEdit = { paradigm: ParadigmView; notes: string[] };
export const lexiconParadigm = (args: { id: string; axes: ParadigmAxis[] }) => invoke<ParadigmView>("lexicon_paradigm", args);
export const lexiconFillCell = (args: { id: string; formId: string | null; features: Record<string, string>; surface: string; axes: ParadigmAxis[]; base?: string }) =>
  invoke<ParadigmEdit>("lexicon_fill_cell", args);
export const lexiconDeleteForm = (args: { id: string; formId: string; axes: ParadigmAxis[] }) => invoke<ParadigmEdit>("lexicon_delete_form", args);
/** The project's own paradigm templates (settings `paradigm-template:<id>`), by name. */
export const paradigmTemplates = () => invoke<ParadigmTemplate[]>("paradigm_templates");
export const saveParadigmTemplate = (args: { template: ParadigmTemplate }) => invoke<ParadigmTemplate[]>("save_paradigm_template", args);
export const deleteParadigmTemplate = (args: { id: string }) => invoke<ParadigmTemplate[]>("delete_paradigm_template", args);
export const domainsList = () => invoke<DomainItem[]>("domains_list");
export const domainsLoadSil = () => invoke<DomainsLoaded>("domains_load_sil");

// ---------------------------------------------------------------- elicitation (roadmap 23)

export type BundledList = { source: string; name: string; citation: string; count: number; listId: string | null };
export type ListSummary = { id: string; name: string; citation: string; total: number; answered: number; skipped: number };
/** Where an answer is heard: its entry's first pronunciation in a live recording. */
export type Sound = { sourceId: string; startMs: number; endMs: number };
export type Answer = { senseId: string; lexemeId: string; lemma: string; homograph: number | null; gloss: string; sound: Sound | null };
export type ConceptView = {
  id: string;
  number: number;
  gloss: string;
  concepticonGloss: string;
  skipped: boolean;
  skipNote: string;
  answers: Answer[];
};
export type ListView = { summary: ListSummary; concepts: ConceptView[] };
export type ConceptEdit = { concept: ConceptView; notes: string[] };
export type DomainQuestions = {
  id: string;
  code: string;
  label: string;
  description: string;
  questions: { q: string; words: string }[];
  words: Answer[];
};
export type DomainEdit = { domain: DomainQuestions; notes: string[] };

export const conceptListsBundled = () => invoke<BundledList[]>("concept_lists_bundled");
export const conceptListLoad = (args: { source: string }) => invoke<ListSummary>("concept_list_load", args);
/** Load a word list of one's own from a CSV or tab-separated table (src-tauri/src/elicit.rs). */
export const conceptListImport = (args: { path: string }) => invoke<{ summary: ListSummary; created: number; already: number; withConcepticon: number }>("concept_list_import", args);
export const conceptLists = () => invoke<ListSummary[]>("concept_lists");
export const conceptListView = (args: { listId: string }) => invoke<ListView>("concept_list_view", args);
/** Another language's word list read from a table, for the Compare word lists panel (src-tauri/src/compare.rs); nothing is written. */
export const compareRead = (args: { path: string }) => invoke<import("./compare/logic").OtherList>("compare_read", args);
export const elicitAnswer = (args: { conceptId: string; form: string; gloss: string; segmentId: string | null }) => invoke<ConceptEdit>("elicit_answer", args);
export const elicitLink = (args: { conceptId: string; senseId: string; segmentId: string | null }) => invoke<ConceptEdit>("elicit_link", args);
export const elicitUnlink = (args: { conceptId: string; senseId: string }) => invoke<ConceptEdit>("elicit_unlink", args);
export type GlossMatch = { conceptId: string; number: number; conceptGloss: string; answer: Answer };
export const elicitGlossMatches = (args: { listId: string }) => invoke<GlossMatch[]>("elicit_gloss_matches", args);
export const elicitLinkMatches = (args: { listId: string; pairs: [string, string][] }) => invoke<ListView>("elicit_link_matches", args);
export const elicitSkip = (args: { conceptId: string; skipped: boolean; note: string }) => invoke<ConceptEdit>("elicit_skip", args);
export const domainQuestions = (args: { domainId: string }) => invoke<DomainQuestions>("domain_questions", args);
export const domainCollect = (args: { domainId: string; form: string; gloss: string }) => invoke<DomainEdit>("domain_collect", args);

// ---------------------------------------------------------------- conflicts (roadmap 24)

export type VersionView = { raw: string; label: string; atMs: number; mine: boolean; winner: boolean };
export type ConflictView = {
  target: string;
  field: string;
  title: string;
  place: string;
  textId: string | null;
  segmentId: string | null;
  editable: boolean;
  /** The field's open versions as listed; sent back with a choice. */
  heads: string[];
  versions: VersionView[];
};
export type ConflictsResolved = { conflicts: ConflictView[]; notes: string[] };

export const conflictsList = () => invoke<ConflictView[]>("conflicts_list");
export const conflictResolve = (args: { target: string; field: string; raw: string; heads: string[] }) => invoke<ConflictsResolved>("conflict_resolve", args);

// Speech assist: src-tauri/src/assist.rs. Models are downloaded on request
// into app data; suggestions are written as machine transcriptions.
export type InstalledFile = { name: string; bytes: number; sha256: string; published: boolean };
export type AssistModel = {
  id: string;
  name: string;
  about: string;
  license: string;
  attribution: string;
  homepage: string;
  capability: string;
  /** Whether this build has the model's runtime adapter. */
  runsHere: boolean;
  approxMb: number | null;
  installed: { files: InstalledFile[] } | null;
  download: { done: number; total: number; error: string | null } | null;
};
export type Suggested = { content: string; model: string; confidence: number; notes: string[] };
export type DownloadEvent = { id: string; done: number; total: number; finished: { Ok: null } | { Err: string } | null };
export const assistModels = () => invoke<AssistModel[]>("assist_models");
export const assistDownload = (args: { id: string }) => invoke<void>("assist_download", args);
export const assistCancel = (args: { id: string }) => invoke<void>("assist_cancel", args);
export const assistDelete = (args: { id: string }) => invoke<void>("assist_delete", args);
/** `expect` is the provider id the caller showed; the backend writes nothing if what powers phone transcription changed since. */
export const assistSuggest = (args: { text: string; segment: string; source: string; expect: string }) => invoke<Suggested>("assist_suggest", args);
// Import and export in other tools' formats: src-tauri/src/interchange.rs.
export type TextFormat = "elan" | "flextext" | "textgrid" | "conllu" | "tei" | "vertical" | "antconc" | "toolboxtext" | "plaintext" | "table" | "srt" | "vtt" | "audacity" | "chat" | "exmaralda" | "pangloss";
export type LexiconFormat = "lift" | "toolbox" | "teilex0";
/** `text`: the text to show afterwards; `lexicon`: the lexicon changed; `lines`: what happened, in words. */
export type Imported = { format: string; text: string | null; lexicon: boolean; lines: string[] };
export type Exported = { path: string; notes: string[] };
export type Sealed = { path: string; files: number; bytes: number; texts: number; lexemes: number; restricted: boolean };
export const importFile = (args: { path: string }) => invoke<Imported>("import_file", args);
// Files dropped onto the window (src-tauri/src/drops.rs): copied in pieces, then imported like a picked file.
export type Dropped = { kind: "recording"; source: SourceRow } | { kind: "file"; imported: Imported };
/** `project`: the folder of the project open when the files were dropped; refused if another one is open now. */
export const dropBegin = (args: { project: string; name: string; size: number }) => invoke<string>("drop_begin", args);
/** The piece travels as the raw request body; the id rides in a header. */
export const dropChunk = (dropId: string, bytes: Uint8Array) => invoke<void>("drop_chunk", bytes, { headers: { "x-drop-id": dropId } });
export const dropFinish = (args: { dropId: string }) => invoke<Dropped>("drop_finish", args);
export const dropCancel = (args: { dropId: string }) => invoke<void>("drop_cancel", args);
export const exportText = (args: { textId: string; format: TextFormat; folder: string }) => invoke<Exported>("export_text", args);
export const exportLexicon = (args: { format: LexiconFormat; folder: string }) => invoke<Exported>("export_lexicon", args);
/** A spreadsheet of the lexicon in (a row per sense) and out (`src-tauri/src/lexicon_table.rs`). */
export const importLexiconTable = (args: { path: string }) => invoke<import("./lexicon/logic").TableImport>("import_lexicon_table", args);
/** Pair a text with another that translates it (`src-tauri/src/align.rs`). */
export const alignPreview = (args: { source: string; translation: string }) => invoke<import("./align/logic").Alignment>("align_preview", args);
export const alignWrite = (args: { source: string; translation: string }) => invoke<import("./align/logic").Alignment>("align_write", args);
/** Words as entries with an empty sense each (`lexicon::lexicon_add_words`). */
export const lexiconAddWords = (args: { words: string[] }) => invoke<number>("lexicon_add_words", args);
/** Words on the rise and falling over the years a detail gives (`src-tauri/src/trends.rs`). */
export const frequencyTrends = (args: { kind: "word" | "translation"; key: string | null; minCount: number; textId: string | null; within: import("./metadata/logic").Where | null }) => invoke<import("./frequencies/trends").Trends>("frequency_trends", args);
/** Every session of a SayMore or lameta project, or of a folder of IMDI files, as a text (`src-tauri/src/saymore.rs`, `imdi.rs`). */
export const importSessions = (args: { folder: string }) => invoke<import("./drop/logic").SayMoreImport>("import_sessions", args);
export const exportLexiconTable = (args: { folder: string }) => invoke<string>("export_lexicon_table", args);
export const projectAffixes = () => invoke<import("./affixes/logic").Affixes>("project_affixes");
export const projectProgress = () => invoke<import("./progress/logic").Progress>("project_progress");
/** `date`: today on this computer's calendar (YYYY-MM-DD), which names the package folder. */
export const sealProject = (args: { folder: string; date: string }) => invoke<Sealed>("seal_project", args);
/** A text's document metadata and every key the project uses (src-tauri/src/metadata.rs). */
export const textMetadata = (args: { textId: string }) => invoke<import("./metadata/logic").MetaView>("text_metadata", args);
/** Set one key of a text's metadata; an empty value clears it. */
export const setTextMetadata = (args: { textId: string; key: string; value: string; base?: string }) => invoke<import("./metadata/logic").MetaView>("set_text_metadata", args);
/** Tagging and parsing (src-tauri/src/morphosyntax.rs): UDPipe's program and model spaCy's Python and pipeline and Stanza's Python and language on this computer, and whether the project allows the web service. */
export type SpacySetup = { python: string | null; pipeline: string | null; about: string | null };
export type MorphosyntaxSetup = { local: { program: string | null; model: string | null }; spacy: SpacySetup; stanza: SpacySetup; webOk: boolean };
export type Tagged = { annotated: number; tokenized: number; kept: number; differ: number; words: number; by: string };
export const morphosyntaxSetup = () => invoke<MorphosyntaxSetup>("morphosyntax_setup");
export const morphosyntaxChoose = (args: { program: string | null; model: string | null }) => invoke<void>("morphosyntax_choose", args);
/** Choose spaCy's Python (null: python3 or python on PATH) and pipeline; the pipeline is loaded once to check it. */
export const morphosyntaxChooseSpacy = (args: { python: string | null; pipeline: string | null }) => invoke<SpacySetup>("morphosyntax_choose_spacy", args);
/** Choose Stanza's Python and language (en, de, grc…); its models are loaded once to check they are downloaded. */
export const morphosyntaxChooseStanza = (args: { python: string | null; language: string | null }) => invoke<SpacySetup>("morphosyntax_choose_stanza", args);
export const morphosyntaxAllowWeb = (args: { allow: boolean }) => invoke<void>("morphosyntax_allow_web", args);
export const morphosyntaxRun = (args: { textId: string; model: string }) => invoke<Tagged>("morphosyntax_run", args);
/** Every detail's values across the project, for picking texts by one. */
export const metadataValues = () => invoke<import("./metadata/logic").MetaValues[]>("metadata_values");
export const corpusTracks = () => invoke<{ id: string; name: string }[]>("corpus_tracks");
/** Each detail of the tracks' speakers with its values and how many tracks each picks. */
/** Each transcription track with a speaker (People panel) and that speaker's details. */
export const trackSpeakers = () => invoke<[string, [string, string][]][]>("track_speakers");
export const speakerValues = () => invoke<[string, [string, number][]][]>("speaker_values");
export const webView = () => invoke<import("./gather/logic").Job>("web_view");
export const webStart = (args: { seeds: string[]; maxPages: number; delaySeconds: number; today: string }) => invoke<import("./gather/logic").Job>("web_start", args);
export const webStop = () => invoke<void>("web_stop");
export const webClear = () => invoke<import("./gather/logic").Job>("web_clear");
export const webReview = () => invoke<import("./gather/logic").Review>("web_review");
export const webImport = (args: { urls: string[] }) => invoke<{ text: string | null; lines: string[] }>("web_import", args);
type NbView = import("./notebook/logic").Notebook;
type NbEntry = Omit<import("./notebook/logic").Entry, "id" | "version">;
export const notebookView = () => invoke<NbView>("notebook_view");
export const notebookAdd = (args: { entry: NbEntry }) => invoke<NbView>("notebook_add", args);
export const notebookSet = (args: { id: string; heading: string | null; note: string | null }) => invoke<NbView>("notebook_set", args);
export const notebookFront = (args: { title: string; by: string }) => invoke<NbView>("notebook_front", args);
export const notebookMove = (args: { id: string; up: boolean }) => invoke<NbView>("notebook_move", args);
export const notebookDelete = (args: { id: string; back: boolean }) => invoke<NbView>("notebook_delete", args);
/** A recording split into two texts; handed back whole to undo it. */
export type SplitText = { text: string; newText: string; title: string; sentences: number; moved: [string, string][]; before: import("./timeline/split-text").Span | null; ops: number };
export const splitMoves = (args: { textId: string; atMs: number }) => invoke<number>("split_moves", args);
export const splitText = (args: { textId: string; atMs: number; title: string }) => invoke<SplitText>("split_text", args);
export const unsplitText = (args: { split: SplitText }) => invoke<void>("unsplit_text", args);
export const renameText = (args: { textId: string; title: string }) => invoke<void>("rename_text", args);
export const deleteTexts = (args: { textIds: string[] }) => invoke<void>("delete_texts", args);
export const restoreTexts = (args: { textIds: string[] }) => invoke<void>("restore_texts", args);
export const deletedTexts = () => invoke<{ id: string; title: string; segments: number }[]>("deleted_texts");
export const wikipediaImport = (args: { wiki: string; titles: string[]; random: number; date: string }) => invoke<{ text: string | null; lines: string[] }>("wikipedia_import", args);
/** A ready-made corpus in a downloaded file (src-tauri/src/corpora.rs). */
export const corpusPreview = (args: { path: string }) => invoke<import("./texts/corpora").CorpusPreview>("corpus_preview", args);
export const corpusImport = (args: { asked: { path: string; take: number; random: boolean; licence: string; oursOnly: boolean; date: string } }) => invoke<{ text: string | null; lines: string[] }>("corpus_import", args);
export const corpusStop = () => invoke<void>("corpus_stop");
export const onCorpusProgress = (f: (at: number) => void): Promise<UnlistenFn> => listen<number>("corpus-progress", (ev) => f(ev.payload));
/** Bring in a CSV or TSV of document metadata, one row per text. */
export const importMetadata = (args: { path: string }) => invoke<import("./metadata/logic").MetaImport>("import_metadata", args);
/** Segments that overlap, or are very short or long (src-tauri/src/timing.rs). */
export const segmentTiming = () => invoke<import("./checks/logic").Timing>("segment_timing");
export const duplicateSentences = () => invoke<import("./checks/logic").Duplicates>("duplicate_sentences");
/** Prompt lists for sentence elicitation (src-tauri/src/sentences.rs). */
export const sentenceLists = () => invoke<import("./sentences/logic").PromptList[]>("sentence_lists");
export const sentenceListImport = (args: { path: string }) => invoke<import("./sentences/logic").PromptList>("sentence_list_import", args);
export const sentenceListMake = (args: { name: string; prompts: { id: string; prompt: string; hint: string }[] }) => invoke<import("./sentences/logic").PromptList>("sentence_list_make", args);
export const sentenceListView = (args: { list: string }) => invoke<import("./sentences/logic").PromptView>("sentence_list_view", args);
export const sentenceAnswer = (args: { list: string; prompt: string; sentence: string }) => invoke<import("./sentences/logic").PromptView>("sentence_answer", args);
/** The project's cognate judgements, a line each (src-tauri/src/cognates.rs). */
export const cognates = () => invoke<string>("cognates");
export const setCognates = (args: { table: string }) => invoke<string>("set_cognates", args);
/** Word order counted from the parsed sentences, by WALS feature (src-tauri/src/word_order.rs). */
export const wordOrder = () => invoke<import("./wordorder/logic").WordOrder>("word_order");
/** PHOIBLE's inventories of a language and its relatives' phonemes (src-tauri/src/phoible.rs). */
export const phoibleCompare = (args: { glottocode: string }) => invoke<import("./sounds/phoible").PhoibleCompared>("phoible_compare", args);
export const projectLanguage = () => invoke<import("./cldf/logic").Language>("project_language");
/** A language or dialect in Glottolog (5.4, embedded; src-tauri/src/glottolog.rs). */
export type Languoid = import("./cldf/logic").Languoid;
/** Glottolog's languages and dialects a typed name or code fits, best first (at most 8). */
/** What Grambank or WALS says about a language, beside its relatives (src-tauri/src/typology.rs). */
export const savedSearches = () => invoke<import("./concordance/logic").SavedSearch[]>("saved_searches");
export const saveSearch = (search: import("./concordance/logic").SavedSearch) => invoke<import("./concordance/logic").SavedSearch[]>("save_search", { search });
export const deleteSavedSearch = (name: string) => invoke<import("./concordance/logic").SavedSearch[]>("delete_saved_search", { name });
export const worldLand = () => invoke<string>("world_land");
export const glottologPlace = (args: { glottocode: string }) => invoke<import("./grammar/sketch").Place | null>("glottolog_place", args);
export const phoibleMap = (args: { glottocode: string; phoneme: string }) => invoke<import("./typology/map").FeatureMap>("phoible_map", args);
export const typologyMap = (args: { glottocode: string; source: import("./typology/logic").Source; feature: string }) => invoke<import("./typology/map").FeatureMap>("typology_map", args);
export const typologyProfile = (args: { glottocode: string; source: import("./typology/logic").Source }) => invoke<import("./typology/logic").Profile>("typology_profile", args);
/** Export the elicited word lists (one, or all) as a CLDF Wordlist with an EDICTOR table (src-tauri/src/wordlist.rs). */
export const exportWordlist = (args: { folder: string; date: string; listId: string | null }) => invoke<import("./elicit/logic").WordlistExport>("export_wordlist", args);
/** The project's orthography profile and the tracks it can convert (src-tauri/src/orthography.rs). */
export const orthographyGet = () => invoke<import("./orthography/logic").Stored>("orthography_get");
/** Keep a profile as the project's. */
export const orthographySave = (args: { profile: string }) => invoke<import("./orthography/logic").Check>("orthography_save", args);
/** A starting profile from a track's own letters. */
export const orthographyDraft = (args: { tierId: string; textId: string | null; ignoreCase: boolean }) => invoke<string>("orthography_draft", args);
/** What converting a track with a profile would write. */
export const orthographyPreview = (args: { profile: string; tierId: string; textId: string | null; column: string; ignoreCase: boolean }) => invoke<import("./orthography/logic").Preview>("orthography_preview", args);
/** Convert a track with a profile onto a transcription track. */
/** The lexicon's headwords through a profile as written pronunciations: counted, or written when `write`. */
export const orthographyPronounce = (args: { profile: string; column: string; ignoreCase: boolean; write: boolean }) => invoke<import("./orthography/logic").Pronounced>("orthography_pronounce", args);
/** `text` is the segment's text; writing rows back does not need it. */
export type TrackLine = { segment: string; content: string; text?: string };
export const trackSources = (args: { tierId: string; textId: string | null }) => invoke<TrackLine[]>("track_sources", args);
export const writeConvertedTrack = (args: { tierId: string; target: string; rows: TrackLine[]; by: string }) => invoke<import("./orthography/logic").Converted>("write_converted_track", args);
export const orthographyConvert = (args: { profile: string; tierId: string; textId: string | null; column: string; ignoreCase: boolean; target: string }) => invoke<import("./orthography/logic").Converted>("orthography_convert", args);
/** The project's own answers to Grambank or WALS features. */
export const typologyAlike = (args: { source: import("./typology/logic").Source }) => invoke<import("./typology/alike").Alikes>("typology_alike", args);
export const typologyAnswers = (args: { source: import("./typology/logic").Source }) => invoke<import("./typology/logic").Ours[]>("typology_answers", args);
export const exportTypology = (args: { source: import("./typology/logic").Source; folder: string; date: string }) => invoke<{ path: string; coded: number; unknown: number; notes: string[] }>("export_typology", args);
/** Write (or clear, with an empty value and note) the project's answer to one feature. */
export const setTypologyAnswer = (args: { source: import("./typology/logic").Source; id: string; value: string; note: string }) => invoke<import("./typology/logic").Ours>("set_typology_answer", args);
export const glottologFind = (args: { query: string }) => invoke<Languoid[]>("glottolog_find", args);
/** Every character the project's transcriptions and lexicon use (src-tauri/src/characters.rs). */
/** The word types on a transcription track, for the Sounds panel (src-tauri/src/sounds.rs). */
export const soundWords = (args: { tierId: string | null; textId: string | null }) =>
  invoke<{ tracks: { id: string; name: string; words: number }[]; words: { word: string; count: number }[]; running: number; omitted: number }>("sound_words", args);
/** Annotated sentences whose dependency tree has a problem (sentence.rs). */
export type TreeProblem = { textId: string; textTitle: string; tierId: string; segmentId: string; content: string; problems: string[] };
export const treeProblems = () => invoke<{ sentences: TreeProblem[]; total: number; annotated: number }>("tree_problems");
export const allNotes = () => invoke<import("./notes/logic").Notes>("all_notes");
export const vocabularyGrowth = () => invoke<import("./progress/growth").Growth>("vocabulary_growth");
export const speakerLengths = () => invoke<import("./progress/speakers").SpeakerRow[]>("speaker_lengths");
export const wordSketch = (args: { lemma: string }) => invoke<import("./wordsketch/logic").WordSketch>("word_sketch", args);
/** What a script's signs may stand for, and the tests run on it (src-tauri/src/readings.rs). */
type AllReadings = { readings: import("./glyphs/readings").Reading[]; tried: import("./glyphs/readings").Tried[] };
export const readings = () => invoke<AllReadings>("readings");
export const saveReading = (args: { reading: import("./glyphs/readings").Reading; was: string | null }) => invoke<AllReadings>("save_reading", args);
export const deleteReading = (args: { name: string }) => invoke<AllReadings>("delete_reading", args);
export const readingTried = (args: { test: import("./glyphs/readings").Tried }) => invoke<AllReadings>("reading_tried", args);
export const soundChanges = () => invoke<string>("sound_changes");
export const setSoundChanges = (args: { rules: string }) => invoke<string>("set_sound_changes", args);
export const characterInventory = () => invoke<import("./checks/logic").Inventory>("character_inventory");
export const setProjectLanguage = (args: { language: import("./cldf/logic").Language }) => invoke<import("./cldf/logic").Language>("set_project_language", args);
/** Every text as one CWB corpus for CQPweb, NoSketch Engine or Sketch Engine (src-tauri/src/cwb.rs). */
export const exportCorpus = (args: { folder: string; date: string; includeRestricted: boolean }) =>
  invoke<{ path: string; corpus: string; texts: number; sentences: number; restrictedLeftOut: number; notes: string[] }>("export_corpus", args);
/** The lexicon as one HTML dictionary to print or share (src-tauri/src/dictionary.rs). */
export const exportDictionary = (args: { folder: string; date: string; includeRestricted: boolean }) =>
  invoke<{ path: string; entries: number; senses: number; examples: number; restrictedLeftOut: number; topics: number }>("export_dictionary", args);
/** The project's typing shortcuts table (`;n ŋ`, a line each), a project setting. */
export const typingShortcuts = () => invoke<string>("typing_shortcuts");
export const setTypingShortcuts = (args: { table: string }) => invoke<string>("set_typing_shortcuts", args);
export const exportArchiveSheet = (args: { folder: string }) => invoke<import("./cldf/logic").Sheet>("export_archive_sheet", args);
export const tierGlossing = (textId: string) => invoke<import("./elan/glossing").TierGlossing[]>("tier_glossing", { textId });
export const chatMorSummary = (textId: string) => invoke<import("./chat/mor").MorRead>("chat_mor_summary", { textId });
export const chatReadMor = (textId: string) => invoke<import("./chat/mor").MorRead>("chat_read_mor", { textId });
export const glossStillToGloss = (textId: string) => invoke<string[]>("gloss_still_to_gloss", { textId });
export const readTierGlossing = (textId: string, index: number) => invoke<import("./elan/glossing").ReadGlossing>("read_tier_glossing", { textId, index });
/** The project as tables for Python and R (src-tauri/src/dataframes.rs). */
export const exportTables = (args: { folder: string; date: string; includeRestricted: boolean }) => invoke<import("./cldf/logic").Tables>("export_tables", args);
export const exportParallel = (args: { folder: string; date: string; includeRestricted: boolean }) => invoke<import("./cldf/logic").Parallel>("export_parallel", args);
export const exportSpelling = (args: { folder: string; date: string }) => invoke<import("./cldf/logic").Spelling>("export_spelling", args);
/** The project's semantic domains a gloss suggests, from SIL's example words (`domain_suggest.rs`). */
export const domainSuggestions = (args: { gloss: string }) => invoke<{ id: string; code: string; label: string }[]>("domain_suggestions", args);
/** A forced aligner's TextGrids (one per speech-dataset clip) brought back as aligned words and phones (`alignments.rs`). */
export const importAlignments = (args: { folder: string }) => invoke<import("./assist/logic").Aligned>("import_alignments", args);
export const exportUnimorph = (args: { folder: string; date: string }) => invoke<import("./cldf/logic").UniMorph>("export_unimorph", args);
export const exportFlashcards = (args: { folder: string; date: string; includeRestricted: boolean; order?: import("./cldf/logic").CardOrder }) => invoke<import("./cldf/logic").Flashcards>("export_flashcards", args);
export const exportWebsite = (args: { folder: string; date: string; includeRestricted: boolean; audio: boolean }) => invoke<import("./cldf/logic").Site>("export_website", args);
export const exportCldf = (args: { folder: string; date: string; includeRestricted: boolean; audio: boolean }) => invoke<import("./cldf/logic").Published>("export_cldf", args);
/** Save a document built here (a text's interlinear examples) as a new file in `folder`. */
export const saveDocument = async (args: { folder: string; title: string; extension: string; contents: string }) => {
  const r = await invoke<{ path: string; notes: string[] }>("save_document", args);
  // The Notebook offers to keep a picture that was just saved.
  saved(args.title, args.extension, args.contents);
  return r;
};
// People and consent (roadmap 61): src-tauri/src/people.rs. Every command returns the whole view.
/** A term's answer: true agreed, false refused, null not asked. */
export type PeopleConsent = { id: string; covers: string; terms: [string, boolean | null][]; date: string; evidenceName: string | null; hasEvidence: boolean };
/** `deleted`: the person was deleted on another device while a record was added for them here; the records still count. */
export type PeoplePerson = { id: string; name: string; roles: string[]; details: [string, string][]; consents: PeopleConsent[]; deleted: boolean };
export type Coverable = { id: string; kind: "project" | "recording" | "text"; label: string };
export type PeopleView = { people: PeoplePerson[]; coverable: Coverable[] };
export type PeopleCommand =
  | "people_view" | "person_add" | "person_set_name" | "person_set_roles" | "person_set_detail" | "person_delete"
  | "consent_add" | "consent_set_term" | "consent_set_covers" | "consent_set_date" | "consent_attach" | "consent_detach" | "consent_delete";
export const peopleCommand = (command: PeopleCommand, args: Record<string, unknown> = {}) => invoke<PeopleView>(command, args);
/** The fieldwork log's commands, each returning the whole log (src-tauri/src/field_sessions.rs). */
export const fieldSessions = (command: "field_sessions_view" | "field_session_add" | "field_session_set" | "field_session_person" | "field_session_delete", args: Record<string, unknown> = {}) =>
  invoke<import("./sessions/logic").SessionsView>(command, args);
// Corrections export: src-tauri/src/corrections.rs (roadmap 57).
/** `recordedNo`: a consent record says no to AI use; `restricted`: a restricted or community access level. Both start left out; the person decides. */
/** `partial`: why this device may not know every consent record (a guest, records still arriving), or null. */
export type CorrectionsSummary = { ready: number; recordedNo: number; restricted: number; unchecked: number; unusable: number; emptied: number; partial: string | null };
export type CorrectionsExported = { folder: string; written: number; problems: string[]; failed: number };
export const correctionsSummary = () => invoke<CorrectionsSummary>("corrections_summary");
/** `flagged`: also include clips the project's records speak against (a recorded no, a restricted level). */
/** `date`: today on this computer's calendar (YYYY-MM-DD), which names the folder. */
export const correctionsExport = (args: { folder: string; flagged: boolean; date: string }) => invoke<CorrectionsExported>("corrections_export", args);
export type DatasetSummary = { ready: number; recordedNo: number; restricted: number; untimed: number; noRecording: number; unchecked: number; partial: string | null };
export const speechDatasetSummary = () => invoke<DatasetSummary>("speech_dataset_summary");
/** Every transcribed, timed segment as a Kaldi-style speech dataset; `flagged` as for corrections. */
export const speechDatasetExport = (args: { folder: string; flagged: boolean; date: string }) => invoke<CorrectionsExported>("speech_dataset_export", args);
/** How assist_suggest says the model changed under the caller. */
export const MODEL_CHANGED = "Phone transcription now uses ";

// Capabilities: src-tauri/src/capability.rs (roadmap 53). Feature code asks for a
// job; what powers it is chosen here (this computer's choice, the project's pin).
export type ProviderRow = { id: string; name: string; kind: "model" | "program" | "built-in" | "web service"; ready: boolean; note: string; score: number | null };
export type CapabilityView = {
  id: string;
  title: string;
  /** This computer's choice: "automatic" or a provider id. */
  machine: string;
  /** The open project's pin. */
  pin: string | null;
  effective: string | null;
  problem: string | null;
  options: ProviderRow[];
};
export const capabilities = () => invoke<CapabilityView[]>("capabilities");
export const capabilityChoose = (args: { capability: string; choice: string }) => invoke<void>("capability_choose", args);
export const capabilityPin = (args: { capability: string; provider: string }) => invoke<void>("capability_pin", args);
export const onAssistDownload = (f: (e: DownloadEvent) => void): Promise<UnlistenFn> => listen<DownloadEvent>("assist-download", (ev) => f(ev.payload));

// Praat handoff: src-tauri/src/praat.rs (roadmap item 46).
export type PraatStatus = { path: string | null; version: string | null; chosen: boolean; problem: string | null };
export type PraatReturn = { retimed: number; relabelled: number; added: number; removed: number; notBroughtBack: [string, number][] };
export const praatStatus = () => invoke<PraatStatus>("praat_status");
export const praatSetPath = (args: { path: string | null }) => invoke<PraatStatus>("praat_set_path", args);
export const praatOpen = (args: { text: string; source: string; fromMs: number; toMs: number }) =>
  invoke<{ script: string; notShown: number }>("praat_open", args);
export const praatPending = (args: { text: string }) => invoke<boolean>("praat_pending", args);
export const praatBringBack = (args: { text: string }) => invoke<PraatReturn>("praat_bring_back", args);
export const praatApply = (args: { text: string }) => invoke<{ changes: number; findings: string[] }>("praat_apply", args);
export const praatDiscard = (args: { text: string }) => invoke<void>("praat_discard", args);
/** Measure every timed segment of a track into a CSV table in `folder` (src-tauri/src/measure.rs). */
export const saveClips = (args: { textId: string; tierId: string; source: string; folder: string }) =>
  invoke<import("./measure/logic").ClipsReport>("save_clips", args);
/** The sentences behind concordance lines as sound files, each from its text's recording. */
export const saveHitClips = (args: { query: string; hits: { textId: string; segmentId: string; keyword: string }[]; folder: string }) =>
  invoke<import("./measure/logic").ClipsReport>("save_hit_clips", args);
export const measureTrack = (args: { textId: string; tierId: string; source: string; folder: string }) =>
  invoke<import("./measure/logic").MeasureReport>("measure_track", args);
/** F1/F2 of every timed segment of a track, for the Vowel space panel. */
export const measurePoints = (args: { textId: string; tierId: string; source: string }) =>
  invoke<{ points: (import("./vowels/logic").Point & { contour: (number | null)[] })[]; untimed: number; analysedBy: string }>("measure_points", args);
/** A recording's voice for acoustic analysis, and the choices (src-tauri/src/praat_analysis.rs). */
export type VoiceView = { voice: string; voices: import("./praat/analysis").Voice[] };
export const acousticVoice = (args: { source: string }) => invoke<VoiceView>("acoustic_voice", args);
export const setAcousticVoice = (args: { source: string; voice: string }) => invoke<VoiceView>("set_acoustic_voice", args);
export const acousticAnalysis = (args: { source: string; chunks: number[] }) =>
  invoke<import("./praat/analysis").Chunk[]>("acoustic_analysis", args);

// In-app updates: src-tauri/src/updater.rs. Online.
export type UpdateCheck = { currentVersion: string; available: Available | null };
export const updateCheck = () => invoke<UpdateCheck>("update_check");
export const updateDownload = () => invoke<void>("update_download");
export const updateInstall = () => invoke<void>("update_install");
export const onUpdateProgress = (f: (p: { done: number; total: number | null }) => void): Promise<UnlistenFn> =>
  listen<{ done: number; total: number | null }>("update-progress", (ev) => f(ev.payload));

// Send feedback (roadmap 65). Online; offline it waits in the outbox.
export type FeedbackOutcome = { sent: boolean; waiting: number; problem: string | null; configured: boolean };
export const feedbackDetails = (args: { page: Record<string, unknown> }) => invoke<Record<string, unknown>>("feedback_details", args);
/** Checks and keeps a report; returns its id. */
export const feedbackKeep = (args: { message: string; contact: string; details: Record<string, unknown> | null; attachment: string | null }) =>
  invoke<string>("feedback_keep", args);
export const feedbackDeliver = (args: { id: string }) => invoke<FeedbackOutcome>("feedback_deliver", args);
export const feedbackRetry = () => invoke<FeedbackOutcome>("feedback_retry");

/** One question to the help service (roadmap 67). `null`: this build has no service to ask. */
export const helpAsk = (args: { question: string; history: { role: "user" | "assistant"; content: string }[]; share: boolean }) =>
  invoke<{ answer: string; sources: string[] } | null>("help_ask", args);
/** Find and replace across texts (src-tauri/src/replace.rs). */
export const replacePreview = (args: { find: import("./replace/logic").Find }) => invoke<import("./replace/logic").Preview>("replace_preview", args);
export const replaceApply = (args: { changes: import("./replace/logic").Change[] }) => invoke<import("./replace/logic").Applied>("replace_apply", args);
