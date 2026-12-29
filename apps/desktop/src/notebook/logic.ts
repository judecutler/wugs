// The Notebook: results kept with a note, and the page they make. Pure,
// npm-tested. Kept results may come from another device, so nothing here
// ever treats one as HTML: tables are built cell by cell, and pictures are
// shown as images, where a script in one cannot run.

export type Holds = "note" | "table" | "text" | "svg" | "png";
export type Entry = { id: string; heading: string; note: string; holds: Holds; kept: string; from: string; said: string; made: string; version: string };
export type Notebook = { title: string; by: string; entries: Entry[] };
/** Something copied or saved lately, not kept yet. */
export type Recent = { key: number; holds: Holds; kept: string; heading: string; panel: string; said: string };

export const SHOWN_RECENT = 6;
/** Rows drawn in the panel, and printed openly on the page (the rest fold). */
export const PANEL_ROWS = 12;
export const PAGE_ROWS = 40;

export const rowsOf = (tsv: string): string[][] => tsv.replace(/\r\n?/gu, "\n").replace(/\n+$/u, "").split("\n").map((l) => l.split("\t"));

/** What copied text is: a table when most lines share its columns, text when it has several lines, else not worth offering. */
export function holdsOf(text: string): "table" | "text" | null {
  const rows = rowsOf(text);
  if (rows.length < 2) return null;
  const columns = rows[0]!.length;
  if (columns > 1 && rows.filter((r) => r.length > 1).length * 2 > rows.length) return "table";
  return "text";
}

export function sizeLine(r: { holds: Holds; kept: string }): string {
  if (r.holds === "table") {
    const n = rowsOf(r.kept).length - 1;
    return `table, ${n.toLocaleString("en")} ${n === 1 ? "row" : "rows"}`;
  }
  if (r.holds === "text") return `text, ${rowsOf(r.kept).length} lines`;
  return r.holds === "note" ? "note" : "picture";
}

/** Where a result came from and how it was made. */
export function madeLine(e: Pick<Entry, "from" | "said" | "made" | "version">): string {
  const made = [e.from, e.made === "" ? "" : `made ${e.made}`, e.version === "" ? "" : `with wugs ${e.version}`].filter((s) => s !== "").join(", ");
  return [made === "" ? "" : `${made}.`, e.said].filter((s) => s !== "").join(" ");
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/** UTF-8 as base64, without the browser's Latin-1 `btoa`. */
export function base64(text: string): string {
  const b = new TextEncoder().encode(text);
  let out = "";
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i]! << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += B64[n >> 18]! + B64[(n >> 12) & 63]! + (i + 1 < b.length ? B64[(n >> 6) & 63]! : "=") + (i + 2 < b.length ? B64[n & 63]! : "=");
  }
  return out;
}

/** A picture as an address an `<img>` shows; "" when it is not one. */
export function pictureUrl(e: { holds: Holds; kept: string }): string {
  if (e.holds === "svg") return `data:image/svg+xml;base64,${base64(e.kept)}`;
  if (e.holds === "png" && /^[A-Za-z0-9+/=\s]+$/u.test(e.kept)) return `data:image/png;base64,${e.kept.replace(/\s/gu, "")}`;
  return "";
}

