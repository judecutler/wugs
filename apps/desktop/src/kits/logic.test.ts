import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { addsFor, bundleLines, describeLayout, kitNotes, placementsFrom, withoutPanel, type Kit, type Placement, type SerializedLayout, authorsFrom, kitFileLines, publishGaps, publishNote, sharingOf } from "./logic.ts";

const tongues: Placement[] = [
  { panel: "timeline" },
  { panel: "media", place: "left", of: "timeline", width: 260 },
  { panel: "texts", place: "tab", of: "media" },
  { panel: "lexicon", place: "right", of: "timeline", width: 320 },
  { panel: "transcribe", place: "below", of: "timeline", height: 260 },
];

test("placements become addPanel calls", () => {
  assert.deepEqual(addsFor(tongues, () => true), [
    { id: "timeline", inactive: false },
    { id: "media", position: { referencePanel: "timeline", direction: "left" }, initialWidth: 260, inactive: false },
    { id: "texts", position: { referencePanel: "media", direction: "within" }, inactive: true },
    { id: "lexicon", position: { referencePanel: "timeline", direction: "right" }, initialWidth: 320, inactive: false },
    { id: "transcribe", position: { referencePanel: "timeline", direction: "below" }, initialHeight: 260, inactive: false },
  ]);
});

test("a left-out panel does not drop the ones placed against it", () => {
  const adds = addsFor(tongues, (p) => p !== "media");
  assert.deepEqual(
    adds.map((a) => [a.id, a.position?.referencePanel, a.position?.direction]),
    [
      ["timeline", undefined, undefined],
      ["texts", "timeline", "within"],
      ["lexicon", "timeline", "right"],
      ["transcribe", "timeline", "below"],
    ],
  );
  const noFirst = addsFor(tongues, (p) => p !== "timeline");
  assert.equal(noFirst[0].id, "media");
  assert.equal(noFirst[0].position, undefined);
  assert.ok(noFirst.slice(1).every((a) => a.position !== undefined));
});

test("a size only applies along its split", () => {
  const [, a] = addsFor([{ panel: "a" }, { panel: "b", place: "below", of: "a", width: 300 }], () => true);
  assert.equal(a.initialWidth, undefined);
});

const leaf = (views: string[], size?: number, activeView?: string) => ({ type: "leaf" as const, data: { views, activeView }, size });

test("a live arrangement turns back into placements, level by level", () => {
  // [media|texts] | [timeline over (transcribe | gloss)] | [lexicon|search]
  const live: SerializedLayout = {
    grid: {
      orientation: "HORIZONTAL",
      root: {
        type: "branch",
        data: [
          leaf(["media", "texts"], 260, "texts"),
          { type: "branch", size: 900, data: [leaf(["timeline"], 500), { type: "branch", size: 260, data: [leaf(["transcribe"], 450), leaf(["gloss"], 450)] }] },
          leaf(["lexicon", "search"], 320),
        ],
      },
    },
  };
  const { layout, active } = placementsFrom(live);
  assert.deepEqual(layout, [
    { panel: "media" },
    { panel: "timeline", place: "right", of: "media", width: 900 },
    { panel: "lexicon", place: "right", of: "timeline", width: 320 },
    { panel: "texts", place: "tab", of: "media" },
    { panel: "transcribe", place: "below", of: "timeline", height: 260 },
    { panel: "search", place: "tab", of: "lexicon" },
    { panel: "gloss", place: "right", of: "transcribe", width: 450 },
  ]);
  assert.deepEqual(active, ["texts"]);
  // Every placement names an anchor placed before it, so it replays.
  const seen = new Set<string>();
  for (const p of layout) {
    if (p.of !== undefined) assert.ok(seen.has(p.of), `${p.panel} placed against ${p.of} before it exists`);
    seen.add(p.panel);
  }
});

test("an empty dock has no placements", () => {
  assert.deepEqual(placementsFrom({ grid: { orientation: "HORIZONTAL", root: { type: "branch", data: [] } } }), { layout: [], active: [] });
});

