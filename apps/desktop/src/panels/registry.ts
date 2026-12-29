import { assistPanel } from "./assist";
import { concordancePanel } from "./concordance";
import { conflictsPanel } from "./conflicts";
import { devicesPanel } from "./devices";
import { elicitPanel } from "./elicit";
import { collocatesPanel } from "./collocates";
import { gatherPanel } from "./gather";
import { notebookPanel } from "./notebook";
import { packagesPanel } from "./packages";
import { similarPanel } from "./similar";
import { collexemesPanel } from "./collexemes";
import { keywordsPanel } from "./keywords";
import { checksPanel } from "./checks";
import { frequenciesPanel } from "./frequencies";
import { glossPanel } from "./gloss";
import { helpPanel } from "./help";
import { interlinearPanel } from "./interlinear";
import { kitsPanel } from "./kits";
import { lexiconPanel } from "./lexicon";
import { mediaPanel } from "./media";
import type { PanelDef } from "./panel";
import { peoplePanel } from "./people";
import { searchPanel } from "./search";
import { soundsPanel } from "./sounds";
import { linesPanel } from "./lines";
import { totalsPanel } from "./totals";
import { readingsPanel } from "./readings";
import { signsPanel } from "./signs";
import { facsimilePanel } from "./facsimile";
import { sentencePanel } from "./sentence";
import { textsPanel } from "./texts";
import { timelinePanel } from "./timeline";
import { transcribePanel } from "./transcribe";
import { typologyPanel } from "./typology";
import { progressPanel } from "./progress";
import { affixesPanel } from "./affixes";
import { wordTypesPanel } from "./wordtypes";
import { notesPanel } from "./notes";
import { topicsPanel } from "./topics";
import { wordSketchPanel } from "./wordsketch";
import { wordOrderPanel } from "./wordorder";
import { sentencesPanel } from "./sentences";
import { soundChangesPanel } from "./soundchanges";
import { comparePanel } from "./compare";
import { orthographyPanel } from "./orthography";
import { vowelsPanel } from "./vowels";
import { contoursPanel } from "./contours";
import { durationsPanel } from "./durations";
import { agreementPanel } from "./agreement";
import { turnsPanel } from "./turns";
import { sessionsPanel } from "./sessions";

/** Every panel a layout may name. The key is both the dockview component
 * name and the panel id: each panel exists at most once. */
export const PANELS = {
  timeline: timelinePanel,
  media: mediaPanel,
  texts: textsPanel,
  transcribe: transcribePanel,
  gloss: glossPanel,
  sentence: sentencePanel,
  interlinear: interlinearPanel,
  lexicon: lexiconPanel,
  elicit: elicitPanel,
  search: searchPanel,
  concordance: concordancePanel,
  frequencies: frequenciesPanel,
  collocates: collocatesPanel,
  similar: similarPanel,
  collexemes: collexemesPanel,
  keywords: keywordsPanel,
  checks: checksPanel,
  vowels: vowelsPanel,
  contours: contoursPanel,
  durations: durationsPanel,
  agreement: agreementPanel,
  turns: turnsPanel,
  sessions: sessionsPanel,
  sounds: soundsPanel,
  signs: signsPanel,
  readings: readingsPanel,
  lines: linesPanel,
  totals: totalsPanel,
  facsimile: facsimilePanel,
  typology: typologyPanel,
  progress: progressPanel,
  affixes: affixesPanel,
  wordtypes: wordTypesPanel,
  notes: notesPanel,
  topics: topicsPanel,
  wordsketch: wordSketchPanel,
  wordorder: wordOrderPanel,
  sentences: sentencesPanel,
  soundchanges: soundChangesPanel,
  compare: comparePanel,
  orthography: orthographyPanel,
  assist: assistPanel,
  people: peoplePanel,
  gather: gatherPanel,
  notebook: notebookPanel,
  conflicts: conflictsPanel,
  devices: devicesPanel,
  kits: kitsPanel,
  packages: packagesPanel,
  help: helpPanel,
} satisfies Record<string, PanelDef>;

export type PanelId = keyof typeof PANELS;

export const isPanelId = (name: string): name is PanelId => Object.hasOwn(PANELS, name);

/** Panels every kit offers: they look after the project and the app, not
 * one kind of linguistic work. The rest are tools a kit turns on. */
const PLATFORM: ReadonlySet<PanelId> = new Set<PanelId>(["conflicts", "devices", "kits", "packages", "help"]);

export const isPlatformPanel = (id: string): boolean => isPanelId(id) && PLATFORM.has(id);

/** Tool panels, the ones a kit chooses among. */
export const toolPanels = (): PanelId[] => (Object.keys(PANELS) as PanelId[]).filter((id) => !PLATFORM.has(id));
