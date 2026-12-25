import { test } from "node:test";
import assert from "node:assert/strict";
import { seeded, shuffle } from "./chance.ts";
import { afterTries, coverage, draftValues, finder, hitsTsv, parseCandidates, parseValues, readWords, runTest, testId, tester, triedTsv, verdictLines, type Setup } from "./readings.ts";

test("values: a line a sign, comments out, unread signs left unread, mistakes named", () => {
  const v = parseValues("ko = ko ; sure\nno\tno\n*47 = ?\n; a comment\nso =\npa = p a\nko = go\nzz");
  assert.deepEqual([...v.of], [["ko", "ko"], ["no", "no"]]);
  assert.deepEqual(v.problems.map((p) => p.line), [6, 7, 8]);
  assert.equal(draftValues(["a", "b", "c"], 2), "a = ?\nb = ?");
});

test("words read through the values, and how much of the text they read", () => {
  const values = parseValues("ko = ko\nno = no").of;
  const words = [{ word: "ko-no", count: 3 }, { word: "ko-so", count: 1 }];
  assert.deepEqual(readWords(words, "pieces", values).map((r) => [r.text, r.full]), [["kono", true], ["ko[so]", false]]);
  assert.deepEqual(coverage(words, "pieces", values), { signs: 8, read: 7, words: 2, full: 1 });
});

test("candidates, and the three ways to find one", () => {
  const c = parseCandidates("kata\thouse\nMáre = sea\n\ntalos: giant\nplain");
  assert.deepEqual(c.map((x) => [x.word, x.meaning]), [["kata", "house"], ["Máre", "sea"], ["talos", "giant"], ["plain", ""]]);
  assert.equal(finder(c, "exact")("mare")?.word, "Máre", "capitals and accents aside");
  assert.equal(finder(c, "exact")("mara"), null);
  const near = finder(c, "near");
  assert.equal(near("mara")?.word, "Máre", "one changed");
  assert.equal(near("talo")?.word, "talos", "one left out");
  assert.equal(near("tallos")?.word, "talos", "one added");
  assert.equal(near("mora"), null, "two changed");
  assert.equal(near("kat"), null, "short words must be the same");
  assert.equal(finder(c, "consonants")("tilisu")?.word, "talos");
  assert.equal(finder(c, "consonants")("aka"), null, "one consonant is too few");
});

// An invented language written in an invented syllabary.
const SYL = ["ka", "ke", "ki", "ko", "ta", "te", "ti", "to", "ma", "me", "mi", "mo", "sa", "se", "si", "so", "na", "ne", "ni", "no"];
const lexicon = (() => {
  const r = seeded(11);
  return [...new Set(Array.from({ length: 120 }, () => Array.from({ length: 3 }, () => SYL[Math.floor(r() ** 1.5 * SYL.length)]!).join("-")))];
})();
const words = lexicon.map((w) => ({ word: w.split("-").map((s) => `S${SYL.indexOf(s)}`).join("-"), count: 1 }));
const truth = new Map(SYL.map((s, i) => [`S${i}`, s]));
const base: Setup = { words, mode: "pieces", values: truth, madeFrom: [], candidates: lexicon.slice(0, 60).map((w) => ({ word: w.replaceAll("-", ""), meaning: "" })), how: "exact", minSigns: 3 };

test("the right reading stands out, and says so with its caution", () => {
  const v = runTest(base, 199);
  assert.equal(v.found, 60);
  assert.ok(v.p <= 0.005 && v.pAlike <= 0.005, JSON.stringify(v));
  const said = verdictLines(v, 1);
  assert.equal(said.tone, "good");
  assert.match(said.lines.join(" "), /60 of \d+ words.*words nobody has looked at/su);
  assert.deepEqual(runTest(base, 199), v, "the same test gives the same answer");
});

test("wrong readings pass a 5% test no more often than 5% of the time", () => {
  let passed = 0;
  for (let i = 0; i < 100; i++) {
    const v = [...truth.values()];
    shuffle(v, seeded(1000 + i));
    // By consonants, where chance finds plenty.
    const r = runTest({ ...base, values: new Map([...truth.keys()].map((k, j) => [k, v[j]!])), how: "consonants" }, 99);
    if (Math.max(r.p, r.pAlike) <= 0.05) passed += 1;
  }
  assert.ok(passed <= 10, `${passed} of 100 wrong readings passed`);
});

test("words the reading was made from are no evidence for it", () => {
  // Three values worked out from three words, and those words the only finds.
  const made = words.slice(0, 3).map((w) => w.word);
  const own = lexicon.slice(0, 3).map((w) => ({ word: w.replaceAll("-", ""), meaning: "" }));
  assert.equal(tester({ ...base, candidates: own }).hits.length, 3);
  const t = tester({ ...base, candidates: own, madeFrom: made });
  assert.deepEqual([t.hits.length, t.held, t.words], [0, 3, words.length - 3]);
});

test("every try counts, and nothing to test is said", () => {
  assert.equal(afterTries(0.01, 1), 0.01);
  assert.equal(afterTries(0.01, 20), 0.2);
  assert.equal(afterTries(0.4, 20), 1);
  const v = { found: 9, words: 50, held: 0, expected: 4, expectedAlike: 5, most: 11, trials: 999, p: 0.01, pAlike: 0.02 };
  assert.equal(verdictLines(v, 1).tone, "weak");
  assert.equal(verdictLines(v, 10).tone, "none");
  assert.match(verdictLines(v, 10).lines[2]!, /10 different tests/u);
  assert.match(verdictLines({ ...v, words: 0, found: 0 }, 1).lines[0]!, /No word can be tested/u);
  assert.match(verdictLines(v, 1).lines[2]!, /A random reading does this well about 1 in 50/u);
  assert.match(verdictLines({ ...v, p: 0.001, pAlike: 0.001 }, 1).lines[2]!, /None of the 999 random readings.*at most 1 time in 1,000/u);
  assert.match(verdictLines({ ...v, words: 8 }, 1).lines.at(-1)!, /Only 8 words/u);
});

test("a test's id follows what is tested, not the order it was typed in", () => {
  assert.match(testId(base), /^[0-9a-f]{16}$/u);
  assert.equal(testId({ ...base, values: new Map([...truth].reverse()) }), testId(base));
  assert.notEqual(testId({ ...base, how: "near" }), testId(base));
  assert.notEqual(testId({ ...base, madeFrom: ["S1-S2-S3"] }), testId(base));
  assert.notEqual(testId({ ...base, words: words.slice(1) }), testId(base), "more text, another look");
  assert.equal(testId({ ...base, words: [...words].reverse() }), testId(base));
});

test("copies", () => {
  assert.match(hitsTsv(tester(base).hits), /^word\tcount\treads\tcandidate\tmeaning\nS/u);
  assert.match(triedTsv([{ id: "0", reading: "A", when: "2026-12-26 03:00", how: "exact", found: 3, words: 9, expected: 1.234, p: 0.05 }]), /A\texact\t3\t9\t1\.23\t0\.0500/u);
});
