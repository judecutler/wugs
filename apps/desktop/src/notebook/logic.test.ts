import assert from "node:assert/strict";
import { test } from "node:test";
import { base64, holdsOf, madeLine, notebookMarkdown, notebookPage, PAGE_ROWS, paragraphs, pictureUrl, sizeLine, type Entry } from "./logic.ts";

const entry = (over: Partial<Entry>): Entry => ({ id: "n1", heading: "Signs", note: "", holds: "table", kept: "Sign\tUses\nka\t12\nti\t3", from: "Signs", said: "38 signs in 412 words.", made: "2026-12-30", version: "0.1.0", ...over });

test("a table, text and a single word are told apart", () => {
  assert.equal(holdsOf("a\tb\n1\t2\n"), "table");
  assert.equal(holdsOf("(1) ka-ti\n    dog-PL"), "text");
  assert.equal(holdsOf("one word"), null);
  assert.equal(holdsOf("a\tb"), null);
  assert.equal(sizeLine(entry({})), "table, 2 rows");
  assert.equal(sizeLine(entry({ holds: "svg" })), "picture");
});

test("where a result came from is said in one line", () => {
  assert.equal(madeLine(entry({})), "Signs, made 2026-12-30, with wugs 0.1.0. 38 signs in 412 words.");
  assert.equal(madeLine({ from: "", said: "", made: "", version: "" }), "");
});

test("base64 agrees with the platform's, for any script", () => {
  for (const s of ["", "a", "ab", "abc", "ŋai 𐘀 é", "<svg/>"]) assert.equal(base64(s), Buffer.from(s, "utf8").toString("base64"), s);
});

test("the page holds every entry and runs nothing that was kept", () => {
  const evil = '<img src=x onerror=alert(1)>"&';
  const rows = ["w\tn", ...Array.from({ length: PAGE_ROWS + 2 }, (_, i) => `w${i}\t${i}`)].join("\n");
  const html = notebookPage(
    {
      title: evil,
      by: "A. Tester",
      entries: [
        entry({ heading: evil, note: `${evil}\n\nSee https://example.org/a?b=1&c=2.`, kept: `a\t${evil}\nb\t1`, said: evil }),
        entry({ kept: rows }),
        entry({ holds: "text", kept: evil }),
        entry({ holds: "svg", kept: "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>" }),
        entry({ holds: "png", kept: "javascript:alert(1)" }),
      ],
    },
    "Kanu",
    "2026-12-30",
  );
  assert.ok(!html.includes("<img src=x") && !html.includes("<script") && !html.includes("javascript:"));
  assert.ok(html.includes("A. Tester · Kanu · 2026-12-30"));
  assert.ok(html.includes('<a href="https://example.org/a?b=1&amp;c=2">'));
  assert.ok(html.includes("<summary>2 more rows</summary>"));
  assert.ok(html.includes('<td class="n">1</td>'));
  assert.equal(html.match(/<img /gu)?.length, 1);
  assert.equal(pictureUrl(entry({ holds: "table" })), "");
  assert.equal(paragraphs(" \n\n "), "");
});

test("the same as Markdown", () => {
  const md = notebookMarkdown({ title: "Two scripts", by: "", entries: [entry({ note: "Too many signs.", kept: "a|b\tn\nx\t1" }), entry({ heading: "", holds: "note", note: "Next: Linear B." }), entry({ heading: "Plot", holds: "png", kept: "AA==" })] });
  assert.equal(md, "# Two scripts\n\n## Signs\n\nToo many signs.\n\n| a\\|b | n |\n| --- | --- |\n| x | 1 |\n\n*Signs, made 2026-12-30, with wugs 0.1.0. 38 signs in 412 words.*\n\nNext: Linear B.\n\n## Plot\n\n*(figure: Plot)*\n\n*Signs, made 2026-12-30, with wugs 0.1.0. 38 signs in 412 words.*\n");
});
