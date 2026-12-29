import assert from "node:assert/strict";
import { test } from "node:test";
import { actionLabel, detailsLine, indexLine, installedLines, requiresLine, shown, size, standingNote, updates, type PackageRow } from "./logic.ts";

const row = (over: Partial<PackageRow>): PackageRow => ({
  index: "https://a.org/catalogue.json",
  kind: "kit",
  id: "tone-work",
  version: "1.2.0",
  name: "Tone work",
  summary: "Pitch and melodies.",
  license: "CC-BY-4.0",
  authors: ["Ána Ruiz"],
  source: "https://github.com/ana/tone",
  bytes: 2048,
  files: 1,
  requires: [],
  standing: "new",
  installedVersion: "",
  edited: false,
  ...over,
});

test("packages are found by any of their words", () => {
  const rows = [row({}), row({ id: "b", name: "Signs", summary: "Scripts.", authors: ["Lee"], standing: "update" }), row({ id: "c", name: "Kin", standing: "installed" })];
  const ids = (q: string, s: "all" | "here" | "update" = "all") => shown(rows, q, s).map((r) => r.id);
  assert.deepEqual(ids("ana pitch"), ["tone-work", "c"]);
  assert.deepEqual(ids("ana kin"), ["c"]);
  assert.deepEqual(ids("", "here"), ["b", "c"]);
  assert.deepEqual(ids("", "update"), ["b"]);
  assert.equal(updates(rows), 1);
});

test("a card says what is here and what its button does", () => {
  assert.equal(detailsLine(row({})), "Version 1.2.0 · 2 KB · CC-BY-4.0 · by Ána Ruiz");
  assert.deepEqual([size(10), size(1.5 * 1024 * 1024), size(40 * 1024 * 1024)], ["under 1 KB", "1.5 MB", "40 MB"]);
  assert.equal(actionLabel(row({})), "Add");
  assert.equal(standingNote(row({})), "");
  const up = row({ standing: "update", installedVersion: "1.0" });
  assert.equal(actionLabel(up), "Update to 1.2.0");
  assert.equal(standingNote(up), "You have version 1.0.");
  assert.match(standingNote({ ...up, edited: true }), /keeps them as a separate kit/u);
  for (const standing of ["installed", "taken", "later"] as const) {
    assert.equal(actionLabel(row({ standing })), null);
    assert.notEqual(standingNote(row({ standing })), "");
  }
  assert.equal(requiresLine([["model", "udpipe-en", "1.0"]]), "Relies on udpipe-en 1.0 (model).");
});

test("what was done, and what an index holds, in words", () => {
  const done = { kit: { id: "t", name: "Tone work" }, updated: true, keptAs: "My tone (mine)", missing: [["model", "udpipe-en", "1.0"] as [string, string, string]], view: { indexes: [], packages: [] } };
  assert.deepEqual(installedLines(done), ["Updated Tone work.", "Your own changes are kept as «My tone (mine)».", "It relies on udpipe-en, not on this computer yet. Its other tools work."]);
  const i = { url: "", readAt: null, packages: 0, leftOut: 0, problem: "", public: false };
  assert.equal(indexLine(i), "Not read yet.");
  assert.equal(indexLine({ ...i, problem: "No network." }), "Not read yet. No network.");
  assert.match(indexLine({ ...i, readAt: 1_780_000_000, packages: 1, leftOut: 1, problem: "No network." }), /^1 package, read 2026-0\d-\d\d\. 1 more needs a newer wugs\. This is the list from then\. No network\.$/u);
});

test("every test file is run by npm test", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const script: string = JSON.parse(readFileSync("package.json", "utf8")).scripts.test;
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".test.ts"));
  assert.deepEqual(files.map((f) => `src/${f.replaceAll("\\", "/")}`).filter((f) => !script.split(" ").includes(f)), []);
});
