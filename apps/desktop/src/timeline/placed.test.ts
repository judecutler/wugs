import assert from "node:assert/strict";
import { test } from "node:test";
import type { SegmentRow, TierRow } from "../api";
import { fixedWhy, followsWhy, hostAt, placed, timedTrack } from "./placed.ts";

const seg = (id: string, tier: string, at: [number, number] | null, parent: string | null = null): SegmentRow => ({ id, tier, startMs: at?.[0] ?? null, endMs: at?.[1] ?? null, content: id, pos: id, parent, machine: null });
const tier = (id: string, kind: string, parent: string | null = null): TierRow => ({ id, name: id, kind, role: null, language: null, parent });
const tiers = [tier("utt", "time-aligned"), tier("words", "symbolic-subdivision", "utt"), tier("gloss", "symbolic-association", "words"), tier("free", "symbolic-association", "utt")];
const segs = [seg("u1", "utt", [1000, 4000]), seg("u2", "utt", [5000, 6000]), seg("w1", "words", null, "u1"), seg("w2", "words", null, "u1"), seg("w3", "words", null, "u1"), seg("g2", "gloss", null, "w2"), seg("f1", "free", null, "u1")];

test("an annotation with no times stands over what it belongs to, sharing it with its siblings", () => {
  const at = new Map(placed(segs).map((s) => [s.id, [s.startMs, s.endMs, s.follows]]));
  assert.deepEqual(at.get("f1"), [1000, 4000, "u1"]);
  assert.deepEqual([at.get("w1"), at.get("w2"), at.get("w3")], [[1000, 2000, "u1"], [2000, 3000, "u1"], [3000, 4000, "u1"]]);
  // A gloss stands under its word, two steps from the recording.
  assert.deepEqual(at.get("g2"), [2000, 3000, "w2"]);
  assert.deepEqual(at.get("u1"), [1000, 4000, undefined]);
});

test("nothing is placed without a timed segment above it, and a ring does not hang", () => {
  const odd = placed([seg("u", "utt", null), seg("f", "free", null, "u"), seg("x", "free", null, "gone"), seg("a", "words", null, "b"), seg("b", "words", null, "a")]);
  assert.ok(odd.every((s) => s.startMs === null && s.follows === undefined));
  // A child with times of its own keeps them (ELAN's time subdivisions).
  assert.deepEqual(placed([seg("u", "utt", [0, 100]), seg("p", "words", [10, 20], "u")])[1], seg("p", "words", [10, 20], "u"));
});

test("what cannot be drawn or moved says why and what to do instead", () => {
  assert.equal(followsWhy(tiers[0], tiers), null);
  assert.match(followsWhy(tiers[3], tiers) ?? "", /«free» follows «utt».*Double-click under a segment of «utt»/u);
  assert.match(followsWhy(tiers[1], tiers) ?? "", /«words» divides the segments of «utt»/u);
  const all = placed(segs);
  assert.match(fixedWhy(all[6]!, segs, tiers) ?? "", /belongs to on «utt»/u);
  assert.equal(fixedWhy(all[0]!, segs, tiers), null);
});

test("a whole-track tool works on the track with the times", () => {
  assert.deepEqual(["gloss", "free", "utt", "gone"].map((t) => timedTrack(t, tiers)), ["utt", "utt", "utt", "gone"]);
  const ring = [tier("a", "symbolic-association", "b"), tier("b", "symbolic-association", "a")];
  assert.equal(typeof timedTrack("a", ring), "string");
});

test("a new annotation goes under a segment that has none yet", () => {
  const all = placed(segs);
  assert.equal(hostAt(tiers[3], all, 5500)?.id, "u2");
  assert.equal(hostAt(tiers[3], all, 1500), null, "u1 has its translation");
  assert.equal(hostAt(tiers[3], all, 4500), null, "a pause");
  assert.equal(hostAt(tiers[2], all, 1500)?.id, "w1", "under a word that is itself placed");
  assert.equal(hostAt(tiers[1], all, 5500), null, "not on a track that divides");
});
