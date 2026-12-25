// A grid of signs, the way Kober and Ventris began on Linear B: which signs
// of an unread syllabary may share a consonant (a row) and which a vowel (a
// column), before any sign has a sound. Two things are counted:
//   - last signs that alternate after the same beginning (Kober): endings
//     change the vowel and keep the consonant, so these are a row;
//   - signs with the same signs after them: a column.
// Each is set against chance, since common signs meet often whatever they
// say: alternations against the signs' own totals, likeness against the same
// signs dealt out again at random. Pure, npm-tested.
//
// Measured where the answer is known (DECISIONS, "A grid of signs"): on
// 3,655 Linear B words 13 of 17 alternating pairs share a consonant (6% of
// all pairs do) and 67% of pairs in one column share a vowel (19% do);
// columns hold in Japanese kana (72 to 79%) and Swahili syllables (45%).
// Signs with the same signs *before* them were tried for rows and dropped:
// good in Japanese, no better than a guess in Linear B and Swahili.
import { hash32, seeded, shuffle } from "./chance.ts";
import { signsOf, type SignMode, type Word } from "./signs.ts";

/** Two signs, how strongly they go together, and why. */
export type Tie = {
  a: string;
  b: string;
  /** Standard deviations above chance (a column), or -log10 p (a row). */
  strength: number;
  /** The signs that follow both (`#` the word's end), or the pairs of words. */
  why: string[];
};

export type Grid = {
  /** Different words read and different signs in them; signs common enough to compare. */
  words: number;
  signs: number;
  compared: number;
  /** Ties that say "same consonant" and "same vowel", strongest first. */
  rowTies: Tie[];
  columnTies: Tie[];
  /** Signs grouped, largest first; a sign is in one group at most of each kind. */
  rows: string[][];
  columns: string[][];
};

/** A sign seen fewer times than this has too few neighbours to compare. */
export const MIN_USES = 20;
/** At most this many signs are compared, the commonest. */
const MAX_COMPARED = 120;
/** Following signs rarer than this many others are counted together. */
const MAX_FOLLOWING = 200;
/** At most this many different words are read, the commonest first. */
const MAX_WORDS = 5000;
/** How often the signs are dealt out again. */
const DEALS = 100;
/** Of the likenesses shown, at most this share is expected by luck. */
const FALSE_SHARE = 0.1;
/** An alternation this unlikely by the signs' own totals is kept. */
const ENDING_P = 0.01;

const wordsOf = (words: readonly Word[], mode: SignMode): string[][] => {
  const seen = new Map<string, string[]>();
  for (const w of [...words].sort((a, b) => b.count - a.count)) {
    if (seen.size >= MAX_WORDS) break;
    const s = signsOf(w.word, mode);
    if (s.length > 1) seen.set(s.join("\u0001"), s);
  }
  return [...seen.values()];
};

/** The chance of `c` or more shared among `n` when one sign has `a` and the other `b` (the hypergeometric tail). */
export function sharedByChance(n: number, a: number, b: number, c: number): number {
  // The first term from logs, each further one from the one before.
  const lf = (x: number): number => {
    let t = 0;
    for (let i = 2; i <= x; i++) t += Math.log(i);
    return t;
  };
  const lc = (x: number, y: number): number => lf(x) - lf(y) - lf(x - y);
  const from = Math.max(c, a + b - n, 0);
  const to = Math.min(a, b);
  if (from > to) return 0;
  let term = Math.exp(lc(a, from) + lc(n - a, b - from) - lc(n, b));
  let sum = 0;
  for (let x = from; x <= to; x++) {
    sum += term;
    term *= ((a - x) * (b - x)) / ((x + 1) * (n - a - b + x + 1));
  }
  return Math.min(1, sum);
}

/** Last signs that alternate after the same beginning of two signs or more, oftener than their totals explain. */
export function endingTies(list: readonly string[][], mode: SignMode): Tie[] {
  const join = mode === "pieces" ? "-" : "";
  const byStem = new Map<string, Set<string>>();
  for (const s of list) {
    if (s.length < 3) continue;
    const stem = s.slice(0, -1).join("\u0001");
    const ends = byStem.get(stem) ?? new Set<string>();
    ends.add(s[s.length - 1]!);
    byStem.set(stem, ends);
  }
  const total = new Map<string, number>();
  const together = new Map<string, { a: string; b: string; stems: string[] }>();
  let n = 0;
  for (const [stem, set] of byStem) {
    if (set.size < 2) continue;
    n += 1;
    const ends = [...set].sort();
    ends.forEach((a, i) => {
      total.set(a, (total.get(a) ?? 0) + 1);
      for (const b of ends.slice(i + 1)) {
        const k = `${a}\u0001${b}`;
        const t = together.get(k) ?? { a, b, stems: [] };
        t.stems.push(stem.replaceAll("\u0001", join));
        together.set(k, t);
      }
    });
  }
  const ties: Tie[] = [];
  for (const { a, b, stems } of together.values()) {
    if (stems.length < 2) continue;
    const p = sharedByChance(n, total.get(a)!, total.get(b)!, stems.length);
    if (p > ENDING_P) continue;
    ties.push({ a, b, strength: -Math.log10(Math.max(p, 1e-300)), why: stems.slice(0, 4).map((s) => `${s}${join}${a} ~ ${s}${join}${b}`) });
  }
  return ties.sort((x, y) => y.strength - x.strength);
}

