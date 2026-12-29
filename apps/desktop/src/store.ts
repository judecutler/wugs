// App state every panel reads, and the actions that change it. Panels
// subscribe and re-render; only this module assigns `state`.
import { capabilities, conflictCount, errorText, getText, listTexts, type AssistModel, type CapabilityView, type KitsView, type ProjectInfo, type TextDetail, type TextRow } from "./api";
import type { Kit } from "./kits/logic";
import { rememberProject } from "./last-project";

export type AppState =
  | { kind: "closed" }
  | { kind: "open"; info: ProjectInfo; texts: TextRow[]; text: TextDetail | null };

/** `action`: one button beside Dismiss (e.g. Undo); it closes the toast. */
export type Toast = { tone: "info" | "warn" | "error"; lines: string[]; action?: { label: string; run: () => void } };

/** The segment the user is working on, shared by the timeline and the
 * transcription panel so each follows the other. */
export type Selection = { textId: string; tierId: string; segmentId: string };

const RESEARCHER_KEY = "wugs.researcher";

let state: AppState = { kind: "closed" };
let toast: Toast | null = null;
// Toasts have their own listeners: a toast must never re-render a panel,
// which would throw away an edit in progress.
const listeners = new Set<() => void>();
const toastListeners = new Set<() => void>();
// Selection has its own listeners too: panels that only follow it must not
// redraw on every state change, and state listeners need not hear selection.
let selection: Selection | null = null;
const selectionListeners = new Set<() => void>();

export const getSelection = (): Selection | null => selection;

export function subscribeSelection(f: () => void): () => void {
  selectionListeners.add(f);
  return () => selectionListeners.delete(f);
}

export function selectSegment(next: Selection | null) {
  if (next?.segmentId === selection?.segmentId && next?.tierId === selection?.tierId && next?.textId === selection?.textId) return;
  selection = next;
  for (const f of selectionListeners) f();
}

export const getState = (): AppState => state;
export const getToast = (): Toast | null => toast;

