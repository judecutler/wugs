// Gathering texts from web sites (src-tauri/src/webgather.rs): what the
// panel says, and which pages it lists and ticks. Pure, npm-tested.

export type Left = { robots: number; reserved: number; short: number; duplicate: number; other: number; failed: number };
export type Job = {
  exists: boolean;
  running: boolean;
  seeds: string[];
  maxPages: number;
  delaySeconds: number;
  asked: number;
  kept: number;
  waiting: number;
  left: Left;
  ended: string;
};
export type Reads = "yes" | "unsure" | "no" | "unknown";
export type Page = { url: string; title: string; site: string; date: string; licence: string; words: number; reads: Reads; foreign: number; repeated: number; sample: string; like: string; here: boolean };
export type Review = { pages: Page[]; judged: boolean };

export const PAGE_LIMITS = [50, 200, 500, 1000, 2000] as const;
export const DELAYS = [2, 3, 5, 10, 30] as const;

/** Addresses typed one per line or with spaces between, each once. */
export const sitesFrom = (typed: string): string[] => [...new Set(typed.split(/[\s,]+/u).filter((s) => s !== ""))];

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

/** Where a gathering stands, one line. */
export function progressLine(j: Job): string {
  const have = `${count(j.kept, "page", "pages")} with text, ${count(j.asked, "page", "pages")} read, ${j.waiting.toLocaleString("en")} still to read.`;
  return j.running ? `Gathering… ${have}` : `${j.ended === "" ? "It stopped when wugs closed. Start again to go on from there." : j.ended} ${have}`;
}

/** What was left out and why; empty when nothing was. */
export function leftLine(l: Left): string {
  const parts = [
    l.short > 0 ? `${l.short} with too little text` : "",
    l.duplicate > 0 ? `${l.duplicate} the same as another` : "",
    l.robots > 0 ? `${l.robots} the site closes to programs` : "",
    l.reserved > 0 ? `${l.reserved} that ask not to be collected` : "",
    l.other > 0 ? `${l.other} not found or not a page` : "",
    l.failed > 0 ? `${l.failed} that failed` : "",
  ].filter((p) => p !== "");
  return parts.length === 0 ? "" : `Left out: ${parts.join(", ")}.`;
}

/** Roughly how long the pages asked for take, at one page every so many seconds from each site. */
export function timeNote(sites: number, pages: number, delay: number): string {
  const minutes = Math.ceil((pages * delay) / Math.max(1, sites) / 60);
  const t = minutes < 90 ? count(minutes, "minute", "minutes") : count(Math.round(minutes / 60), "hour", "hours");
  return `About ${t} or more. It goes on while you work, and after a restart when you press Start again.`;
}

export type Show = "good" | "unsure" | "no" | "all";
/** The lists offered, each with how many pages it has. With nothing to judge by, only the whole list. */
export function shows(r: Review): { id: Show; label: string }[] {
  const all = { id: "all" as const, label: `All (${r.pages.length})` };
  if (!r.judged) return [all];
  const n = (reads: Reads) => r.pages.filter((p) => p.reads === reads).length;
  return [
    { id: "good", label: `Like your texts (${n("yes")})` },
    { id: "unsure", label: `Not sure (${n("unsure")})` },
    { id: "no", label: `Another language (${n("no")})` },
    all,
  ];
}

export const listed = (r: Review, show: Show): Page[] => r.pages.filter((p) => show === "all" || (show === "good" ? p.reads === "yes" : p.reads === show));

/** The pages ticked to begin with: new, not a near copy, and, when wugs can
 * judge, in the language of the project's texts. */
export const chosenFirst = (r: Review): string[] => r.pages.filter((p) => !p.here && p.like === "" && p.words > 0 && (p.reads === "yes" || p.reads === "unknown")).map((p) => p.url);

/** Site, date, length and licence on one line. */
export const pageLine = (p: Page): string => [p.site, p.date, count(p.words, "word", "words"), p.licence === "" ? "no licence named" : p.licence].filter((s) => s !== "").join(" · ");

/** What to know before adding a page; empty when there is nothing. */
export function pageNote(p: Page): string {
  const parts = [
    p.here ? "Already in the project." : "",
    p.like !== "" ? `Nearly the same as ${p.like}.` : "",
    p.foreign > 0 ? `${count(p.foreign, "paragraph", "paragraphs")} in another language left out.` : "",
    p.repeated > 0 ? `${count(p.repeated, "line", "lines")} the site repeats on many pages left out.` : "",
  ].filter((s) => s !== "");
  return parts.join(" ");
}

export function addLabel(r: Review, chosen: ReadonlySet<string>): string {
  const pages = r.pages.filter((p) => chosen.has(p.url));
  return pages.length === 0 ? "Add the chosen pages" : `Add ${count(pages.length, "page", "pages")} (${count(pages.reduce((n, p) => n + p.words, 0), "word", "words")})`;
}

export const judgedNote = (r: Review): string =>
  r.judged
    ? "wugs compared each page's spelling with the texts in this project. It can take a close relative for your language, so look at a few before you add them."
    : "This project has too little text for wugs to tell which pages are in your language. Add one text first, a few pages long, and look again. Or choose the pages yourself.";
