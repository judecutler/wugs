import assert from "node:assert/strict";
import { test } from "node:test";
import { deletedLines, deletedToggle, deleteLabel, found, nextShown } from "./logic.ts";

const list = [
  { id: "a", title: "Hadithi ya Mbweha" },
  { id: "b", title: "Ève et le renard" },
  { id: "c", title: "" },
];

test("a text is found by any of its words, accents aside", () => {
  assert.deepEqual(found(list, "eve REN").map((t) => t.id), ["b"]);
  assert.deepEqual(found(list, "").map((t) => t.id), ["a", "b", "c"]);
  assert.deepEqual(found(list, "untitled").map((t) => t.id), ["c"]);
});

test("another text is shown when the one on screen goes", () => {
  assert.equal(nextShown(list, new Set(["a"]), "b"), "b");
  assert.equal(nextShown(list, new Set(["b"]), "b"), "c");
  assert.equal(nextShown(list, new Set(["b", "c"]), "c"), "a");
  assert.equal(nextShown(list, new Set(["a", "b", "c"]), "a"), null);
  assert.equal(nextShown(list, new Set(["a"]), null), null);
});

test("deleting says what went and how to get it back", () => {
  assert.equal(deleteLabel(0), "Delete the chosen texts");
  assert.equal(deleteLabel(1), "Delete 1 text");
  assert.deepEqual(deletedLines([list[2]!]), ["Deleted «(untitled)».", "Bring it back any time under Deleted texts."]);
  assert.deepEqual(deletedLines(list), ["Deleted 3 texts.", "Bring them back any time under Deleted texts."]);
  assert.equal(deletedToggle(1200), "Deleted texts (1,200)");
});