/** Signs followed by the same signs, beyond what the same signs dealt out at random show. */
export function followingTies(list: readonly string[][], deals = DEALS): { ties: Tie[]; compared: number } {
  const uses = new Map<string, number>();
  for (const s of list) for (const x of s) uses.set(x, (uses.get(x) ?? 0) + 1);
  const all = [...uses.keys()].sort((a, b) => uses.get(b)! - uses.get(a)! || (a < b ? -1 : 1));
  const signs = all.filter((x) => uses.get(x)! >= MIN_USES).slice(0, MAX_COMPARED);
  const S = signs.length;
  if (S < 3) return { ties: [], compared: S };
  // What may follow: 0 is the word's end, the last number every rarer sign.
  const following = all.slice(0, MAX_FOLLOWING);
  const column = new Map(following.map((x, i) => [x, i + 1]));
  const row = new Map(signs.map((x, i) => [x, i]));
  const W = following.length + 2;
  const who: number[] = [];
  const beside: number[] = [];
  for (const s of list)
    s.forEach((x, i) => {
      const y = s[i + 1];
      who.push(row.get(x) ?? -1);
      beside.push(y === undefined ? 0 : (column.get(y) ?? W - 1));
    });
  const N = who.length;
  const col = new Float64Array(W);
  for (const y of beside) col[y]! += 1;
  const tot = signs.map((x) => uses.get(x)!);
  // Each sign as how far each neighbour's count beside it is from the count
  // its totals give (Pearson's residuals), compared by the angle. Pointwise
  // mutual information found a tenth as many right pairs on Linear B.
  const weigh = (next: readonly number[]): Float64Array => {
    const v = new Float64Array(S * W);
    for (let i = 0; i < N; i++) if (who[i]! >= 0) v[who[i]! * W + next[i]!]! += 1;
    for (let r = 0; r < S; r++) {
      let sq = 0;
      for (let c = 0; c < W; c++) {
        const k = r * W + c;
        const e = (tot[r]! * col[c]!) / N;
        const x = e === 0 ? 0 : (v[k]! - e) / Math.sqrt(e);
        v[k] = x;
        sq += x * x;
      }
      const len = Math.sqrt(sq) || 1;
      for (let c = 0; c < W; c++) v[r * W + c]! /= len;
    }
    return v;
  };
  const alike = (v: Float64Array): Float64Array => {
    const out = new Float64Array((S * (S - 1)) / 2);
    let at = 0;
    for (let i = 0; i < S; i++)
      for (let j = i + 1; j < S; j++) {
        let t = 0;
        for (let c = 0; c < W; c++) t += v[i * W + c]! * v[j * W + c]!;
        out[at++] = t;
      }
    return out;
  };
  const vectors = weigh(beside);
  const real = alike(vectors);
  const random = seeded(hash32(`grid|${N}|${S}`));
  const deal = [...beside];
  const dealt: Float64Array[] = [];
  const mean = new Float64Array(real.length);
  const sd = new Float64Array(real.length);
  for (let d = 0; d < deals; d++) {
    shuffle(deal, random);
    const got = alike(weigh(deal));
    dealt.push(got);
    for (let i = 0; i < got.length; i++) mean[i]! += got[i]! / deals;
  }
  for (const got of dealt) for (let i = 0; i < got.length; i++) sd[i]! += (got[i]! - mean[i]!) ** 2 / (deals - 1);
  const score = (x: Float64Array, i: number): number => (sd[i]! <= 1e-12 ? 0 : (x[i]! - mean[i]!) / Math.sqrt(sd[i]!));
  // Thousands of pairs are looked at, so some stand out by luck. The line is
  // drawn as low as it can be while the deals, on average, put at most a
  // tenth as many pairs past it as the real words do.
  const desc = (x: number[]) => x.sort((p, q) => q - p);
  const scores = desc([...real.keys()].map((i) => score(real, i)));
  const luck = desc(dealt.flatMap((got) => [...got.keys()].map((i) => score(got, i)).filter((z) => z > 1)));
  let line = Infinity;
  let past = 0;
  for (let i = 0; i < scores.length && scores[i]! > 1; i++) {
    while (past < luck.length && luck[past]! >= scores[i]!) past += 1;
    if (past / deals <= FALSE_SHARE * (i + 1)) line = scores[i]!;
  }
  const ties: Tie[] = [];
  let at = 0;
  for (let i = 0; i < S; i++)
    for (let j = i + 1; j < S; j++, at++) {
      const strength = score(real, at);
      if (strength < line) continue;
      const why = following
        .map((x, c) => ({ x, w: vectors[i * W + c + 1]! * vectors[j * W + c + 1]! }))
        .concat({ x: "#", w: vectors[i * W]! * vectors[j * W]! })
        .filter((x) => x.w > 0)
        .sort((x, y) => y.w - x.w)
        .slice(0, 4)
        .map((x) => x.x);
      ties.push({ a: signs[i]!, b: signs[j]!, strength, why });
    }
  return { ties: ties.sort((x, y) => y.strength - x.strength), compared: S };
}

