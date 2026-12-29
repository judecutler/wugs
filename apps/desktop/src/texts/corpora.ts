// A ready-made corpus from a file (roadmap 75; src-tauri/src/corpora.rs):
// what the file holds in words, how much of it to bring in, and what that
// will take. The form itself is ./corpus-form.ts.

export type Shape = "leipzig" | "jsonLines";
export type CorpusPreview = {
  shape: Shape;
  name: string;
  /** Documents, or sentences for a sentence list. */
  items: number;
  words: number;
  unread: number;
  licence: string;
  first: string[];
  /** The most one import takes. */
  most: number;
  /** The first documents beside the project's own texts; null when they cannot be judged. */
  reads: { judged: number; like: number; unsure: number } | null;
};

const n = (x: number): string => Math.round(x).toLocaleString("en");
const unit = (p: CorpusPreview, k: number): string => (p.shape === "leipzig" ? (k === 1 ? "sentence" : "sentences") : k === 1 ? "document" : "documents");

export const holdsLine = (p: CorpusPreview): string =>
  `«${p.name}» holds ${n(p.items)} ${unit(p, p.items)}, about ${n(p.words)} words.${p.unread > 0 ? ` ${n(p.unread)} ${p.unread === 1 ? "line" : "lines"} could not be read.` : ""}`;

/** How the documents read beside the project's own texts, and what to make of it. */
export function readsLine(p: CorpusPreview): string {
  const r = p.reads;
  if (r === null || r.judged === 0) return "";
  const of = r.judged < p.items ? `Of the first ${n(r.judged)} documents` : `Of the ${n(r.judged)} ${unit(p, r.judged)}`;
  const other = r.judged - r.like - r.unsure;
  const line = `${of}, ${n(r.like)} read like your texts${r.unsure > 0 ? `, ${n(r.unsure)} may` : ""} and ${n(other)} ${other === 1 ? "does" : "do"} not.`;
  return r.like * 10 < r.judged ? `${line} The file may be in another language, or your texts may use another spelling (IPA, say): read the lines above before you decide.` : line;
}

/** Ticked to start with only where the check clearly works on this file. */
export const oursAtFirst = (p: CorpusPreview): boolean => p.reads !== null && p.reads.like * 2 >= p.reads.judged && p.reads.like + p.reads.unsure < p.reads.judged;

/** Where to start: everything when it is small, else a sample to look at first. */
export const START = { leipzig: 100_000, jsonLines: 500 } as const;
export const startWith = (p: CorpusPreview): number => Math.min(p.items, p.most, START[p.shape]);

/** What was typed, as a number the import takes. */
export const takeOf = (p: CorpusPreview, typed: string): number => {
  const k = Math.floor(Number(typed.replace(/[\s,]/gu, "")));
  return Number.isFinite(k) && k > 0 ? Math.min(k, p.items, p.most) : 0;
};

export function takeLine(p: CorpusPreview, take: number, licence: string): string {
  if (take === 0) return `Type how many ${unit(p, 2)} to bring in.`;
  const words = (p.words / Math.max(p.items, 1)) * take;
  const texts = p.shape === "leipzig" ? Math.ceil(take / 500) : take;
  const out = [`About ${n(words)} words, in ${n(texts)} ${texts === 1 ? "text" : "texts"}.`];
  if (p.shape === "leipzig") out.push("The sentences are in random order, so each text of 500 is a sample, not something anyone wrote.");
  if (p.items > p.most) out.push(`One import takes at most ${n(p.most)}.`);
  if (licence.trim() === "") out.push("With no licence, the texts come in marked restricted, so an export says so.");
  return out.join(" ");
}

export const progressLine = (at: number, take: number): string => `${n(Math.min(at, take))} of ${n(take)} read…`;
