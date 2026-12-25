// A reading against the grid of signs: evidence that needs no word list and
// no guess at the language. The grid (./grid.ts) says, from the text alone,
// which signs may share a vowel and which a consonant. A right reading of a
// syllabary gives such signs the same vowel or consonant oftener than the
// same values dealt out at random do. Pure, npm-tested. Measured in
// DECISIONS, "A reading is also held against the grid".
import { signGrid, maySyllabary, type Tie } from "./grid.ts";
import { hash32, seeded, shuffle } from "./chance.ts";
import { afterTries, chanceOf, FEW_WORDS, pct, testId, type Setup } from "./readings.ts";
import { signsOf, type SignMode, type Word } from "./signs.ts";

/** A syllable's consonant ("" for none) and vowel, or null when a value is no such syllable (`ra2` reads as `ra`). */
export function syllable(value: string): { consonant: string; vowel: string } | null {
  const b = value.normalize("NFD").replace(/[\p{M}\p{N}\p{P}\p{S}]/gu, "").toLowerCase();
  const m = /^([^aeiouæœøəɛɔɪʊʌɑɒɐɨʉɯɤɘɵɜɞɶαεηιουω]*)([aeiouæœøəɛɔɪʊʌɑɒɐɨʉɯɤɘɵɜɞɶαεηιουω]+)$/u.exec(b);
  return m === null ? null : { consonant: m[1]!, vowel: m[2]! };
}

export type Doubt = { sign: string; value: string; agree: number; ties: number };
export type Fit = {
  /** Pairs the grid ties whose signs both have a syllable for a value, and how many of them agree. */
  vowels: { agree: number; of: number };
  consonants: { agree: number; of: number };
  /** Signs that disagree with most of the signs they are tied to, worst first. */
  doubts: Doubt[];
  trials: number;
  /** What the deals agree on average (the kinder and the harder deal), and the chances. */
  expected: number;
  expectedAlike: number;
  p: number;
  pAlike: number;
};

/** Signs dealt among this many of like frequency, as in ./readings.ts. */
const GROUP = 8;
/** A sign needs this many ties before it can be doubted. */
const MIN_TIES = 4;

/** Null when the script is no syllabary, or the grid ties no two signs that have values. */
export function gridFit(words: readonly Word[], mode: SignMode, values: ReadonlyMap<string, string>, trials: number): Fit | null {
  const uses = new Map<string, number>();
  for (const w of words) for (const x of signsOf(w.word, mode)) uses.set(x, (uses.get(x) ?? 0) + w.count);
  if (!maySyllabary(uses.size, mode)) return null;
  const grid = signGrid(words, mode);
  const signs = [...values.keys()].filter((x) => uses.has(x) && syllable(values.get(x)!) !== null).sort((a, b) => uses.get(b)! - uses.get(a)! || (a < b ? -1 : 1));
  const at = new Map(signs.map((x, i) => [x, i]));
  const both = (ties: readonly Tie[]) => ties.flatMap((t) => (at.has(t.a) && at.has(t.b) ? [[at.get(t.a)!, at.get(t.b)!] as const] : []));
  const columns = both(grid.columnTies);
  const rows = both(grid.rowTies);
  if (columns.length + rows.length === 0) return null;
  const real = signs.map((x) => syllable(values.get(x)!)!);
  const count = (v: readonly { consonant: string; vowel: string }[]) => {
    let vowel = 0;
    let consonant = 0;
    for (const [a, b] of columns) if (v[a]!.vowel === v[b]!.vowel) vowel += 1;
    for (const [a, b] of rows) if (v[a]!.consonant === v[b]!.consonant) consonant += 1;
    return { vowel, consonant, all: vowel + consonant };
  };
  const got = count(real);
  const random = seeded(hash32(`${signs.map((x) => `${x}=${values.get(x)}`).join("|")}|${columns.length}|${rows.length}`));
  const any: number[] = [];
  const alike: number[] = [];
  for (let i = 0; i < trials; i++) {
    const v = [...real];
    shuffle(v, random);
    any.push(count(v).all);
    const w = [...real];
    for (let j = 0; j < w.length; j += GROUP) {
      const end = w.length - (j + GROUP) < GROUP ? w.length : j + GROUP;
      shuffle(w, random, j, end);
      if (end === w.length) break;
    }
    alike.push(count(w).all);
  }
  const mean = (l: readonly number[]) => (l.length === 0 ? 0 : l.reduce((s, x) => s + x, 0) / l.length);
  const per = signs.map(() => ({ agree: 0, ties: 0 }));
  const tally = (pairs: readonly (readonly [number, number])[], same: (a: number, b: number) => boolean) => {
    for (const [a, b] of pairs)
      for (const x of [a, b]) {
        per[x]!.ties += 1;
        if (same(a, b)) per[x]!.agree += 1;
      }
  };
  tally(columns, (a, b) => real[a]!.vowel === real[b]!.vowel);
  tally(rows, (a, b) => real[a]!.consonant === real[b]!.consonant);
  const doubts = per
    .map((x, i) => ({ sign: signs[i]!, value: values.get(signs[i]!)!, ...x }))
    .filter((x) => x.ties >= MIN_TIES && x.agree * 3 < x.ties)
    .sort((a, b) => a.agree / a.ties - b.agree / b.ties || b.ties - a.ties || (a.sign < b.sign ? -1 : 1));
  return { vowels: { agree: got.vowel, of: columns.length }, consonants: { agree: got.consonant, of: rows.length }, doubts, trials, expected: mean(any), expectedAlike: mean(alike), p: chanceOf(any, got.all), pAlike: chanceOf(alike, got.all) };
}

