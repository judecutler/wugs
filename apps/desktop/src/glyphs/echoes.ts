// Do words echo their neighbours? In a language, a word is seldom followed by
// itself, for grammar puts unlike words side by side. Someone who fills a
// page by copying and altering the words just written leaves the opposite: the
// same word, or one a sign apart, close by. The question is asked of the
// Voynich manuscript above all. Here each word is set beside the one 1 to 10
// places on, and the one above it on the page, against the same words in any
// order. Pure, npm-tested. Measured in DECISIONS, "Words that echo".
import { seeded, shuffle } from "./chance.ts";
import type { Line } from "./lines.ts";
import { signsOf, type SignMode } from "./signs.ts";

export const PLACES = 10;
/** Words are only dealt out among this many around them, so a text that changes its subject makes no echo. */
const BLOCK = 100;
const DEALS = 100;
/** Fewer pairs of neighbours than this, and nothing is said. */
export const MIN_PAIRS = 300;

export type Kind = "same" | "near";
/** At one distance: pairs compared, pairs alike, the number any order gives, and how many standard deviations apart. */
export type Echo = { at: number; pairs: number; seen: number; expected: number; z: number };
export type Echoes = { words: number; blocks: number; same: Echo[]; near: Echo[]; above: Record<Kind, Echo> | null };

/** For each different word, those one sign away: a sign changed, added or left out. */
function oneApart(types: readonly string[][]): Set<number>[] {
  const holes = new Map<string, number[]>();
  const whole = new Map<string, number>();
  types.forEach((s, i) => whole.set(s.join("\u0001"), i));
  const near = types.map(() => new Set<number>());
  const link = (a: number, b: number) => {
    if (a === b) return;
    near[a]!.add(b);
    near[b]!.add(a);
  };
  types.forEach((s, i) => {
    // A single sign is one sign from every other: no likeness in that.
    if (s.length < 2) return;
    for (let k = 0; k < s.length; k++) {
      const rest = [...s.slice(0, k), ...s.slice(k + 1)];
      const shorter = whole.get(rest.join("\u0001"));
      if (shorter !== undefined && rest.length > 1) link(i, shorter);
      const key = `${k}\u0002${rest.join("\u0001")}`;
      const same = holes.get(key);
      if (same) {
        for (const j of same) link(i, j);
        same.push(i);
      } else holes.set(key, [i]);
    }
  });
  return near;
}

/** Every distance, against the same words dealt out again among the hundred around them. */
export function echoes(lines: readonly Line[], mode: SignMode): Echoes | null {
  const ids = new Map<string, number>();
  const types: string[][] = [];
  const pages = new Map<string, number[][]>();
  for (const l of lines) {
    const row: number[] = [];
    for (const w of l.words) {
      const s = signsOf(w, mode);
      if (s.length === 0) continue;
      const k = s.join("\u0001");
      let id = ids.get(k);
      if (id === undefined) {
        id = types.length;
        ids.set(k, id);
        types.push(s);
      }
      row.push(id);
    }
    if (row.length === 0) continue;
    const page = pages.get(l.page);
    if (page) page.push(row);
    else pages.set(l.page, [row]);
  }
  const near = oneApart(types);
  const blocks: number[][] = [];
  for (const page of pages.values()) {
    const words = page.flat();
    const parts = Math.max(1, Math.round(words.length / BLOCK));
    for (let i = 0; i < parts; i++) blocks.push(words.slice(Math.floor((i * words.length) / parts), Math.floor(((i + 1) * words.length) / parts)));
  }
  const pairs = new Array<number>(PLACES + 1).fill(0);
  for (const b of blocks) for (let d = 1; d <= PLACES; d++) pairs[d]! += Math.max(0, b.length - d);
  if (pairs[1]! < MIN_PAIRS) return null;
  const count = (all: readonly number[][]) => {
    const same = new Array<number>(PLACES + 1).fill(0);
    const close = new Array<number>(PLACES + 1).fill(0);
    for (const b of all)
      for (let i = 0; i < b.length; i++) {
        const mine = near[b[i]!]!;
        for (let d = 1; d <= PLACES && i + d < b.length; d++) {
          const other = b[i + d]!;
          if (other === b[i]) same[d]! += 1;
          else if (mine.has(other)) close[d]! += 1;
        }
      }
    return { same, near: close };
  };
  const real = count(blocks);
  const random = seeded(blocks.length * 7919 + types.length);
  const dealt = blocks.map((b) => [...b]);
  const sums = { same: pairs.map(() => [0, 0]), near: pairs.map(() => [0, 0]) };
  for (let t = 0; t < DEALS; t++) {
    for (const b of dealt) shuffle(b, random);
    const c = count(dealt);
    for (const kind of ["same", "near"] as const)
      c[kind].forEach((n, d) => {
        sums[kind][d]![0]! += n;
        sums[kind][d]![1]! += n * n;
      });
  }
  const row = (kind: Kind): Echo[] =>
    Array.from({ length: PLACES }, (_, i) => {
      const at = i + 1;
      const [sum, squares] = sums[kind][at] as [number, number];
      const expected = sum / DEALS;
      const sd = Math.sqrt(Math.max(1e-9, squares / DEALS - expected ** 2));
      // A spread of nothing (no two words alike) is no evidence of anything.
      return { at, pairs: pairs[at]!, seen: real[kind][at]!, expected, z: sd < 1e-3 ? 0 : (real[kind][at]! - expected) / Math.max(sd, 0.5) };
    });
  return { words: blocks.reduce((n, b) => n + b.length, 0), blocks: blocks.length, same: row("same"), near: row("near"), above: aboveOf(pages, near) };
}

