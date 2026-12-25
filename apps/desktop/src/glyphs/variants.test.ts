import { test } from "node:test";
import assert from "node:assert/strict";
import { mayBeOne, pairWords, signVariants, variantsNote, variantsTsv } from "./variants.ts";
import { seeded } from "./chance.ts";

/** Words of an invented alphabet whose letters keep different company. */
function invented(n: number): string[] {
  const r = seeded(11);
  const pick = (s: string) => s[Math.floor(r() * s.length)]!;
  const after: Record<string, string> = { p: "aio", t: "aeu", k: "ou", m: "ae", n: "iu", s: "ptk", r: "aeiou", l: "eo" };
  const next: Record<string, string> = { a: "nrs", e: "lmt", i: "ksn", o: "rmp", u: "tls" };
  const out = new Set<string>();
  while (out.size < n) {
    let w = pick("ptkmnsrl");
    for (let i = 0; i < 3 + Math.floor(r() * 4); i++) w += pick(after[w.at(-1)!] ?? next[w.at(-1)!]!);
    out.add(w);
  }
  return [...out];
}
const words = invented(900);
const counted = (l: readonly string[]) => l.map((word) => ({ word, count: 1 }));

test("different letters are told apart", () => {
  const v = signVariants(counted(words), "letters");
  assert.equal(v.compared, 13);
  assert.deepEqual(v.pairs.filter(mayBeOne), []);
  assert.match(variantsNote(v), /No pair looks like one sign written two ways/u);
  assert.match(pairWords(v.pairs.at(-1)!), /keep different company: over a million times likelier if they are two signs/u);
});

test("a letter written two ways at will is found, whichever letter it is", () => {
  for (const letter of ["t", "a", "k", "l"]) {
    const r = seeded(letter.charCodeAt(0));
    const v = signVariants(counted(words.map((w) => [...w].map((x) => (x === letter && r() < 0.4 ? "ø" : x)).join(""))), "letters");
    const [top] = v.pairs;
    assert.deepEqual([top!.a, top!.b].sort(), [letter, "ø"].sort());
    assert.ok(top!.weight > 3, `${letter}: ${top!.weight}`);
    assert.equal(v.pairs.filter(mayBeOne).length, 1);
    assert.match(variantsNote(v), /1 pair stands beside the same signs, so it may be/u);
  }
});

test("a repeated word is one piece of evidence, and rare signs are not compared", () => {
  const once = signVariants(counted(words), "letters");
  const often = signVariants(words.map((word) => ({ word, count: 50 })), "letters");
  assert.deepEqual(often.pairs, once.pairs);
  const few = signVariants([{ word: "ko-no-so", count: 500 }], "pieces");
  assert.deepEqual([few.pairs, few.compared], [[], 0]);
  assert.match(variantsNote(few), /too few to compare/u);
});

test("what cannot be told is said, and the table to copy", () => {
  const p = { a: "ka", b: "ga", usesA: 30, usesB: 20, weight: 0.4 };
  assert.match(pairWords(p), /cannot be told either way yet/u);
  assert.match(pairWords({ ...p, weight: 2.3 }), /about 200 times likelier if they are one sign, or two used alike/u);
  assert.equal(variantsTsv({ pairs: [p], compared: 2, words: 9 }).split("\n")[1], "ka\tga\t30\t20\t0.40");
});
