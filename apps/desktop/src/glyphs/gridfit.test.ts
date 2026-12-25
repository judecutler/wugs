import { test } from "node:test";
import assert from "node:assert/strict";
import { fitLines, gridFit, gridTestId, syllable } from "./gridfit.ts";
import { seeded, shuffle } from "./chance.ts";
import { testId, type Setup } from "./readings.ts";

/** An invented syllabary (see grid.test.ts): endings keep the consonant, and what follows a sign leans on its vowel. */
function invented(n: number): { word: string; count: number }[] {
  const random = seeded(3);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(random() * a.length)]!;
  const consonants = ["p", "t", "k", "m", "n", "r", "s", "w"];
  const next: Record<string, string[]> = { a: ["r", "s"], e: ["k", "w"], i: ["t", "n"], o: ["m", "p"], u: ["n", "s"] };
  const out: { word: string; count: number }[] = [];
  for (let i = 0; i < n; i++) {
    const signs: string[] = [];
    let c = pick(consonants);
    for (let j = 0; j < 2 + (i % 2); j++) {
      const v = pick(["a", "e", "i", "o", "u"]);
      signs.push(c + v);
      c = random() < 0.8 ? pick(next[v]!) : pick(consonants);
    }
    for (const v of ["o", "a", "i"]) if (random() < 0.7) out.push({ word: [...signs, c + v].join("-"), count: 1 });
  }
  return out;
}
const words = invented(700);
const signs = [...new Set(words.flatMap((w) => w.word.split("-")))].sort();
const right = new Map(signs.map((s) => [s, s]));

test("a value as a syllable", () => {
  assert.deepEqual(syllable("ko"), { consonant: "k", vowel: "o" });
  assert.deepEqual(syllable("ra2"), { consonant: "r", vowel: "a" });
  assert.deepEqual(syllable("É"), { consonant: "", vowel: "e" });
  assert.deepEqual([syllable("k"), syllable("kan"), syllable("")], [null, null, null], "a letter or a closed syllable is not one");
});

test("the right reading agrees with the grid, and says what that is worth", () => {
  const f = gridFit(words, "pieces", right, 199)!;
  assert.ok(f.vowels.agree / f.vowels.of > 0.8 && f.consonants.agree / f.consonants.of > 0.9, JSON.stringify(f));
  assert.deepEqual([f.p, f.pAlike], [1 / 200, 1 / 200]);
  assert.deepEqual(f.doubts, []);
  const said = fitLines(f, 1);
  assert.equal(said.tone, "good");
  assert.match(said.lines.join(" "), /None of the 199 random readings.*If you used the grid to choose them, this proves nothing/su);
  assert.equal(fitLines(f, 20).tone, "none", "after twenty tests, 1 in 200 is no longer rare");
});

test("wrong readings pass a 5% test about 5% of the time", () => {
  let passed = 0;
  for (let i = 0; i < 40; i++) {
    const v = [...signs];
    shuffle(v, seeded(i + 100));
    const f = gridFit(words, "pieces", new Map(signs.map((s, j) => [s, v[j]!])), 99)!;
    if (Math.max(f.p, f.pAlike) <= 0.05) passed += 1;
  }
  assert.ok(passed <= 5, `${passed} of 40`);
});

test("a sign with the wrong value is the one doubted", () => {
  const f = gridFit(words, "pieces", new Map([...right, ["ta", "tu"], ["ku", "ke"]]), 99)!;
  assert.ok(f.p <= 0.01);
  assert.ok(["ta", "ku"].every((s) => f.doubts.some((d) => d.sign === s)), JSON.stringify(f.doubts));
});

test("nothing to say: an alphabet, a few words, values that are no syllables", () => {
  assert.equal(gridFit([{ word: "kata", count: 1 }], "letters", new Map([["k", "k"]]), 9), null);
  assert.equal(gridFit([{ word: "ko-no-so", count: 1 }], "pieces", new Map([["ko", "ko"]]), 9), null);
  assert.equal(gridFit(words, "pieces", new Map(signs.map((s) => [s, s[0]!])), 9), null);
  assert.equal(fitLines(null, 0).tone, "none");
});

test("the grid test is its own test, and the word test's settings do not change it", () => {
  const s: Setup = { words, mode: "pieces", values: right, madeFrom: [], candidates: [{ word: "tapa", meaning: "" }], how: "near", minSigns: 3 };
  assert.notEqual(gridTestId(s), testId(s));
  assert.equal(gridTestId(s), gridTestId({ ...s, how: "exact", minSigns: 4, candidates: [] }));
  assert.notEqual(gridTestId(s), gridTestId({ ...s, values: new Map([...right, ["ta", "tu"]]) }));
});
