import { test } from "node:test";
import assert from "node:assert/strict";
import { binomialTail, chanceWords, lengthNote, lengths, places, placesNote, placesTsv, readLines, standsOut, type Line } from "./lines.ts";
import { seeded, shuffle } from "./chance.ts";

const vocabulary = ["ka", "tomi", "sela", "nu", "pirato", "mek", "ro", "lisu", "wan", "tekone"];
/** Lines of six invented words in any order. */
const random = (n: number, seed: number): Line[] => {
  const r = seeded(seed);
  return Array.from({ length: n }, (_, i) => ({ page: `p${Math.floor(i / 20)}`, words: Array.from({ length: 6 }, () => vocabulary[Math.floor(r() * vocabulary.length)]!) }));
};

test("the binomial tail, against hand counts", () => {
  assert.ok(Math.abs(binomialTail(4, 0.5, 3) - 5 / 16) < 1e-9, "three heads or more in four");
  assert.ok(Math.abs(binomialTail(4, 0.5, 1, true) - 5 / 16) < 1e-9, "one or fewer");
  assert.ok(Math.abs(binomialTail(10, 0.1, 1) - (1 - 0.9 ** 10)) < 1e-9);
  assert.deepEqual([binomialTail(5, 0.3, 0), binomialTail(5, 0.3, 6), binomialTail(5, 0, 1), binomialTail(5, 0.3, 5, true)], [1, 0, 0, 1]);
});

test("words in any order: nothing stands out", () => {
  let out = 0;
  for (let run = 0; run < 10; run++) for (const where of ["first", "last", "top"] as const) for (const what of ["words", "begin", "end"] as const) out += standsOut(places(random(400, run + 1), where, what, "letters")).length;
  assert.ok(out <= 4, `${out} items in 90 lists`);
});

test("a word that opens lines, one that never does, and one on top lines", () => {
  const lines = random(400, 9).map((l, i) => ({ page: l.page, words: i % 4 === 0 ? ["dabu", ...l.words] : i % 20 === 1 ? l.words : [l.words[0]!, "zo", ...l.words.slice(1)] }));
  for (let i = 0; i < lines.length; i += 20) lines[i]!.words.push("hema");
  const first = places(lines, "first", "words", "letters");
  const dabu = first.rows.find((r) => r.item === "dabu")!;
  assert.deepEqual([dabu.chances, dabu.seen], [100, 100]);
  assert.ok(Math.abs(dabu.expected - (80 / 7 + 20 / 8)) < 1e-9, `${dabu.expected}`);
  assert.equal(first.rows.find((r) => r.item === "zo")!.seen, 0);
  assert.deepEqual(standsOut(first).map((r) => r.item).sort(), ["dabu", "zo"]);
  assert.match(placesNote(first, "first", "words"), /2 stand first in the line more or less often/u);
  const signs = standsOut(places(lines, "first", "begin", "letters")).map((r) => r.item);
  assert.ok(signs.includes("d") && signs.includes("z"), signs.join(" "));
  assert.deepEqual(standsOut(places(lines, "top", "words", "letters")).map((r) => r.item).filter((x) => x === "hema"), ["hema"]);
});

test("a formula written again and again is one line", () => {
  const same = Array.from({ length: 50 }, () => ({ page: "a", words: ["dabu", "ka", "ro"] }));
  assert.deepEqual([readLines(same).lines.length, readLines(same).repeated], [1, 49]);
  assert.match(placesNote(places(same, "first", "words", "letters"), "first", "words"), /used often enough/u);
  assert.equal(readLines([{ page: "a", words: ["ka"] }]).lines.length, 0, "a word alone is first and last at once");
});

test("wrapping alone puts long words first, and the note says so", () => {
  const r = seeded(5);
  const words = Array.from({ length: 9000 }, () => vocabulary[Math.floor(r() * vocabulary.length)]!);
  const wrapped: Line[] = [];
  let line: string[] = [];
  let width = 0;
  for (const w of words) {
    if (width + w.length > 24) {
      wrapped.push({ page: "a", words: line });
      line = [];
      width = 0;
    }
    line.push(w);
    width += w.length + 1;
  }
  const l = lengths(wrapped, "letters")!;
  assert.ok(l.firstZ > 3 && l.lastZ < -2, JSON.stringify(l));
  assert.match(lengthNote(l), /what wrapping does by itself/u);
  const mixed = wrapped.map((x) => {
    const w = [...x.words];
    shuffle(w, r);
    return { page: x.page, words: w };
  });
  assert.match(lengthNote(lengths(mixed, "letters")), /no more than chance/u);
  assert.equal(lengthNote(lengths(random(5, 1), "letters")), "", "too few lines to say");
});

test("chances in words, and the table to copy", () => {
  assert.deepEqual([chanceWords(0.025), chanceWords(1e-9), chanceWords(0.00012)], ["1 in 40", "under 1 in a million", "1 in 8,300"]);
  const p = { rows: [{ item: "ka", chances: 12, seen: 9, expected: 2.5, p: 0.001 }], compared: 1, lines: 30, repeated: 0 };
  assert.equal(placesTsv(p, "first"), "item\tlines_with_it\tfirst\texpected\tcorrected_p\nka\t12\t9\t2.50\t1.00e-3\n");
});