test("sizes are clamped to what a kit file accepts", () => {
  const { layout } = placementsFrom({
    grid: { orientation: "VERTICAL", root: { type: "branch", data: [leaf(["a"], 10), leaf(["b"], 9999.4)] } },
  });
  assert.deepEqual(layout[1], { panel: "b", place: "below", of: "a", height: 4000 });
});

const full: Placement[] = [
  ...tongues,
  { panel: "gloss", place: "right", of: "transcribe" },
  { panel: "conflicts", place: "right", of: "gloss", width: 320 },
];

test("removing a panel hands its spot to the first panel beside it", () => {
  // Gloss and Conflicts stay on the bottom row: Gloss takes Transcribe's spot.
  assert.deepEqual(withoutPanel(full, "transcribe"), [
    { panel: "timeline" },
    { panel: "media", place: "left", of: "timeline", width: 260 },
    { panel: "texts", place: "tab", of: "media" },
    { panel: "lexicon", place: "right", of: "timeline", width: 320 },
    { panel: "gloss", place: "below", of: "timeline", height: 260 },
    { panel: "conflicts", place: "right", of: "gloss", width: 320 },
  ]);
  // Only a tab was placed against Media, so it keeps the left column.
  assert.deepEqual(withoutPanel(tongues, "media").slice(0, 2), [
    { panel: "timeline" },
    { panel: "texts", place: "left", of: "timeline", width: 260 },
  ]);
  // The first panel: the first one beside it fills the workspace instead.
  assert.deepEqual(withoutPanel(tongues, "timeline"), [
    { panel: "media" },
    { panel: "texts", place: "tab", of: "media" },
    { panel: "lexicon", place: "right", of: "media", width: 320 },
    { panel: "transcribe", place: "below", of: "media", height: 260 },
  ]);
  assert.equal(withoutPanel(tongues, "nowhere"), tongues);
  assert.deepEqual(withoutPanel([{ panel: "a" }], "a"), []);
  assert.deepEqual(withoutPanel(full, "conflicts"), full.slice(0, -1));
  // A tab's group survives it: what was placed against the tab stays beside that group.
  assert.deepEqual(
    withoutPanel(
      [{ panel: "timeline" }, { panel: "lexicon", place: "right", of: "timeline" }, { panel: "elicit", place: "tab", of: "lexicon" }, { panel: "gloss", place: "below", of: "elicit" }],
      "elicit",
    ),
    [{ panel: "timeline" }, { panel: "lexicon", place: "right", of: "timeline" }, { panel: "gloss", place: "below", of: "lexicon" }],
  );
});

test("every panel can be removed and the rest still replays", () => {
  for (const p of full) {
    const rest = withoutPanel(full, p.panel);
    assert.equal(rest.length, full.length - 1);
    const seen = new Set<string>();
    rest.forEach((q, i) => {
      if (i === 0) assert.equal(q.of, undefined, `${p.panel}: first placement anchored`);
      else assert.ok(q.of !== undefined && seen.has(q.of), `${p.panel}: ${q.panel} placed against ${q.of} before it exists`);
      seen.add(q.panel);
    });
  }
});

test("layouts read as sentences", () => {
  const title = (p: string) => p[0].toUpperCase() + p.slice(1);
  assert.deepEqual(describeLayout(tongues.slice(0, 3), title), [
    "Timeline fills the workspace",
    "Media to the left of Timeline, 260 px",
    "Texts as a tab with Media",
  ]);
});

test("notes name what this version cannot give", () => {
  const kit: Kit = {
    id: "k",
    name: "K",
    subtitle: "",
    version: "",
    description: "",
    tools: ["lexicon", "treebank"],
    layout: [{ panel: "lexicon" }, { panel: "search", place: "tab", of: "lexicon" }, { panel: "conflicts", place: "tab", of: "lexicon" }, { panel: "map", place: "tab", of: "lexicon" }],
    active: [],
  };
  const known = (p: string) => ["lexicon", "search", "conflicts"].includes(p);
  const platform = (p: string) => p === "conflicts";
  assert.deepEqual(kitNotes(kit, known, platform), [
    "Names tools this version does not have: treebank.",
    "Places panels the kit does not turn on, so they stay closed: search.",
    "Places panels this version does not have: map.",
  ]);
});

