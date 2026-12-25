// Which word means "total"? Accounts give themselves away: at the end of a
// list stands a word whose number is the sum of the numbers before it. That
// is how Linear A's KU-RO was read, in a language nobody knows. Here every
// word is asked how often its number is such a sum, and that is set against
// how often it would be by luck. Pure, npm-tested.
import { forms } from "../gloss/tokenizer.ts";
import { seeded, shuffle } from "./chance.ts";
import { chanceWords } from "./lines.ts";

export type Written = { text: string; segment: string; content: string };
/** Where the numbers of a total stand: before it, or after it. */
export type Side = "before" | "after";

/** One number of a text: its value (null when broken or unsure), the words right before and right after it, and every word it may belong to. */
export type Entry = { value: number | null; before: string | null; after: string | null; words: string[]; segment: string };
export type Account = { text: string; entries: Entry[] };

/** One use of a word with a number of its own. */
export type Use = {
  text: string;
  segment: string;
  stated: number;
  /** The sum it equals, else the nearest one, and how many numbers that adds up. */
  sum: number;
  added: number;
  hit: boolean;
  /** The chance of a sum here by luck. */
  luck: number;
};
export type Total = {
  word: string;
  uses: Use[];
  hits: number;
  expected: number;
  /** Times the number of words compared. */
  p: number;
};
export type Totals = { rows: Total[]; compared: number; accounts: number; numbers: number; broken: number };

/** Fewer uses with a testable number than this, and a word is not compared. */
export const MIN_USES = 3;
const DEALS = 200;
/** A sum of two numbers is too easy to meet by luck (Sumerian rations: 3 + 2 = 5). */
export const MIN_ADDED = 3;
/** A total adds up at most this many numbers. */
const MAX_ADDED = 100;
/** Leiden brackets and a question mark: the number is broken or a guess. */
const OPEN = /[[\]?\u2e22-\u2e25]/u;
const EPSILON = 1e-6;

const AEGEAN_ONE = 0x10107;
/** A token as a number: digits, a decimal, a fraction (½, 1/2) or Aegean numerals. */
export function numberOf(token: string): number | null {
  const chars = [...token];
  if (chars.length > 0 && chars.every((c) => c.codePointAt(0)! >= AEGEAN_ONE && c.codePointAt(0)! <= 0x10133)) {
    // Nine units, nine tens, and so on up to ten thousands, written side by side.
    return chars.reduce((n, c) => {
      const at = c.codePointAt(0)! - AEGEAN_ONE;
      return n + ((at % 9) + 1) * 10 ** Math.floor(at / 9);
    }, 0);
  }
  const s = token.replace(/(\p{Nd})(?=[\u00bc-\u00be\u2150-\u215e])/u, "$1 ").normalize("NFKC").replace(/\u2044/gu, "/");
  const m = /^(?:(\d+(?:\.\d+)?)|(?:(\d+) )?(\d+)\/(\d+))$/u.exec(s);
  if (m === null) return null;
  if (m[1] !== undefined) return Number(m[1]);
  return Number(m[4]) === 0 ? null : Number(m[2] ?? 0) + Number(m[3]) / Number(m[4]);
}

