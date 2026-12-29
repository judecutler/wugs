import assert from "node:assert/strict";
import { test } from "node:test";
import { addLabel, chosenFirst, judgedNote, leftLine, listed, pageLine, pageNote, progressLine, shows, sitesFrom, timeNote, type Job, type Page } from "./logic.ts";

const none = { robots: 0, reserved: 0, short: 0, duplicate: 0, other: 0, failed: 0 };
const job: Job = { exists: true, running: true, seeds: ["https://a.org/"], maxPages: 200, delaySeconds: 3, asked: 1200, kept: 1, waiting: 40, left: none, ended: "" };
const page = (over: Partial<Page>): Page => ({ url: "https://a.org/1", title: "One", site: "a.org", date: "2025-03-04", licence: "", words: 1200, reads: "yes", foreign: 0, repeated: 0, sample: "", like: "", here: false, ...over });

test("where a gathering stands, in words", () => {
  assert.deepEqual(sitesFrom(" a.org\nb.org, a.org\n"), ["a.org", "b.org"]);
  assert.equal(progressLine(job), "Gathering… 1 page with text, 1,200 pages read, 40 still to read.");
  assert.match(progressLine({ ...job, running: false }), /^It stopped when wugs closed\./u);
  assert.match(progressLine({ ...job, running: false, ended: "It has read every page it could find." }), /^It has read every page/u);
  assert.equal(leftLine(none), "");
  assert.equal(leftLine({ ...none, short: 3, robots: 1 }), "Left out: 3 with too little text, 1 the site closes to programs.");
  assert.match(timeNote(1, 200, 3), /^About 10 minutes/u);
  assert.match(timeNote(2, 2000, 10), /^About 3 hours/u);
});

test("new pages in the language are ticked, and only those", () => {
  const r = { judged: true, pages: [page({}), page({ url: "2", reads: "unsure" }), page({ url: "3", reads: "no" }), page({ url: "4", here: true }), page({ url: "5", like: "https://a.org/1" })] };
  assert.deepEqual(chosenFirst(r), ["https://a.org/1"]);
  assert.deepEqual(shows(r).map((s) => s.label), ["Like your texts (3)", "Not sure (1)", "Another language (1)", "All (5)"]);
  assert.deepEqual(listed(r, "no").map((p) => p.url), ["3"]);
  assert.equal(addLabel(r, new Set(["https://a.org/1", "2"])), "Add 2 pages (2,400 words)");
  assert.equal(addLabel(r, new Set()), "Add the chosen pages");
  const blind = { judged: false, pages: [page({ reads: "unknown" })] };
  assert.deepEqual(chosenFirst(blind), ["https://a.org/1"]);
  assert.deepEqual(shows(blind).map((s) => s.id), ["all"]);
  assert.match(judgedNote(blind), /too little text/u);
});

test("a page says what it is and what was left out of it", () => {
  assert.equal(pageLine(page({})), "a.org · 2025-03-04 · 1,200 words · no licence named");
  assert.equal(pageNote(page({})), "");
  assert.equal(pageNote(page({ foreign: 1, repeated: 2 })), "1 paragraph in another language left out. 2 lines the site repeats on many pages left out.");
  assert.match(pageNote(page({ here: true, like: "https://a.org/9" })), /^Already in the project\. Nearly the same as/u);
});