const esc = (s: string): string => s.replace(/[&<>"]/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** A typed note as paragraphs; web addresses become links, nothing else is read as markup. */
export const paragraphs = (note: string): string =>
  note
    .split(/\n\s*\n/u)
    .map((p) => p.trim())
    .filter((p) => p !== "")
    .map((p) => `<p>${esc(p).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]]/gu, (u) => `<a href="${u}">${u}</a>`).replace(/\n/gu, "<br>")}</p>`)
    .join("\n");

const numeric = (rows: readonly string[][], c: number): boolean => rows.length > 0 && rows.every((r) => /^[−\-+]?[\d.,]*\d%?$|^$|^—$/u.test((r[c] ?? "").trim())) && rows.some((r) => (r[c] ?? "").trim() !== "");

function table(tsv: string): string {
  const [head = [], ...body] = rowsOf(tsv);
  const right = head.map((_, c) => numeric(body, c));
  const cell = (tag: string) => (v: string, c: number) => `<${tag}${right[c] === true ? ' class="n"' : ""}>${esc(v)}</${tag}>`;
  const lines = (rows: readonly string[][]) => rows.map((r) => `<tr>${r.map(cell("td")).join("")}</tr>`).join("\n");
  const top = `<thead><tr>${head.map(cell("th")).join("")}</tr></thead>`;
  const open = `<div class="wide"><table>${top}<tbody>\n${lines(body.slice(0, PAGE_ROWS))}\n</tbody></table></div>`;
  if (body.length <= PAGE_ROWS) return open;
  const rest = body.slice(PAGE_ROWS);
  return `${open}\n<details><summary>${rest.length.toLocaleString("en")} more ${rest.length === 1 ? "row" : "rows"}</summary><div class="wide"><table>${top}<tbody>\n${lines(rest)}\n</tbody></table></div></details>`;
}

const STYLE = `
:root { color-scheme: light; }
body { max-width: 44rem; margin: 3rem auto; padding: 0 1.25rem; font: 1.05rem/1.6 "Charis SIL", "Gentium Plus", Georgia, serif; color: #1b1a17; background: #fff; }
h1 { font-size: 2rem; line-height: 1.2; margin: 0 0 .25rem; }
h2 { font-size: 1.3rem; margin: 2.5rem 0 .5rem; }
.by, .made { color: #5b564b; }
.by { margin: 0 0 2rem; }
.made { font-size: .85rem; margin: .5rem 0 0; }
.wide { overflow-x: auto; }
table { border-collapse: collapse; font-size: .92rem; margin: 1rem 0 .25rem; }
th, td { padding: .25rem .9rem .25rem 0; text-align: left; vertical-align: top; border-bottom: 1px solid #e4dfd2; }
th { border-bottom-color: #1b1a17; }
.n { text-align: right; font-variant-numeric: tabular-nums; }
pre { white-space: pre-wrap; font: .95rem/1.5 "Charis SIL", "Gentium Plus", "DejaVu Sans Mono", monospace; }
img { max-width: 100%; height: auto; }
details { margin: .5rem 0; }
footer { margin-top: 3rem; padding-top: 1rem; border-top: 1px solid #e4dfd2; font-size: .85rem; color: #5b564b; }
@media print { body { margin: 0; max-width: none; } h2 { break-after: avoid; } table, img { break-inside: avoid; } }
`;

/** The notebook as one web page that needs no other file. */
export function notebookPage(n: Notebook, language: string, day: string): string {
  const title = n.title === "" ? "Notebook" : n.title;
  const parts = n.entries.map((e) => {
    const url = pictureUrl(e);
    const body = e.holds === "table" ? table(e.kept) : e.holds === "text" ? `<pre>${esc(e.kept)}</pre>` : url !== "" ? `<img src="${url}" alt="${esc(e.heading === "" ? "Figure" : e.heading)}">` : "";
    const made = e.holds === "note" ? "" : `<p class="made">${esc(madeLine(e))}</p>`;
    return `<section>\n${e.heading === "" ? "" : `<h2>${esc(e.heading)}</h2>\n`}${paragraphs(e.note)}\n${body}\n${made}\n</section>`;
  });
  const by = [n.by, language, day].filter((s) => s !== "").map(esc).join(" · ");
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>${STYLE}</style>\n</head>\n<body>\n<h1>${esc(title)}</h1>\n<p class="by">${by}</p>\n${parts.join("\n")}\n<footer>Tables and figures made with <a href="https://github.com/judecutler/wugs">wugs</a>, open tools for linguists. Each says when it was made and what it was counted over.</footer>\n</body>\n</html>\n`;
}

/** The notebook as Markdown, for a blog or a README; pictures are named, since Markdown cannot hold them. */
export function notebookMarkdown(n: Notebook): string {
  const cell = (s: string) => s.replace(/\|/gu, "\\|");
  const parts = n.entries.map((e) => {
    const out = [e.heading === "" ? "" : `## ${e.heading}`, e.note.trim()];
    if (e.holds === "table") {
      const [head = [], ...body] = rowsOf(e.kept);
      out.push([head, head.map(() => "---"), ...body].map((r) => `| ${r.map(cell).join(" | ")} |`).join("\n"));
    } else if (e.holds === "text") out.push(`\`\`\`\n${e.kept}\n\`\`\``);
    else if (e.holds !== "note") out.push(`*(figure: ${e.heading === "" ? e.from : e.heading})*`);
    if (e.holds !== "note") out.push(`*${madeLine(e)}*`);
    return out.filter((s) => s !== "" && s !== "**").join("\n\n");
  });
  return `${[`# ${n.title === "" ? "Notebook" : n.title}`, n.by, ...parts].filter((s) => s !== "").join("\n\n")}\n`;
}
