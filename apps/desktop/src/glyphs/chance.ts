// What chance alone would give (the Signs and Readings panels). A number
// read off a small corpus means little by itself: the fewer the signs, the
// lower the entropy looks, whatever they record. So the script's own signs
// are dealt out again at random over words of the same lengths, many times,
// and the real order is set beside those. Also Sukhotin's algorithm, which
// parts vowels from consonants in an alphabet nobody can read. Pure,
// npm-tested.
import { signsOf, type SignMode, type Word } from "./signs.ts";

/** A small seeded generator (mulberry32), so a result reads the same twice. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a, for seeds and for telling two tests apart. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Shuffle `a[from..to)` in place (Fisher and Yates). */
export function shuffle<T>(a: T[], random: () => number, from = 0, to = a.length): void {
  for (let i = to - 1; i > from; i--) {
    const j = from + Math.floor(random() * (i - from + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
}

export type Chance = {
  /** Different words read, each once (a repeated word would look like order by itself). */
  words: number;
  signs: number;
  /** Bits for the next sign given the one before: as written, and over the shuffles. */
  real: number;
  mean: number;
  sd: number;
  trials: number;
  /** Shuffles whose signs were at least as ordered as the real ones. */
  asOrdered: number;
};

/** At most this many different words are shuffled, the commonest first. */
const MAX_WORDS = 5000;
/** Fewer running signs than this, and nothing is said. */
export const MIN_SIGNS = 50;

/** The order of signs inside words against the same signs dealt out at random. Null when there is too little to shuffle. */
export function againstChance(words: readonly Word[], mode: SignMode, trials = 200): Chance | null {
  const types = new Map<string, { signs: string[]; count: number }>();
  for (const w of words) {
    const s = signsOf(w.word, mode);
    if (s.length === 0) continue;
    const k = s.join("\u0001");
    const t = types.get(k);
    if (t) t.count += w.count;
    else types.set(k, { signs: s, count: w.count });
  }
  const list = [...types.values()].sort((a, b) => b.count - a.count).slice(0, MAX_WORDS).map((t) => t.signs);
  const pool = list.flat();
  if (pool.length < MIN_SIGNS || new Set(pool).size < 2) return null;
  // The conditional entropy of the next sign, as `entropy` counts it (a word's
  // edges as one more sign), over sign numbers so that hundreds of deals of a
  // whole corpus take no time.
  const number = new Map([...new Set(pool)].map((x, i) => [x, i + 1]));
  const n = number.size + 1;
  const pairs = new Map<number, number>();
  const left = (deal: readonly number[]): number => {
    pairs.clear();
    const first = new Float64Array(n);
    let total = 0;
    let at = 0;
    for (const s of list) {
      let prev = 0;
      for (let i = 0; i <= s.length; i++) {
        const next = i === s.length ? 0 : deal[at++]!;
        const k = prev * n + next;
        pairs.set(k, (pairs.get(k) ?? 0) + 1);
        first[prev]! += 1;
        total += 1;
        prev = next;
      }
    }
    let bits = 0;
    for (const c of pairs.values()) bits -= c * Math.log2(c);
    for (const c of first) if (c > 0) bits += c * Math.log2(c);
    return bits / total;
  };
  const real0 = pool.map((x) => number.get(x)!);
  const real = left(real0);
  const random = seeded(hash32(`${mode}|${pool.length}`));
  const got: number[] = [];
  const deal = [...real0];
  for (let i = 0; i < trials; i++) {
    shuffle(deal, random);
    got.push(left(deal));
  }
  const mean = got.reduce((s, x) => s + x, 0) / trials;
  const sd = Math.sqrt(got.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, trials - 1));
  return { words: list.length, signs: pool.length, real, mean, sd, trials, asOrdered: got.filter((x) => x <= real + 1e-12).length };
}

/** The comparison in words, with what it does not show. */
export function chanceNote(c: Chance | null): string {
  if (c === null) return `Too few signs to set against chance yet (${MIN_SIGNS} or more are needed).`;
  const head = `Taking each of the ${c.words.toLocaleString("en")} different words once, knowing the sign before leaves ${c.real.toFixed(2)} bits to guess. The same signs dealt out at random over words of the same lengths leave ${c.mean.toFixed(2)} on average`;
  if (c.asOrdered / c.trials > 0.05) return `${head}, and ${c.asOrdered} of ${c.trials} random deals were as ordered as the real words. So far the order of signs inside words cannot be told from chance.`;
  const none = c.asOrdered === 0 ? `none of ${c.trials} random deals was` : `only ${c.asOrdered} of ${c.trials} random deals ${c.asOrdered === 1 ? "was" : "were"}`;
  return `${head}, and ${none} as ordered as the real words. The order is not chance. That alone does not make it language: heraldry, tallies and invented text have order too.`;
}

export type Sukhotin = { vowels: string[]; consonants: string[] };

/** Sukhotin's algorithm: vowels and consonants tend to alternate, so the sign
 * most often beside others is taken for a vowel, its neighbours weigh less,
 * and so on until no sign is left that stands beside consonants more than
 * vowels. Each different word is read once; signs seen fewer than `min`
 * times are left out. For alphabets only. */
export function sukhotin(words: readonly Word[], mode: SignMode, min = 3): Sukhotin {
  const beside = new Map<string, Map<string, number>>();
  const uses = new Map<string, number>();
  const add = (a: string, b: string) => {
    const row = beside.get(a) ?? new Map<string, number>();
    row.set(b, (row.get(b) ?? 0) + 1);
    beside.set(a, row);
  };
  for (const w of new Set(words.map((x) => signsOf(x.word, mode).join("\u0001")))) {
    if (w === "") continue;
    const s = w.split("\u0001");
    for (const x of s) uses.set(x, (uses.get(x) ?? 0) + 1);
    for (let i = 0; i + 1 < s.length; i++) {
      // A doubled sign says nothing about alternation.
      if (s[i] === s[i + 1]) continue;
      add(s[i]!, s[i + 1]!);
      add(s[i + 1]!, s[i]!);
    }
  }
  const signs = [...uses.entries()].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([s]) => s);
  const sum = new Map(signs.map((s) => [s, [...(beside.get(s) ?? new Map<string, number>()).entries()].reduce((t, [o, n]) => t + ((uses.get(o) ?? 0) >= min ? n : 0), 0)]));
  const vowels: string[] = [];
  const open = new Set(signs);
  for (;;) {
    let best: string | null = null;
    for (const s of open) if (sum.get(s)! > 0 && (best === null || sum.get(s)! > sum.get(best)!)) best = s;
    if (best === null) break;
    vowels.push(best);
    open.delete(best);
    for (const s of open) sum.set(s, sum.get(s)! - 2 * (beside.get(s)?.get(best) ?? 0));
  }
  return { vowels, consonants: signs.filter((s) => open.has(s)) };
}

/** What Sukhotin's split says, or why it says nothing for this script. */
export function sukhotinNote(s: Sukhotin, signs: number): string {
  if (signs > 45) return "This script has more signs than an alphabet, so its signs are not likely to be single vowels and consonants.";
  if (s.vowels.length === 0 || s.consonants.length === 0) return "Too few words yet to part vowels from consonants.";
  return "Vowels and consonants tend to alternate, and Sukhotin's algorithm (1962) uses only that to part them, without reading a word. In a real alphabet expect a mistake or two, mostly in rare signs. In an abjad, a syllabary or a cipher that hides vowels, the split means nothing.";
}
