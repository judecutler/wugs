import { test } from "node:test";
import assert from "node:assert/strict";
import { accounts, mayTotal, mixedTail, numberOf, totals, totalsNote, totalsTsv, useLine, type Written } from "./totals.ts";
import { seeded, shuffle } from "./chance.ts";

const text = (id: string, ...lines: string[]): Written[] => lines.map((content, i) => ({ text: id, segment: `${id}-${i}`, content }));
const names = ["tomi", "sela", "nupa", "pirato", "meki", "lisu", "wan", "kana"];
/** Invented accounts: names with amounts, then (or first) "dabu" with their sum. */
const lists = (count: number, seed: number, sum: "last" | "first" | "random"): Written[] => {
  const r = seeded(seed);
  return Array.from({ length: count }, (_, t) => {
    const amounts = Array.from({ length: 4 + Math.floor(r() * 4) }, () => 1 + Math.floor(r() * 30));
    const items = amounts.map((a) => `${names[Math.floor(r() * names.length)]} ${a}`);
    const total = sum === "random" ? 20 + Math.floor(r() * 120) : amounts.reduce((x, y) => x + y, 0);
    return text(`t${t}`, ...(sum === "first" ? [`dabu ${total}`, ...items] : [...items, `dabu ${total}`]));
  }).flat();
};

test("numbers as they are written", () => {
  assert.deepEqual(["12", "3.5", "½", "2½", "1/4", "\u{10107}", "\u{10111}\u{10108}", "ka", "ab12", "1/0", ""].map(numberOf), [12, 3.5, 0.5, 2.5, 0.25, 1, 22, null, null, null, null]);
});

test("a text as its numbers, with the words they belong to", () => {
  const [a] = accounts(text("a", "ka-no sela 3 GRA 2 ½", "dabu", "7", "mi 4[ OLE 1̣", "ro 5 ["));
  assert.deepEqual(
    a!.entries.map((e) => [e.value, e.before, e.after, e.words]),
    [
      [3, "sela", "GRA", ["ka-no", "sela"]],
      [2.5, "GRA", null, ["GRA"]],
      [7, null, null, ["dabu"]],
      [null, "mi", "OLE", ["mi"]],
      [1, "OLE", null, ["OLE"]],
      [null, "ro", null, ["ro"]],
    ],
  );
});

test("the chance of so many hits, against hand counts", () => {
  assert.ok(Math.abs(mixedTail([0.5, 0.5], 1) - 0.75) < 1e-12);
  assert.ok(Math.abs(mixedTail([0.1, 0.2, 0.5], 3) - 0.01) < 1e-12);
  assert.equal(mixedTail([0.3], 0), 1);
});

test("the word whose number is the sum is found, on the side it stands", () => {
  const last = lists(20, 3, "last");
  assert.deepEqual(mayTotal(totals(last, "before")).map((r) => [r.word, r.hits]), [["dabu", 20]]);
  assert.deepEqual(mayTotal(totals(last, "after")), []);
  assert.deepEqual(mayTotal(totals(lists(20, 4, "first"), "after")).map((r) => r.word), ["dabu"]);
  assert.match(totalsNote(totals(last, "before"), "before"), /«dabu» has a number that is the sum of the list before it/u);
  assert.match(totalsTsv(totals(last, "before")), /^word\tlists\tsums\texpected\tcorrected_p\ndabu\t20\t20\t/u);
});

test("numbers that are no sums: nothing is found", () => {
  let found = 0;
  for (let seed = 1; seed <= 20; seed++) for (const side of ["before", "after"] as const) found += mayTotal(totals(lists(40, seed, "random"), side)).length;
  assert.ok(found <= 2, `${found} words in 40 lists`);
});

test("a sum written on every text is one piece of evidence", () => {
  const same = Array.from({ length: 50 }, (_, i) => text(`s${i}`, "tomi 5", "sela 3", "meki 2", "ro 10")).flat();
  const t = totals(same, "before");
  assert.equal(t.compared, 0);
  assert.match(totalsNote(t, "before"), /No word can be checked yet/u);
});

test("two totals in a row sum the same list, each its own goods", () => {
  const r = seeded(8);
  const two = Array.from({ length: 6 }, (_, i) => {
    const goods = Array.from({ length: 8 }, (_, k) => ({ a: 1 + Math.floor(r() * 25), g: k % 2 === 0 ? "OLE" : "VIN" }));
    shuffle(goods, r);
    const sum = (g: string) => goods.filter((x) => x.g === g).reduce((s, x) => s + x.a, 0);
    return text(`g${i}`, ...goods.map((x) => `${names[Math.floor(r() * 8)]} ${x.g} ${x.a}`), `dabu OLE ${sum("OLE")}`, `dabu VIN ${sum("VIN")}`);
  }).flat();
  const dabu = totals(two, "before").rows[0]!;
  assert.deepEqual([dabu.word, dabu.uses.length, dabu.hits], ["dabu", 12, 12]);
});

test("a broken number leaves its list out, and a slip shows how far off it is", () => {
  const rows = totals([...lists(5, 5, "last"), ...text("b", "tomi 4", "sela 3[", "wan 9", "dabu 16"), ...text("c", "tomi 4", "sela 3", "wan 9", "dabu 17")], "before").rows;
  const dabu = rows.find((r) => r.word === "dabu")!;
  assert.deepEqual([dabu.uses.length, dabu.hits], [6, 5]);
  const slip = dabu.uses.find((u) => !u.hit)!;
  assert.equal(useLine(slip), "17 written, 3 numbers add up to 16 (1 more written)");
  assert.equal(useLine({ ...slip, sum: 17, hit: true }), "17 is the sum of 3 numbers");
  assert.match(totalsNote(totals([], "before"), "before"), /^No numbers on this track yet/u);
});
