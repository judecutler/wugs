import { test } from "node:test";
import assert from "node:assert/strict";
import { entropy } from "./signs.ts";
import { againstChance, chanceNote, seeded, shuffle, sukhotin, sukhotinNote } from "./chance.ts";

const once = (words: string[]) => words.map((word) => ({ word, count: 1 }));
// Invented words, strictly consonant and vowel in turn.
const syllables = ["ka", "ti", "mo", "su", "ne", "pa", "li", "ro", "du", "ke"];
const made = (n: number, seed: number): string[] => {
  const r = seeded(seed);
  return Array.from({ length: n }, () => Array.from({ length: 2 + Math.floor(r() * 2) }, () => syllables[Math.floor(r() * syllables.length)]!).join(""));
};

test("a shuffle keeps what it shuffles, only between its bounds, and repeats with its seed", () => {
  const a = [1, 2, 3, 4, 5, 6, 7, 8];
  shuffle(a, seeded(1), 2, 6);
  assert.deepEqual([a[0], a[1], a[6], a[7]], [1, 2, 7, 8]);
  assert.deepEqual([...a].sort(), [1, 2, 3, 4, 5, 6, 7, 8]);
  const b = [1, 2, 3, 4, 5, 6, 7, 8];
  shuffle(b, seeded(1), 2, 6);
  assert.deepEqual(a, b);
});

test("words of a language are more ordered than their signs dealt out at random", () => {
  const c = againstChance(once(made(120, 7)), "letters")!;
  assert.equal(c.asOrdered, 0);
  assert.ok(c.mean - c.real > 5 * c.sd, `${c.real} against ${c.mean} ± ${c.sd}`);
  assert.ok(Math.abs(c.real - entropy(once([...new Set(made(120, 7))]), "letters").conditional) < 1e-9, "the same measure as the note above the table");
  assert.match(chanceNote(c), /none of 200 random deals was as ordered/u);
  assert.match(chanceNote(c), /does not make it language/u);
});

test("signs already in random order are not told from chance", () => {
  let told = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const r = seeded(seed * 101);
    const words = Array.from({ length: 60 }, () => Array.from({ length: 4 }, () => "abcdefgh"[Math.floor(r() * 8)]!).join(""));
    const c = againstChance(once(words), "letters")!;
    if (c.asOrdered / c.trials <= 0.05) told += 1;
  }
  assert.ok(told <= 4, `${told} of 20 random scripts called ordered; about 1 is expected`);
});

test("a word repeated often is no order by itself, and too little is said to be too little", () => {
  const few = againstChance([{ word: "abcdefgh", count: 500 }], "letters");
  assert.equal(few, null);
  assert.match(chanceNote(few), /Too few signs/u);
});

test("Sukhotin's algorithm finds the vowels of words it cannot read", () => {
  const s = sukhotin(once(made(80, 3)), "letters");
  assert.deepEqual([...s.vowels].sort(), ["a", "e", "i", "o", "u"]);
  assert.ok(s.consonants.includes("k") && !s.consonants.includes("a"));
  assert.match(sukhotinNote(s, 15), /Sukhotin/u);
  assert.match(sukhotinNote(s, 90), /more signs than an alphabet/u);
  assert.match(sukhotinNote(sukhotin([], "letters"), 0), /Too few/u);
});
