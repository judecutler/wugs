// Where in the line, and where on the page. A word or a sign that keeps to
// the start or the end of lines may be a heading, a list mark, a verse
// opening, a filler or a numeral's unit, long before anyone can read it. Each
// is set against the same words in any order inside their own lines (and the
// same lines in any order on their page), worked out exactly rather than
// dealt. Pure, npm-tested.
//
// Wrapping makes line effects by itself: where a writer (or a printer) moves
// to the next line because a word no longer fits, long words begin lines and
// short ones end them. Measured on wrapped English prose (DECISIONS, "Line
// positions"), so the note says it wherever that pattern shows.
import { incompleteBeta } from "../durations/logic.ts";
import { signsOf, type SignMode } from "./signs.ts";

/** A line of writing: its page (the text it is in) and its words in order. */
export type Line = { page: string; words: string[] };

export type Where = "first" | "last" | "top";
export const WHERE: { id: Where; label: string; note: string }[] = [
  { id: "first", label: "First in the line", note: "first in the line" },
  { id: "last", label: "Last in the line", note: "last in the line" },
  { id: "top", label: "On the top line of the page", note: "on the top line of the page" },
];
export type What = "words" | "begin" | "end";
export const WHAT: { id: What; label: string }[] = [
  { id: "words", label: "Words" },
  { id: "begin", label: "Signs that begin a word" },
  { id: "end", label: "Signs that end a word" },
];

export type Row = {
  item: string;
  /** Lines (or, for the top line, uses) that could have shown it there. */
  chances: number;
  /** How often it was there, and how often words in any order would put it there. */
  seen: number;
  expected: number;
  /** Two-sided, times the number of items compared. */
  p: number;
};
export type Places = { rows: Row[]; compared: number; lines: number; repeated: number };

/** Fewer chances than this, and an item is not compared. */
export const MIN_CHANCES = 10;

/** The chance of `k` or more (or, `below`, of `k` or fewer) in `n` tries at `q`. */
export function binomialTail(n: number, q: number, k: number, below = false): number {
  if (below) return k >= n ? 1 : 1 - binomialTail(n, q, k + 1);
  if (k <= 0) return 1;
  if (k > n) return 0;
  return q <= 0 ? 0 : q >= 1 ? 1 : incompleteBeta(q, k, n - k + 1);
}

const keyOf = (word: string, what: What, mode: SignMode): string | null => {
  if (what === "words") return word;
  const s = signsOf(word, mode);
  return (what === "begin" ? s[0] : s[s.length - 1]) ?? null;
};

/** Lines of two words or more, the same line only once (a formula written fifty times is one habit). */
export function readLines(lines: readonly Line[]): { lines: Line[]; repeated: number } {
  const seen = new Set<string>();
  const out: Line[] = [];
  let repeated = 0;
  for (const l of lines) {
    if (l.words.length < 2) continue;
    const k = l.words.join("\u0001");
    if (seen.has(k)) repeated += 1;
    else {
      seen.add(k);
      out.push(l);
    }
  }
  return { lines: out, repeated };
}

/** Each item's uses at one place beside what any order of the same words gives, surest first. */
export function places(all: readonly Line[], where: Where, what: What, mode: SignMode): Places {
  const { lines, repeated } = where === "top" ? { lines: all.filter((l) => l.words.length > 0), repeated: 0 } : readLines(all);
  const stat = new Map<string, { chances: number; seen: number; expected: number }>();
  const at = (k: string) => {
    const s = stat.get(k) ?? { chances: 0, seen: 0, expected: 0 };
    stat.set(k, s);
    return s;
  };
  if (where === "top") {
    const pages = new Map<string, Line[]>();
    for (const l of lines) {
      const page = pages.get(l.page);
      if (page) page.push(l);
      else pages.set(l.page, [l]);
    }
    for (const page of pages.values()) {
      if (page.length < 2) continue;
      const total = page.reduce((n, l) => n + l.words.length, 0);
      const share = page[0]!.words.length / total;
      page.forEach((l, i) => {
        for (const w of l.words) {
          const k = keyOf(w, what, mode);
          if (k === null) continue;
          const s = at(k);
          s.chances += 1;
          s.expected += share;
          if (i === 0) s.seen += 1;
        }
      });
    }
  } else
    for (const l of lines) {
      const keys = l.words.map((w) => keyOf(w, what, mode));
      const n = new Map<string, number>();
      for (const k of keys) if (k !== null) n.set(k, (n.get(k) ?? 0) + 1);
      for (const [k, c] of n) {
        const s = at(k);
        s.chances += 1;
        s.expected += c / l.words.length;
      }
      const there = keys[where === "first" ? 0 : keys.length - 1];
      if (there != null) at(there).seen += 1;
    }
  const enough = [...stat.entries()].filter(([, s]) => s.chances >= MIN_CHANCES);
  // Lines differ in length, so the tries differ in chance; one shared chance
  // has the wider spread (Hoeffding 1956), which errs on the side of luck.
  const rows = enough.map(([item, s]) => {
    const q = Math.min(1, s.expected / s.chances);
    const tail = s.seen >= s.expected ? binomialTail(s.chances, q, s.seen) : binomialTail(s.chances, q, s.seen, true);
    return { item, ...s, p: Math.min(1, 2 * tail * enough.length) };
  });
  rows.sort((a, b) => a.p - b.p || Math.abs(b.seen - b.expected) - Math.abs(a.seen - a.expected) || (a.item < b.item ? -1 : 1));
  return { rows, compared: enough.length, lines: lines.length, repeated };
}