test("a bundle reads in words", () => {
  const lines = bundleLines({
    license: "MPL-2.0",
    source: "https://github.com/x/kit",
    authors: ["A. Linguist"],
    summary: "Corpus tools.",
    requires: [{ kind: "model", id: "udpipe1-en", version: "1.0", filesSha256: "a".repeat(64), capability: "morphosyntax", recommended: true, why: "Tags English" }],
    examples: "examples/sample/",
  });
  assert.deepEqual(lines, [
    "Corpus tools.",
    "By A. Linguist; licence MPL-2.0.",
    "Published at https://github.com/x/kit.",
    "Model udpipe1-en 1.0 for morphosyntax (recommended; another provider can be chosen): Tags English",
    "Comes with an example project (examples/sample/).",
  ]);
  assert.ok(bundleLines({ license: "", source: "", authors: [], summary: "", requires: [] }).includes("Relies on no other packages."));
});

test("a kit file's install screen says what comes with it", () => {
  const lines = kitFileLines({
    kit: { name: "Field", version: "0.2.0", subtitle: "Fieldwork" },
    license: "MPL-2.0",
    authors: ["A. Tester"],
    summary: "Shared with a classmate.",
    requires: [
      { kind: "dataset", id: "tagset", version: "1.0", why: "", capability: null, inFile: true, bytes: 3 << 20 },
      { kind: "model", id: "udpipe-en", version: "2.5", why: "", capability: "morphosyntax", inFile: false, bytes: 0 },
    ],
    examples: true,
    listed: true,
  });
  assert.equal(lines[0], "Field — Fieldwork, version 0.2.0.");
  assert.equal(lines[2], "By A. Tester; licence MPL-2.0.");
  assert.equal(lines[3], "Dataset tagset 1.0: in the file (3.0 MB), checked against the kit's hash.");
  assert.match(lines[4]!, /^Model udpipe-en 2.5 for morphosyntax: not in the file/);
  assert.equal(lines.at(-1), "Not signed: wugs cannot say who made it. Install kits from people you trust.");
});

test("every kit file in the repository names only panels this build has", () => {
  const registry = readFileSync(new URL("../panels/registry.ts", import.meta.url), "utf8");
  const panels = new Set([...registry.matchAll(/^  ([a-z]+): [a-zA-Z]+Panel,$/gmu)].map((m) => m[1]!));
  assert.ok(panels.size > 40);
  const kits = new URL("../../../../kits/", import.meta.url);
  let seen = 0;
  for (const kit of readdirSync(kits)) {
    const toml = readFileSync(new URL(`${kit}/kit.toml`, kits), "utf8");
    const enabled = /enabled = \[([^\]]*)\]/u.exec(toml)![1]!.replace(/#.*$/gmu, "");
    const tools = [...enabled.matchAll(/"([^"]+)"/gu)].map((m) => m[1]!);
    for (const t of tools) assert.ok(panels.has(t), `${kit}: ${t}`);
    for (const m of toml.matchAll(/panel = "([^"]+)"/gu)) assert.ok(tools.includes(m[1]!) || ["conflicts", "devices", "kits", "packages", "help"].includes(m[1]!), `${kit} places ${m[1]}, which it does not offer`);
    seen += 1;
  }
  assert.ok(seen >= 4);
});

test("what a kit needs before it is published", () => {
  assert.deepEqual(authorsFrom(" Ana  Ruiz; B. Lee, "), ["Ana Ruiz", "B. Lee"]);
  const none = sharingOf(undefined);
  assert.deepEqual(none, { license: "", source: "", authors: [], summary: "" });
  assert.equal(publishNote(publishGaps({ version: "" }, none)), "To publish this kit, fill in a version, who made it, a summary, a licence and the address of its GitHub repository.");
  const full = { license: "CC-BY-4.0", source: "https://github.com/ana/kit", authors: ["Ana"], summary: "For tone." };
  assert.deepEqual(publishGaps({ version: "1.0" }, full), []);
  assert.match(publishNote([]), /^Ready\./u);
  assert.equal(publishNote(publishGaps({ version: "1.0" }, { ...full, source: "https://example.com/ana/kit" })), "To publish this kit, fill in the address of its GitHub repository.");
});
