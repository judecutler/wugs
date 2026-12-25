import { test } from "node:test";
import assert from "node:assert/strict";
import { endingTies, followingTies, gridNote, gridTsv, groups, laidOut, maySyllabary, sharedByChance, signGrid, type Tie } from "./grid.ts";
import { seeded, shuffle } from "./chance.ts";

/** An invented syllabary language: stems end in a consonant that its endings
 * complete (so last signs share it), and what follows a sign depends on its
 * vowel (so signs with one vowel are followed alike). */
function invented(n: number): { word: string; count: number }[] {
  const random = seeded(3);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(random() * a.length)]!;
  const consonants = ["p", "t", "k", "m", "n", "r", "s", "w"];
  const vowels = ["a", "e", "i", "o", "u"];
  const next: Record<string, string[]> = { a: ["r", "s"], e: ["k", "w"], i: ["t", "n"], o: ["m", "p"], u: ["n", "s"] };
  const out: { word: string; count: number }[] = [];
  for (let i = 0; i < n; i++) {
    const signs: string[] = [];
    let c = pick(consonants);
    for (let j = 0; j < 2 + Math.floor(random() * 2); j++) {
      const v = pick(vowels);
      signs.push(c + v);
      c = random() < 0.85 ? pick(next[v]!) : pick(consonants);
    }
    for (const v of ["o", "a", "i"]) if (random() < 0.7) out.push({ word: [...signs, c + v].join("-"), count: 1 });
  }
  return out;
}
const share = (gs: string[][], at: (s: string) => string): [number, number] => {
  const pairs = gs.flatMap((g) => g.flatMap((a, i) => g.slice(i + 1).map((b) => [a, b] as const)));
  return [pairs.filter(([a, b]) => at(a) === at(b)).length, pairs.length];
};

test("the hypergeometric tail, against a hand count", () => {
  // 4 balls of 10 marked, 3 drawn: two or more marked = (6*6 + 4) / 120.
  assert.ok(Math.abs(sharedByChance(10, 4, 3, 2) - 40 / 120) < 1e-12);
  assert.ok(Math.abs(sharedByChance(10, 4, 3, 0) - 1) < 1e-12);
  assert.equal(sharedByChance(10, 4, 3, 4), 0);
  assert.ok(Math.abs(sharedByChance(5, 4, 4, 3) - 1) < 1e-12, "three must be shared, whatever the draw");
});

test("an invented syllabary: lines share a consonant, columns a vowel", () => {
  const g = signGrid(invented(700), "pieces");
  const [c, cs] = share(g.rows, (s) => s[0]!);
  const [v, vs] = share(g.columns, (s) => s[1]!);
  assert.ok(cs >= 5 && c / cs > 0.9, `${c} of ${cs} pairs in a line share a consonant`);
  assert.ok(vs >= 20 && v / vs > 0.8, `${v} of ${vs} pairs in a column share a vowel`);
  assert.match(gridNote(g), /Nothing here gives a sign its sound/u);
});

test("the same signs dealt out at random give next to nothing", () => {
  const words = invented(700).map((w) => w.word.split("-"));
  let ties = 0;
  for (let run = 0; run < 5; run++) {
    const pool = words.flat();
    shuffle(pool, seeded(run + 20));
    let at = 0;
    const dealt = words.map((w) => ({ word: w.map(() => pool[at++]!).join("-"), count: 1 }));
    ties += followingTies(dealt.map((w) => w.word.split("-"))).ties.length;
  }
  assert.ok(ties <= 10, `${ties} ties in five random corpora`);
});

test("a handful of words says nothing", () => {
  const g = signGrid(["ko-no-so", "ko-no-si", "pa-i-to"].map((word) => ({ word, count: 9 })), "pieces");
  assert.deepEqual([g.rows, g.columns, g.words], [[], [], 3]);
  assert.match(gridNote(g), /Nothing stands out from chance yet in 3 different words/u);
  assert.deepEqual(laidOut(g).cells, [[[]]]);
});

test("ending ties name the words they rest on", () => {
  const list = [..."abcdefgh"].flatMap((x) => [["q", x, "ta"], ["q", x, "to"]]).concat([..."ijklmnop"].flatMap((x) => [["q", x, "ma"], ["q", x, "mo"]]));
  const ties = endingTies(list, "pieces");
  assert.deepEqual(ties.map((t) => [t.a, t.b]).sort(), [["ma", "mo"], ["ta", "to"]]);
  assert.ok(ties.some((t) => t.why[0] === "q-a-ta ~ q-a-to"));
});

test("one stray tie joins no groups", () => {
  const tie = (a: string, b: string, strength: number): Tie => ({ a, b, strength, why: [] });
  assert.deepEqual(groups([tie("a", "b", 9), tie("c", "d", 8), tie("b", "c", 2)]), [["a", "b"], ["c", "d"]]);
  assert.deepEqual(groups([tie("a", "b", 9), tie("b", "c", 8)]), [["a", "b", "c"]].filter((g) => g.length === 3), "two of three pairs tied is half or more");
});

test("the grid laid out and copied", () => {
  const g = { words: 1, signs: 4, compared: 4, rowTies: [], columnTies: [], rows: [["ta", "to"]], columns: [["ta", "ma"]] };
  assert.deepEqual(laidOut(g).cells, [[["ta"], ["to"]], [["ma"], []]]);
  assert.equal(gridTsv(g), "\tvowel 1\tno column\nconsonant 1\tta\tto\nno row\tma\t\n");
  assert.ok(maySyllabary(20, "pieces") && maySyllabary(70, "letters") && !maySyllabary(26, "letters"));
});
