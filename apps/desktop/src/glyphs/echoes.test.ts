import { test } from "node:test";
import assert from "node:assert/strict";
import { aboveNote, echoes, echoesNote, echoesTsv, leaning, timesWords } from "./echoes.ts";
import { seeded } from "./chance.ts";
import type { Line } from "./lines.ts";

const lines = (words: string[], per = 8, page = 25): Line[] => Array.from({ length: Math.ceil(words.length / per) }, (_, i) => ({ page: `p${Math.floor(i / page)}`, words: words.slice(i * per, i * per + per) }));
const signs = "aeilrdcstn";
const word = (r: () => number) => Array.from({ length: 4 }, () => signs[Math.floor(r() * signs.length)]).join("");
const vocabulary = (r: () => number, n: number) => Array.from({ length: n }, () => word(r));

test("words in any order: no echo at any distance", () => {
  let far = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const r = seeded(seed);
    const v = vocabulary(r, 40);
    const e = echoes(lines(Array.from({ length: 2000 }, () => v[Math.floor(r() * 40)]!)), "letters")!;
    far += [...e.same, ...e.near].filter((x) => leaning(x) !== "even").length;
  }
  assert.ok(far <= 4, `${far} of 200 distances`);
});

test("copied and altered words echo; the note says no language measured does", () => {
  const r = seeded(4);
  const w = vocabulary(r, 20);
  while (w.length < 2500) {
    const from = w[w.length - 1 - Math.floor(r() * 6)]!;
    const i = Math.floor(r() * from.length);
    w.push(r() < 0.5 ? from : from.slice(0, i) + signs[Math.floor(r() * signs.length)] + from.slice(i + 1));
  }
  const e = echoes(lines(w), "letters")!;
  assert.deepEqual([leaning(e.same[0]!), leaning(e.near[0]!)], ["more", "more"]);
  assert.match(echoesNote(e), /Both are more than chance, which none of the 363 language samples/u);
});

test("words that never follow themselves read as a language does", () => {
  const r = seeded(6);
  const v = vocabulary(r, 30);
  const w: string[] = [];
  while (w.length < 2000) {
    const next = v[Math.floor(r() * 30)]!;
    if (next !== w[w.length - 1]) w.push(next);
  }
  const e = echoes(lines(w), "letters")!;
  assert.equal(e.same[0]!.seen, 0);
  assert.equal(timesWords(e.same[0]!), "0.00×");
  assert.match(echoesNote(e), /Words avoid standing beside themselves/u);
});

test("one sign apart: changed, added or left out, and never a single sign", () => {
  const w = Array.from({ length: 100 }, () => ["tali", "tari", "tal", "o", "a"]).flat();
  const e = echoes(lines(w, 5, 1000), "letters")!;
  // Tali beside tari and tal two places after tali are one sign apart; tari and tal differ by two. Five stretches of a hundred words.
  assert.equal(e.near[0]!.seen, 100);
  assert.equal(e.near[1]!.seen, 100);
  assert.equal(e.same[4]!.seen, 475);
});

test("a column shows in the line above, running text does not", () => {
  const r = seeded(9);
  const v = vocabulary(r, 60);
  const any = () => v[Math.floor(r() * 60)]!;
  const running = echoes(lines(Array.from({ length: 2000 }, any)), "letters")!;
  assert.match(aboveNote(running), /no more alike/u);
  const column = Array.from({ length: 250 }, (_, i) => ({ page: `p${Math.floor(i / 25)}`, words: [any(), "dabu", any(), "ro"] }));
  const e = echoes(column, "letters")!;
  assert.equal(leaning(e.above!.same), "more");
  assert.match(aboveNote(e), /The word right above is the same/u);
  assert.match(echoesTsv(e), /\nabove\t960\t/u);
});

test("too little text says so", () => {
  assert.equal(echoes(lines(["ka", "to", "ka"]), "letters"), null);
  assert.match(echoesNote(null), /^Too little text yet/u);
  assert.equal(aboveNote(null), "");
});