export function subscribe(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

export function subscribeToast(f: () => void): () => void {
  toastListeners.add(f);
  return () => toastListeners.delete(f);
}

function setState(next: AppState) {
  state = next;
  for (const f of listeners) f();
}

export function showToast(next: Toast | null) {
  toast = next;
  for (const f of toastListeners) f();
}

export const researcher = (): string => localStorage.getItem(RESEARCHER_KEY) ?? "";
export const setResearcher = (id: string) => localStorage.setItem(RESEARCHER_KEY, id.trim());

/** Run an action, turning a rejection into an error toast. */
export async function attempt(action: () => Promise<void>) {
  try {
    await action();
  } catch (e) {
    const message = errorText(e);
    // The session thread closes the project after a panic; the view must
    // not keep pretending one is open.
    if (message.includes("no project is open") && state.kind === "open") setState({ kind: "closed" });
    showToast({ tone: "error", lines: [message] });
  }
}

export async function enterProject(info: ProjectInfo, remember = true) {
  showToast(null);
  selectSegment(null);
  // The tutorial is not "the last project": the next start shows the welcome card.
  if (remember) rememberProject(localStorage, info.path);
  // The backend already has the project open, so a failed first read must
  // not leave the closed screen claiming the open failed; the list comes
  // back with the next reloadTexts (an import, a sync, a refresh).
  let texts: TextRow[] = [];
  try {
    texts = await listTexts();
  } catch (e) {
    // Unless the backend lost the project meanwhile (a panic closes it):
    // then an open state would be a lie, and the callers' catch is right.
    if (errorText(e).includes("no project is open")) throw e;
    showToast({ tone: "warn", lines: [`The project opened, but its texts did not load: ${errorText(e)}`] });
  }
  setState({ kind: "open", info, texts, text: null });
  // The project's pins change what runs; a failure here only leaves the old view.
  void refreshCapabilities().catch(() => {});
}

/** The folder's relocation was resolved (accepted as a move, or given a fresh device id).
 * Only the project the action started on is cleared: another may be shown by now. */
export function clearRelocation(projectId: string) {
  if (state.kind === "open" && state.info.projectId === projectId) setState({ ...state, info: { ...state.info, relocation: null } });
}

let selectSeq = 0;

/** A user selection: always wins over anything still in flight. */
export async function selectText(textId: string) {
  selectSeq += 1;
  await fetchText(textId, selectSeq);
}

/** No text on screen: the one that was is gone. */
export function clearText() {
  selectSeq += 1;
  if (state.kind !== "open") return;
  setState({ ...state, text: null });
  selectSegment(null);
}

/** A refresh of the selected text: loses to any newer selection. */
export async function refreshText() {
  if (state.kind !== "open" || state.text === null) return;
  await fetchText(state.text.id, selectSeq, true);
}

async function fetchText(textId: string, seq: number, refresh = false) {
  await attempt(async () => {
    const text = await getText({ textId });
    if (state.kind !== "open" || seq !== selectSeq) return;
    // a refresh must not displace a selection that landed while it ran
    if (refresh && state.text !== null && state.text.id !== textId) return;
    setState({ ...state, text });
    if (selection !== null && selection.textId !== text.id) selectSegment(null);
  });
}

export async function reloadTexts() {
  if (state.kind !== "open") return;
  const texts = await listTexts();
  // state may have moved while awaiting; never resurrect the old copy
  if (state.kind !== "open") return;
  setState({ ...state, texts });
}

export async function refreshConflicts() {
  if (state.kind !== "open") return;
  const conflicts = await conflictCount();
  if (state.kind !== "open") return;
  setState({ ...state, info: { ...state.info, conflicts } });
}

let generation = 0;
let lexiconRev = 0;
let media: string | null = null;
let models: AssistModel[] = [];

/** The recording the Timeline has loaded, which the Transcribe panel plays and speech assist hears. */
export const mediaSource = (): string | null => media;

export function setMediaSource(id: string | null) {
  if (id === media) return;
  media = id;
  for (const f of listeners) f();
}

/** A recording asked for on the Timeline, and the text on screen when it was asked. */
let wantedMedia: { id: string; text: string | null } | null = null;

const shownText = (): string | null => (state.kind === "open" ? (state.text?.id ?? null) : null);

/** Ask the Timeline to load this recording the next time it lists them (a dropped recording). */
export function wantMedia(id: string) {
  wantedMedia = { id, text: shownText() };
}

/** Load this recording on the Timeline for the text on screen, and link it
 * (a media bin card): the Timeline takes it on its next draw. */
export function useRecording(id: string) {
  wantedMedia = { id, text: shownText() };
  for (const f of listeners) f();
}

/** Forget a recording asked for (the shell could not open the Timeline). */
export function dropWantedMedia() {
  wantedMedia = null;
}

/** The recording asked for, once it is among `listed`; a listing that does
 * not have it yet leaves it asked for. Asked while another text was on
 * screen, it is dropped: it was meant for that text. */
export function takeWantedMedia(listed: string[]): string | null {
  const w = wantedMedia;
  if (w === null) return null;
  if (w.text !== shownText()) {
    wantedMedia = null;
    return null;
  }
  if (!listed.includes(w.id)) return null;
  wantedMedia = null;
  return w.id;
}

/** Speech-assist models and whether each is downloaded. */
export const assistModelList = (): AssistModel[] => models;

export function setAssistModels(next: AssistModel[]) {
  models = next;
  for (const f of listeners) f();
}

let caps: CapabilityView[] = [];

/** What powers each capability here (this computer's choice, the open project's pin). */
export const capabilityList = (): CapabilityView[] => caps;

/** One capability's view, if loaded. Feature code checks `effective` and never names a model. */
export const capability = (id: string): CapabilityView | null => caps.find((c) => c.id === id) ?? null;

/** Reload after anything that changes them: a download, a choice, a pin, another project. */
export async function refreshCapabilities() {
  caps = await capabilities();
  for (const f of listeners) f();
}

let kits: KitsView | null = null;

/** Installed kits, or null until the first load. */
export const getKits = (): KitsView | null => kits;

/** The kit in use: what the brand, Settings' closed panels and its reset follow. */
export function activeKit(): Kit | null {
  return kits?.kits.find((k) => k.kit.id === kits?.active)?.kit ?? null;
}

export function setKits(next: KitsView) {
  kits = next;
  for (const f of listeners) f();
}

/** Bumped when another panel changed the lexicon (the Gloss panel's add-to-lexicon),
 * so the Lexicon panel refetches. */
export const lexiconRevision = (): number => lexiconRev;

export function touchLexicon() {
  lexiconRev += 1;
  for (const f of listeners) f();
}

let wantedEntry: string | null = null;

/** Ask the Lexicon panel to open an entry (from another panel); it takes it
 * at its next draw, so this works whether or not the panel is on screen yet. */
export function openEntry(id: string) {
  wantedEntry = id;
  touchLexicon();
}

let wantedList: string | null = null;

/** Ask the Lexicon panel to show one of its lists (Needs a gloss…) at its next draw. */
export function openLexiconList(list: string) {
  wantedList = list;
  touchLexicon();
}

/** The list another panel asked the Lexicon to show, once. */
export function takeWantedList(): string | null {
  const w = wantedList;
  wantedList = null;
  return w;
}

/** The entry another panel asked to open, once. */
export function takeWantedEntry(): string | null {
  const w = wantedEntry;
  wantedEntry = null;
  return w;
}

/** Bumped whenever other devices' ops may have arrived, for panels that
 * fetch their own data (the media bin) to know when to fetch again. */
export const dataGeneration = (): number => generation;

/** After anything that may have brought in other devices' ops. */
export async function refreshAll() {
  generation += 1;
  await attempt(async () => {
    await reloadTexts();
    await refreshConflicts();
    await refreshText();
    // Synced ops can carry a project pin.
    await refreshCapabilities();
  });
}
