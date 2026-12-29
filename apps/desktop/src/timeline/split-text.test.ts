import assert from "node:assert/strict";
import { test } from "node:test";
import { inside, nextTitle, splitBlocker, splitDone, splitNote } from "./split-text.ts";

test("speech outside a text's own part of the recording is not its business", () => {
  const spans: [number, number][] = [[0, 100], [150, 300], [400, 500]];
  assert.deepEqual(inside(spans, null), spans);
  assert.deepEqual(inside(spans, { start: 200, end: 400 }), [[200, 300]]);
  assert.deepEqual(inside(spans, { start: 200, end: null }), [[200, 300], [400, 500]]);
});

test("a split needs a recording and a playhead inside the text's part", () => {
  assert.match(splitBlocker(false, 10, null, 100)!, /recording first/u);
  assert.match(splitBlocker(true, 0, null, 100)!, /playhead/u);
  assert.match(splitBlocker(true, 100, null, 100)!, /playhead/u);
  assert.match(splitBlocker(true, 40, { start: 50, end: 80 }, 100)!, /playhead/u);
  assert.equal(splitBlocker(true, 60, { start: 50, end: null }, 100), null);
});

test("the new text is named after the old one", () => {
  assert.equal(nextTitle("Session", []), "Session (part 2)");
  assert.equal(nextTitle("Session (part 2)", ["Session (part 3)"]), "Session (part 4)");
  assert.equal(nextTitle("", []), "Text (part 2)");
});

test("what a split does, in words", () => {
  assert.equal(splitNote(3_725_000, 0), "From 1:02:05 on, the recording belongs to a new text. No segment starts after it yet, so the new text starts empty.");
  assert.match(splitNote(65_000, 1), /^From 1:05 on.*The segment that starts after it goes to the new text/u);
  assert.equal(splitDone("B", 3), "Made «B» with 3 segments.");
});