/** Each text as its numbers in order. A bracket or a question mark at a number leaves its value open. */
export function accounts(lines: readonly Written[]): Account[] {
  const texts = new Map<string, { entries: Entry[]; waiting: string[] }>();
  for (const l of lines) {
    const t = texts.get(l.text) ?? { entries: [], waiting: [] };
    texts.set(l.text, t);
    // Words at the end of the line above wait for a number that opens this one.
    const waiting = t.waiting;
    let words: string[] = [];
    let last: Entry | null = null;
    for (const chunk of l.content.normalize("NFC").split(/\s+/u)) {
      if (chunk === "") continue;
      // An underdot marks a doubtful reading, which is still a reading.
      const bare = chunk.replace(/\u0323/gu, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      const value = numberOf(bare);
      if (value !== null) {
        const open = OPEN.test(chunk);
        // A fraction right after a whole number belongs to it: 12 ½.
        if (last?.value != null && words.length === 0 && value > 0 && value < 1 && !open) last.value += value;
        else {
          const own: string[] = last === null && words.length === 0 ? waiting : words;
          t.entries.push((last = { value: open ? null : value, before: words[words.length - 1] ?? null, after: null, words: own, segment: l.segment }));
        }
        words = [];
        continue;
      }
      const found = forms(chunk);
      if (found.length > 0) {
        if (last !== null && words.length === 0) last.after = found[0]!;
        words.push(...found);
      }
      // A bracket standing alone after a number breaks it as well.
      else if (last !== null && words.length === 0 && OPEN.test(chunk)) last.value = null;
    }
    t.waiting = words;
  }
  return [...texts].filter(([, t]) => t.entries.length > 0).map(([text, t]) => ({ text, entries: t.entries }));
}

/** The list a number could sum up: from the last use of the same word (or the text's edge) to the number. */
type Span = { at: number; from: number; to: number };

/** The sums a number could be: every number of its list, or those with its own unit before or after them. A broken number leaves a sum unknown. */
function sumsOf(values: readonly (number | null)[], entries: readonly Entry[], s: Span, visit: (sum: number, added: number) => void): void {
  const own = entries[s.at]!;
  for (const by of ["all", "before", "after"] as const) {
    const unit = by === "all" ? null : own[by];
    if (by !== "all" && unit === null) continue;
    let sum = 0;
    let added = 0;
    for (let j = s.from; j < s.to; j++) {
      if (unit !== null && entries[j]![by as "before" | "after"] !== unit) continue;
      const v = values[j]!;
      if (v === null) {
        added = 0;
        break;
      }
      sum += v;
      added += 1;
    }
    if (added >= MIN_ADDED) visit(sum, added);
  }
}

const same = (a: number, b: number): boolean => Math.abs(a - b) < EPSILON;

/** The chance of `hits` or more when each try has a chance of its own. */
export function mixedTail(chances: readonly number[], hits: number): number {
  let dist = [1];
  for (const q of chances) dist = Array.from({ length: dist.length + 1 }, (_, k) => (dist[k] ?? 0) * (1 - q) + (k > 0 ? dist[k - 1]! * q : 0));
  return Math.min(1, dist.slice(hits).reduce((s, x) => s + x, 0));
}

/** Every word whose numbers can be checked, the surest total first. */
export function totals(lines: readonly Written[], side: Side): Totals {
  const all = accounts(lines);
  const byWord = new Map<string, Use[]>();
  const once = new Set<string>();
  let numbers = 0;
  let broken = 0;
  for (const a of all) {
    const values = a.entries.map((e) => e.value);
    numbers += values.length;
    broken += values.filter((v) => v === null).length;
    // The list each use of each word closes (or opens). It runs from the last
    // use of the word; several uses in a row, one for each kind of goods, all
    // sum up the same list.
    const spans: (Span & { words: string[] })[] = [];
    const before = side === "before";
    const seen = new Map<string, { from: number; to: number; last: number }>();
    const order = a.entries.map((_, i) => i);
    if (!before) order.reverse();
    for (const at of order) {
      const lists = new Map<string, Span & { words: string[] }>();
      for (const w of new Set(a.entries[at]!.words)) {
        const u = seen.get(w);
        const l =
          u !== undefined && Math.abs(u.last - at) === 1
            ? { from: u.from, to: u.to }
            : before
              ? { from: u === undefined ? 0 : u.last + 1, to: at }
              : { from: at + 1, to: u === undefined ? values.length : u.last };
        seen.set(w, { ...l, last: at });
        const k = `${l.from} ${l.to}`;
        const known = lists.get(k);
        if (known) known.words.push(w);
        else lists.set(k, { at, ...l, words: [w] });
      }
      if ((values[at] ?? 0) <= 0) continue;
      for (const s of lists.values()) if (s.to - s.from >= MIN_ADDED && s.to - s.from <= MAX_ADDED) spans.push(s);
    }
    if (spans.length === 0) continue;
    // Two chances of luck, the larger one kept. First, the text's own numbers
    // dealt out over its places again.
    const read = values.flatMap((v, i) => (v === null ? [] : [i]));
    const lucky = new Array<number>(spans.length).fill(1);
    const random = seeded(values.length * 7919 + read.length);
    for (let d = 0; d < DEALS; d++) {
      const pool = read.map((i) => values[i]!);
      shuffle(pool, random);
      const dealt = [...values];
      read.forEach((i, k) => (dealt[i] = pool[k]!));
      spans.forEach((s, k) => {
        let hit = false;
        sumsOf(dealt, a.entries, s, (sum) => (hit ||= same(sum, dealt[s.at]!)));
        if (hit) lucky[k]! += 1;
      });
    }
    spans.forEach((s, k) => {
      const stated = values[s.at]!;
      // Second, any number from half to twice as large in this one's place.
      const near = new Set<number>();
      const sums: { sum: number; added: number }[] = [];
      sumsOf(values, a.entries, s, (sum, added) => {
        sums.push({ sum, added });
        if (sum >= stated / 2 - EPSILON && sum <= stated * 2 + EPSILON) near.add(Math.round(sum * 1e4));
      });
      if (sums.length === 0) return;
      const best = sums.reduce((x, y) => (Math.abs(y.sum - stated) < Math.abs(x.sum - stated) - EPSILON ? y : x));
      const room = Math.floor(stated * 2) - Math.ceil(stated / 2) + 1;
      const luck = Math.min(1, Math.max(lucky[k]! / (DEALS + 1), near.size / Math.max(1, room)));
      // The same list with the same total is one piece of evidence, however
      // often it is written: rations come in standard sizes, and 3 + 2 = 5 on
      // a hundred tablets is one sum.
      const list = [...values.slice(s.from, s.to)].sort().join("+") + "=" + stated;
      for (const w of s.words) {
        const id = `${w}\u0001${list}`;
        if (once.has(id)) continue;
        once.add(id);
        const uses = byWord.get(w) ?? [];
        uses.push({ text: a.text, segment: a.entries[s.at]!.segment, stated, ...best, hit: same(best.sum, stated), luck });
        byWord.set(w, uses);
      }
    });
  }
  const enough = [...byWord].filter(([, u]) => u.length >= MIN_USES);
  const rows = enough.map(([word, uses]) => {
    const hits = uses.filter((u) => u.hit).length;
    return { word, uses, hits, expected: uses.reduce((n, u) => n + u.luck, 0), p: Math.min(1, mixedTail(uses.map((u) => u.luck), hits) * enough.length) };
  });
  rows.sort((a, b) => a.p - b.p || b.hits - b.expected - (a.hits - a.expected) || (a.word < b.word ? -1 : 1));
  return { rows, compared: enough.length, accounts: all.length, numbers, broken };
}

/** Words past chance: at most one list in twenty shows any by luck. */
export const mayTotal = (t: Totals): Total[] => t.rows.filter((r) => r.p < 0.05);

const n = (x: number): string => x.toLocaleString("en", { maximumFractionDigits: 3 });

/** What the list shows, in words. */
export function totalsNote(t: Totals, side: Side): string {
  if (t.numbers === 0) return "No numbers on this track yet. wugs reads digits (12), fractions (½ or 1/2) and Aegean numerals (𐄑𐄈).";
  const broken = t.broken === 0 ? "" : `, ${n(t.broken)} of them broken or unsure`;
  const read = `${n(t.numbers)} numbers in ${n(t.accounts)} ${t.accounts === 1 ? "text" : "texts"}${broken}.`;
  if (t.compared === 0) return `${read} No word can be checked yet: each needs ${MIN_USES} different lists of ${MIN_ADDED} numbers or more, none of them broken.`;
  const words = `${n(t.compared)} ${t.compared === 1 ? "word" : "words"} could be checked.`;
  const found = mayTotal(t);
  const where = side === "before" ? "before" : "after";
  if (found.length === 0) return `${read} ${words} None has a number that is the sum of the list ${where} it more often than luck gives. With few unbroken lists a real total can be missed.`;
  return `${read} ${words} ${found.length === 1 ? `«${found[0]!.word}» has` : `${n(found.length)} words have`} a number that is the sum of the list ${where} it more often than luck gives. The chance given already allows for how many were compared.`;
}

/** One use in words: 54 = the sum of 8 numbers, or how far off. */
export function useLine(u: Use): string {
  if (u.hit) return `${n(u.stated)} is the sum of ${u.added} numbers`;
  const off = u.stated - u.sum;
  return `${n(u.stated)} written, ${u.added} numbers add up to ${n(u.sum)} (${n(Math.abs(off))} ${off > 0 ? "more" : "less"} written)`;
}

export function totalsTsv(t: Totals): string {
  return ["word\tlists\tsums\texpected\tcorrected_p", ...t.rows.map((r) => [r.word, r.uses.length, r.hits, r.expected.toFixed(2), r.p.toExponential(2)].join("\t"))].join("\n") + "\n";
}

export { chanceWords };