/** Groups from ties: the strongest first, two groups joined only when at
 * least half of all their pairs are tied, so one stray tie joins nothing. */
export function groups(ties: readonly Tie[]): string[][] {
  const tied = new Set(ties.map((t) => `${t.a}\u0001${t.b}`));
  const has = (a: string, b: string) => tied.has(`${a}\u0001${b}`) || tied.has(`${b}\u0001${a}`);
  const of = new Map<string, string[]>();
  for (const t of ties) {
    const x = of.get(t.a) ?? [t.a];
    const y = of.get(t.b) ?? [t.b];
    if (x === y) continue;
    const links = x.reduce((n, a) => n + y.filter((b) => has(a, b)).length, 0);
    if (links * 2 < x.length * y.length) continue;
    const both = [...x, ...y];
    for (const s of both) of.set(s, both);
  }
  return [...new Set(of.values())].filter((g) => g.length > 1).sort((a, b) => b.length - a.length || (a[0]! < b[0]! ? -1 : 1));
}

/** Everything the words say about which signs share a consonant or a vowel. */
export function signGrid(words: readonly Word[], mode: SignMode): Grid {
  const list = wordsOf(words, mode);
  const following = followingTies(list);
  const rowTies = endingTies(list, mode);
  return { words: list.length, signs: new Set(list.flat()).size, compared: following.compared, rowTies, columnTies: following.ties, rows: groups(rowTies), columns: groups(following.ties) };
}

/** Whether a grid means anything: a syllabary's signs are syllables. In an
 * alphabet the signs followed by the same signs are just its consonants. */
export const maySyllabary = (signs: number, mode: SignMode): boolean => mode === "pieces" || signs > 45;

/** The grid laid out: a line per row group and one for signs in no row; a
 * column per column group and one for signs in no column. */
export function laidOut(g: Grid): { cells: string[][][]; rows: number; columns: number } {
  const row = new Map(g.rows.flatMap((r, i) => r.map((s) => [s, i] as const)));
  const column = new Map(g.columns.flatMap((c, i) => c.map((s) => [s, i] as const)));
  const cells = Array.from({ length: g.rows.length + 1 }, () => Array.from({ length: g.columns.length + 1 }, () => [] as string[]));
  for (const s of new Set([...row.keys(), ...column.keys()])) cells[row.get(s) ?? g.rows.length]![column.get(s) ?? g.columns.length]!.push(s);
  return { cells, rows: g.rows.length, columns: g.columns.length };
}

/** The grid in words, with how far to trust it. */
export function gridNote(g: Grid): string {
  if (g.rows.length === 0 && g.columns.length === 0) return `Nothing stands out from chance yet in ${g.words.toLocaleString("en")} different words. A grid needs a few hundred words at least, and signs used ${MIN_USES} times or more (${g.compared} so far).`;
  const rows =
    g.rowTies.length === 0
      ? "No endings alternate more than chance, so there are no rows yet: rows need words that change their endings."
      : `${g.rowTies.length} ${g.rowTies.length === 1 ? "pair" : "pairs"} of endings alternate more than chance${g.rowTies.length < 5 ? ", which is so few that they may all be luck" : ", one or two of them by luck"}.`;
  const columns = g.columnTies.length > 0 && g.columnTies.length < 10 ? ` Only ${g.columnTies.length} ${g.columnTies.length === 1 ? "pair" : "pairs"} of signs ${g.columnTies.length === 1 ? "is" : "are"} followed alike, too few to trust the columns.` : "";
  return `Each line gathers signs that may share a consonant, because they alternate at the end of the same words. Each column gathers signs that may share a vowel, because the same signs follow them. ${rows}${columns} Nothing here gives a sign its sound. Where the answer is known, in Linear B, 13 of 17 such pairs of endings share a consonant and about two in three pairs in a column share a vowel, so expect mistakes and treat it as a place to start.`;
}

export function gridTsv(g: Grid): string {
  const { cells } = laidOut(g);
  const head = ["", ...g.columns.map((_, i) => `vowel ${i + 1}`), "no column"];
  return [head, ...cells.map((r, i) => [i < g.rows.length ? `consonant ${i + 1}` : "no row", ...r.map((c) => c.join(" "))])].map((r) => r.join("\t")).join("\n") + "\n";
}
