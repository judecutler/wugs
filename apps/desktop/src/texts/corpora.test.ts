import assert from "node:assert/strict";
import { test } from "node:test";
import { holdsLine, oursAtFirst, progressLine, readsLine, startWith, takeLine, takeOf, type CorpusPreview } from "./corpora.ts";

const leipzig: CorpusPreview = { shape: "leipzig", name: "sun_wikipedia_2021_300K", items: 300_000, words: 4_200_000, unread: 0, licence: "CC BY", first: [], most: 1_000_000, reads: null };
const docs: CorpusPreview = { shape: "jsonLines", name: "gub_clean", items: 12_000, words: 3_600_000, unread: 1, licence: "", first: [], most: 5000, reads: { judged: 1000, like: 640, unsure: 60 } };

test("a corpus is described before it comes in", () => {
  assert.equal(holdsLine(leipzig), "«sun_wikipedia_2021_300K» holds 300,000 sentences, about 4,200,000 words.");
  assert.equal(holdsLine(docs), "«gub_clean» holds 12,000 documents, about 3,600,000 words. 1 line could not be read.");
});

test("it starts with a sample and never asks for more than there is or fits", () => {
  assert.deepEqual([startWith(leipzig), startWith(docs), startWith({ ...docs, items: 40 })], [100_000, 500, 40]);
  assert.deepEqual(["2,000", " 7000 ", "99999", "0", "-4", "x", ""].map((t) => takeOf(docs, t)), [2000, 5000, 5000, 0, 0, 0, 0]);
});

test("the language check is told, and trusted only where it works", () => {
  assert.equal(readsLine(leipzig), "");
  assert.equal(readsLine(docs), "Of the first 1,000 documents, 640 read like your texts, 60 may and 300 do not.");
  assert.equal(oursAtFirst(docs), true);
  const ipa = { ...docs, items: 40, reads: { judged: 40, like: 0, unsure: 0 } };
  assert.match(readsLine(ipa), /^Of the 40 documents, 0 read like your texts and 40 do not\. The file may be in another language, or your texts may use another spelling/u);
  assert.equal(oursAtFirst(ipa), false);
  // Nothing to leave out: nothing to tick.
  assert.equal(oursAtFirst({ ...docs, reads: { judged: 10, like: 9, unsure: 1 } }), false);
});

test("what an amount means is said in words", () => {
  assert.equal(takeLine(leipzig, 1000, "CC BY"), "About 14,000 words, in 2 texts. The sentences are in random order, so each text of 500 is a sample, not something anyone wrote.");
  assert.equal(takeLine(docs, 500, " "), "About 150,000 words, in 500 texts. One import takes at most 5,000. With no licence, the texts come in marked restricted, so an export says so.");
  assert.equal(takeLine(docs, 0, ""), "Type how many documents to bring in.");
  assert.equal(progressLine(2600, 2500), "2,500 of 2,500 read…");
});