/** How long (in signs) words are at the start and the end of a line, beside the mean word of the same lines. */
export type Lengths = { lines: number; first: number; last: number; mean: number; firstZ: number; lastZ: number };

export function lengths(all: readonly Line[], mode: SignMode): Lengths | null {
  const { lines } = readLines(all);
  let first = 0, last = 0, mean = 0, spread = 0, n = 0;
  for (const l of lines) {
    const len = l.words.map((w) => signsOf(w, mode).length);
    const m = len.reduce((s, x) => s + x, 0) / len.length;
    first += len[0]!;
    last += len[len.length - 1]!;
    mean += m;
    spread += len.reduce((s, x) => s + (x - m) ** 2, 0) / len.length;
    n += 1;
  }
  if (n < 30 || spread === 0) return null;
  return { lines: n, first: first / n, last: last / n, mean: mean / n, firstZ: (first - mean) / Math.sqrt(spread), lastZ: (last - mean) / Math.sqrt(spread) };
}

/** Items past chance: at most one list in twenty shows any by luck. */
export const standsOut = (p: Places): Row[] => p.rows.filter((r) => r.p < 0.05);

/** A chance in words: `1 in 40`, or below a millionth, just that. */
export const chanceWords = (p: number): string => (p < 1e-6 ? "under 1 in a million" : `1 in ${Number((1 / p).toPrecision(2)).toLocaleString("en")}`);

/** What the list shows, in words. */
export function placesNote(p: Places, where: Where, what: What): string {
  const place = WHERE.find((w) => w.id === where)!.note;
  const things = what === "words" ? "words" : "signs";
  if (p.compared === 0) return `No ${things} are used often enough yet: each needs ${MIN_CHANCES} ${where === "top" ? "uses" : "lines"} or more.`;
  const n = standsOut(p).length;
  const again = p.repeated > 0 ? ` ${p.repeated.toLocaleString("en")} lines that repeat another word for word are counted once.` : "";
  const read = `${p.compared.toLocaleString("en")} ${things} were compared over ${p.lines.toLocaleString("en")} lines.${again}`;
  const against = where === "top" ? "the words of each text stood on its lines in any order" : "the words of each line stood in any order";
  if (n === 0) return `${read} None stands ${place} more or less often than if ${against}.`;
  return `${read} ${n === 1 ? "One stands" : `${n.toLocaleString("en")} stand`} ${place} more or less often than if ${against}. The chance given already allows for how many were compared.`;
}

/** Whether longer words begin lines and shorter ones end them, which wrapping does by itself. */
export function lengthNote(l: Lengths | null): string {
  if (l === null) return "";
  const n = (x: number) => x.toFixed(1);
  const head = `Words average ${n(l.mean)} signs; the first word of a line ${n(l.first)}, the last ${n(l.last)}.`;
  if (l.firstZ > 3 && l.lastZ < -2) return `${head} Long words beginning lines and short ones ending them is what wrapping does by itself, in any language: a word that does not fit moves down. Take a long word that begins lines, or a short one that ends them, as no evidence about the text.`;
  if (Math.abs(l.firstZ) > 3 || Math.abs(l.lastZ) > 3) return `${head} That is more than chance, and not the pattern that wrapping makes.`;
  return `${head} That is no more than chance.`;
}

export function placesTsv(p: Places, where: Where): string {
  return [`item\t${where === "top" ? "uses" : "lines_with_it"}\t${where}\texpected\tcorrected_p`, ...p.rows.map((r) => [r.item, r.chances, r.seen, r.expected.toFixed(2), r.p.toExponential(2)].join("\t"))].join("\n") + "\n";
}