/** The same test is the same words and values, whatever is set for the word test. */
export const gridTestId = (s: Setup): string => testId({ ...s, candidates: [], madeFrom: ["the grid of signs"], how: "exact", minSigns: 0 });

/** The result in words. */
export function fitLines(f: Fit | null, tried: number): { tone: "good" | "none" | "weak"; lines: string[] } {
  if (f === null) return { tone: "none", lines: ["The grid has nothing to say yet. It needs a script of syllables, a few hundred different words, and values such as ko or a for signs that the grid ties together. The Signs panel shows the grid."] };
  const agree = f.vowels.agree + f.consonants.agree;
  const of = f.vowels.of + f.consonants.of;
  const worst = Math.max(f.p, f.pAlike);
  const p = afterTries(worst, tried);
  const parts = [
    ...(f.vowels.of === 0 ? [] : [`${f.vowels.agree} of ${f.vowels.of} pairs the grid puts in one column have the same vowel`]),
    ...(f.consonants.of === 0 ? [] : [`${f.consonants.agree} of ${f.consonants.of} pairs it puts in one line have the same consonant`]),
  ];
  const lines = [`${parts.join("; ")}.`, `The same values dealt out at random agree on ${f.expected.toFixed(1)} of the ${of} on average, or ${f.expectedAlike.toFixed(1)} among signs about as common.`];
  const floor = worst <= 1 / (1 + f.trials) + 1e-12;
  const often = floor ? `None of the ${f.trials.toLocaleString("en")} random readings of either kind agreed this well` : `A random reading agrees this well ${pct(worst)}`;
  const tries = tried > 1 ? `, ${pct(p)} after counting the ${tried} different tests run in this project` : "";
  if (p <= 0.01) lines.push(`${often}${tries}. The values fit how the signs behave in the text, whatever the language. If you used the grid to choose them, this proves nothing: they fit because you made them fit.`);
  else if (p <= 0.05) lines.push(`${often}${tries}. That is a hint, not a result.`);
  else lines.push(`${often}${tries}. The grid is no evidence for this reading. That does not show it wrong: with three signs in ten right, this test misses it more often than not.`);
  if (of < FEW_WORDS) lines.push(`Only ${of} ${of === 1 ? "pair" : "pairs"} could be compared, too few to trust either way.`);
  if (agree > 0 && f.doubts.length > 0 && p <= 0.05) lines.push("The signs below disagree with most of the signs they are tied to, so look at their values first. In trials on Linear B with a fifth of the values wrong, about six in ten such signs were wrong; the others were not.");
  return { tone: p <= 0.01 ? "good" : p <= 0.05 ? "weak" : "none", lines };
}