/** The word above each word, against the other words of that same line. */
function aboveOf(pages: ReadonlyMap<string, number[][]>, near: readonly Set<number>[]): Record<Kind, Echo> | null {
  const tally = { same: { seen: 0, expected: 0, spread: 0 }, near: { seen: 0, expected: 0, spread: 0 } };
  let n = 0;
  for (const page of pages.values())
    for (let i = 1; i < page.length; i++) {
      const up = page[i - 1]!;
      const row = page[i]!;
      if (up.length < 3 || row.length < 3) continue;
      row.forEach((w, k) => {
        const over = up[Math.floor(((k + 0.5) / row.length) * up.length)]!;
        const alike = { same: (x: number) => x === w, near: (x: number) => near[w]!.has(x) };
        n += 1;
        for (const kind of ["same", "near"] as const) {
          const t = tally[kind];
          const q = up.filter(alike[kind]).length / up.length;
          if (alike[kind](over)) t.seen += 1;
          t.expected += q;
          t.spread += q * (1 - q);
        }
      });
    }
  if (n < MIN_PAIRS) return null;
  const echo = (t: { seen: number; expected: number; spread: number }): Echo => ({ at: 0, pairs: n, seen: t.seen, expected: t.expected, z: t.spread === 0 ? 0 : (t.seen - t.expected) / Math.max(0.5, Math.sqrt(t.spread)) });
  return { same: echo(tally.same), near: echo(tally.near) };
}

const times = (e: Echo): number => (e.expected === 0 ? 0 : e.seen / e.expected);
/** How often, beside any order: 0.03 as "0.03×". */
export const timesWords = (e: Echo): string => (e.expected < 0.5 ? "too few" : `${times(e) < 0.095 ? times(e).toFixed(2) : times(e).toFixed(1)}×`);

/** More, fewer, or no different from any order. */
export const leaning = (e: Echo): "more" | "fewer" | "even" => (e.expected < 0.5 && e.seen < 3 ? "even" : e.z > 3 ? "more" : e.z < -3 ? "fewer" : "even");

/** What it says about the text, in words. */
export function echoesNote(e: Echoes | null): string {
  if (e === null) return `Too little text yet: this needs ${MIN_PAIRS} words or more that follow another on the same page.`;
  const s = e.same[0]!;
  const near = e.near[0]!;
  const head = `A word is followed by itself ${s.seen.toLocaleString("en")} times, where any order of the same words gives ${s.expected.toFixed(1)}; by a word one sign apart ${near.seen.toLocaleString("en")} times, against ${near.expected.toFixed(1)}.`;
  const same = leaning(s);
  const close = leaning(near);
  if (same === "more" && close === "more") return `${head} Both are more than chance, which none of the 363 language samples wugs was measured on shows. A text made by copying and altering the words just written looks like this. So may lists, counting, songs and spells, so read the places before you decide.`;
  if (same === "more") return `${head} The same word stands beside itself more than chance, which none of the 363 language samples wugs was measured on shows. Lists, counting, songs and spells may do it.`;
  if (same === "fewer") return `${head} Words avoid standing beside themselves, as they do in nearly every language. That is what a language looks like here, but it does not prove one.`;
  if (s.expected < 5) return `${head} That is too few to say: no word is common enough to be expected beside itself.`;
  return `${head} The same word stands beside itself about as often as chance gives. Nearly every language has far fewer.`;
}

/** The line above, in words; empty when it says nothing. */
export function aboveNote(e: Echoes | null): string {
  if (e?.above == null) return "";
  const { same, near } = e.above;
  if (leaning(same) !== "more" && leaning(near) !== "more") return "The word above on the page is no more alike than the other words of that line.";
  return `The word right above is the same ${same.seen.toLocaleString("en")} times (any other place in that line gives ${same.expected.toFixed(1)}) and one sign apart ${near.seen.toLocaleString("en")} times (${near.expected.toFixed(1)}). Columns do this, as in lists and tables; in running text it can mean that the writer looked at the line above.`;
}

export function echoesTsv(e: Echoes): string {
  const rows = e.same.map((s, i) => [String(s.at), s, e.near[i]!] as const);
  const all = e.above === null ? rows : [...rows, ["above", e.above.same, e.above.near] as const];
  return ["places_on\tpairs\tsame\tsame_expected\tsame_z\tone_sign_apart\tone_sign_apart_expected\tone_sign_apart_z", ...all.map(([at, s, m]) => [at, s.pairs, s.seen, s.expected.toFixed(2), s.z.toFixed(2), m.seen, m.expected.toFixed(2), m.z.toFixed(2)].join("\t"))].join("\n") + "\n";
}
