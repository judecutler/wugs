// One sign or two? The first question about an unread script is how many
// signs it has, and that turns on pairs that may be two ways to write one.
// If a writer uses either freely, both stand beside the same signs. For each
// pair this weighs two accounts of the signs before and after them, drawn
// from one habit or from two, as a Bayes factor: being hard to tell apart is
// not enough, there must be uses enough to show they are alike. Pure,
// npm-tested. Measured in DECISIONS, "One sign or two".
import { lnGamma } from "../durations/logic.ts";
import { signsOf, type SignMode, type Word } from "./signs.ts";

/** Fewer uses in different words than this, and a sign is not compared. */
export const MIN_USES = 20;
/** At most this many signs are compared, the commonest. */
const MAX_SIGNS = 150;
const MAX_WORDS = 5000;
/** How firmly a sign is expected to have the script's usual neighbours until its own uses say otherwise. */
const PRIOR = 15;

export type SignPair = {
  a: string;
  b: string;
  usesA: number;
  usesB: number;
  /** log10 of how much likelier the neighbours are if the two are one sign. */
  weight: number;
};
export type Variants = { pairs: SignPair[]; compared: number; words: number };

/** Every pair of common signs, likeliest to be one sign first. Each different word counts once. */
export function signVariants(words: readonly Word[], mode: SignMode): Variants {
  const types = new Map<string, string[]>();
  for (const w of [...words].sort((x, y) => y.count - x.count)) {
    if (types.size >= MAX_WORDS) break;
    const s = signsOf(w.word, mode);
    if (s.length > 0) types.set(s.join("\u0001"), s);
  }
  const uses = new Map<string, number>();
  // Neighbours before are kept apart from neighbours after; `#` is the word's edge.
  const beside = new Map<string, Map<string, number>>();
  const usual = new Map<string, number>();
  let total = 0;
  for (const s of types.values())
    s.forEach((x, i) => {
      uses.set(x, (uses.get(x) ?? 0) + 1);
      total += 1;
      const own = beside.get(x) ?? new Map<string, number>();
      for (const k of [`<${s[i - 1] ?? "#"}`, `>${s[i + 1] ?? "#"}`]) {
        own.set(k, (own.get(k) ?? 0) + 1);
        usual.set(k, (usual.get(k) ?? 0) + 1);
      }
      beside.set(x, own);
    });
  const signs = [...uses.entries()].filter(([, n]) => n >= MIN_USES).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1)).slice(0, MAX_SIGNS).map(([s]) => s);
  const pairs: SignPair[] = [];
  const side = (n: number) => lnGamma(PRIOR + n) - lnGamma(PRIOR);
  signs.forEach((a, i) => {
    const na = uses.get(a)!;
    const mine = beside.get(a)!;
    for (const b of signs.slice(i + 1)) {
      const nb = uses.get(b)!;
      const theirs = beside.get(b)!;
      // Dirichlet-multinomial, one draw against two; neighbours only one has cancel out.
      let ln = 2 * (side(na) + side(nb) - side(na + nb));
      for (const [k, c] of mine) {
        const d = theirs.get(k);
        if (d === undefined) continue;
        const p = (PRIOR * usual.get(k)!) / total;
        ln += lnGamma(p + c + d) + lnGamma(p) - lnGamma(p + c) - lnGamma(p + d);
      }
      pairs.push({ a, b, usesA: na, usesB: nb, weight: ln / Math.LN10 });
    }
  });
  return { pairs: pairs.sort((x, y) => y.weight - x.weight), compared: signs.length, words: types.size };
}

/** Ten to one for one sign, or against. */
export const mayBeOne = (p: SignPair): boolean => p.weight >= 1;

/** One pair in words. */
export function pairWords(p: SignPair): string {
  const times = (w: number) => (w >= 6 ? "over a million times" : `about ${Number((10 ** w).toPrecision(1)).toLocaleString("en")} times`);
  if (p.weight >= 1) return `${p.a} and ${p.b} stand beside the same signs: ${times(p.weight)} likelier if they are one sign, or two used alike, than if they go their own ways.`;
  if (p.weight <= -1) return `${p.a} and ${p.b} keep different company: ${times(-p.weight)} likelier if they are two signs, or one sign written differently by its place in the word.`;
  return `${p.a} and ${p.b} cannot be told either way yet: more words are needed.`;
}

export function variantsNote(v: Variants): string {
  if (v.compared < 2) return `No two signs are used in ${MIN_USES} different words yet, too few to compare.`;
  const n = v.pairs.filter(mayBeOne).length;
  const head = `${v.compared} signs were compared, in ${v.words.toLocaleString("en")} different words. `;
  const tail = " This finds signs a writer swaps freely. It mostly misses one that changes shape by its place in the word, as Greek σ and ς do. Compare the shapes on the page before joining any two.";
  if (n === 0) return `${head}No pair looks like one sign written two ways.${tail}`;
  return `${head}${n} ${n === 1 ? "pair stands" : "pairs stand"} beside the same signs, so ${n === 1 ? "it" : "each"} may be one sign written two ways, or two signs used alike. Syllabaries have such pairs anyway: Linear B shows 10 among 65 signs, and none is known to be one sign.${tail}`;
}

export function variantsTsv(v: Variants): string {
  return ["sign_a\tsign_b\tuses_a\tuses_b\tlog10_bayes_factor_one_sign", ...v.pairs.map((p) => [p.a, p.b, p.usesA, p.usesB, p.weight.toFixed(2)].join("\t"))].join("\n") + "\n";
}
