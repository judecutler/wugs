// Readings: hypotheses about what a script's signs stand for, each a list of
// values, and a test of one against chance. Any set of values turns some
// words into something that looks like a word; the more candidate words and
// the looser the comparison, the more of them. So the same values are dealt
// out again at random among the same signs, many times, and a reading counts
// for something only when it finds more words than those do. Words the
// reading was made from prove nothing and are left out, and every reading
// tried is counted, because one in twenty passes a 5% test by luck. Pure,
// npm-tested.
import { hash32, seeded, shuffle } from "./chance.ts";
import { signsOf, type SignMode, type Word } from "./signs.ts";

/** Kept with the project (src-tauri/src/readings.rs). */
export type Reading = {
  name: string;
  /** How words are cut into signs. */
  mode: SignMode;
  /** `sign = value` a line. */
  values: string;
  /** The words the reading was made from, one a line: never evidence for it. */
  madeFrom: string;
  /** The words to look for, `word<TAB>meaning` a line; empty = the lexicon's headwords. */
  candidates: string;
  /** What it claims and why, in the person's words. */
  note: string;
  /** The track it reads; empty = every transcription track. */
  track: string;
};

/** A test that was run, kept so that every try is counted. */
export type Tried = { id: string; reading: string; when: string; how: How | "grid"; found: number; words: number; expected: number; p: number };

export type Values = { of: Map<string, string>; problems: { line: number; message: string }[] };

/** Read `sign = value` lines (a tab does too). `;` starts a comment, `?` or nothing leaves a sign unread. */
export function parseValues(source: string): Values {
  const of = new Map<string, string>();
  const problems: Values["problems"] = [];
  source.split(/\r?\n/u).forEach((raw, i) => {
    const line = raw.replace(/;.*$/u, "").trim();
    if (line === "") return;
    const m = /^(\S+)\s*(?:=|\t|\s)\s*(.*)$/u.exec(line);
    if (m === null) {
      problems.push({ line: i + 1, message: "does not read as sign = value" });
      return;
    }
    const sign = m[1]!.normalize("NFC");
    const value = m[2]!.trim().normalize("NFC");
    if (/\s/u.test(value)) problems.push({ line: i + 1, message: "gives more than one value" });
    else if (of.has(sign)) problems.push({ line: i + 1, message: `gives «${sign}» a value again` });
    else if (value !== "" && value !== "?") of.set(sign, value);
  });
  return { of, problems };
}

/** The commonest signs as lines still to fill in. */
export const draftValues = (signs: readonly string[], at = 60): string => signs.slice(0, at).map((s) => `${s} = ?`).join("\n");

export type Read = { word: string; count: number; text: string; full: boolean };

/** Every word through the values, an unread sign kept in brackets. */
export function readWords(words: readonly Word[], mode: SignMode, values: ReadonlyMap<string, string>): Read[] {
  return words.map((w) => {
    const s = signsOf(w.word, mode);
    return { word: w.word, count: w.count, text: s.map((x) => values.get(x) ?? `[${x}]`).join(""), full: s.length > 0 && s.every((x) => values.has(x)) };
  });
}

/** How much of the text the values read. */
export function coverage(words: readonly Word[], mode: SignMode, values: ReadonlyMap<string, string>): { signs: number; read: number; words: number; full: number } {
  const out = { signs: 0, read: 0, words: 0, full: 0 };
  for (const w of words) {
    const s = signsOf(w.word, mode);
    if (s.length === 0) continue;
    const got = s.filter((x) => values.has(x)).length;
    out.signs += s.length * w.count;
    out.read += got * w.count;
    out.words += 1;
    if (got === s.length) out.full += 1;
  }
  return out;
}

export type Candidate = { word: string; meaning: string };

/** Candidate words, one a line, with a meaning after a tab, `=` or `:`. */
export function parseCandidates(source: string): Candidate[] {
  const out: Candidate[] = [];
  for (const raw of source.split(/\r?\n/u)) {
    const m = /^\s*([^\t=:]+?)\s*(?:[\t=:]\s*(.*?)\s*)?$/u.exec(raw);
    if (m && m[1] !== "") out.push({ word: m[1]!, meaning: m[2] ?? "" });
  }
  return out;
}

/** How a read word is compared with a candidate. */
export type How = "exact" | "near" | "consonants";
export const HOWS: readonly { id: How; label: string; title: string }[] = [
  { id: "exact", label: "The same word", title: "Letter for letter; capitals and accents aside" },
  { id: "near", label: "One sound apart at most", title: "One letter changed, added or left out, in words of four letters or more. Finds more by chance too." },
  { id: "consonants", label: "The same consonants", title: "Vowels left out on both sides, two consonants or more. Finds much more by chance too." },
];

const bare = (s: string): string => s.normalize("NFD").replace(/[\p{M}\p{P}\p{S}\s]/gu, "").toLowerCase().replace(/ς/gu, "σ");
const VOWELS = /[aeiouæœøəɛɔɪʊʌɑɒɐɨʉɯɤɘɵɜɞɶαεηιουω]/gu;
const HOLE = "\u0001";

/** A form's key under a comparison; empty when it is too short to compare. */
const keyOf = (s: string, how: How): string => {
  const b = bare(s);
  if (how !== "consonants") return b;
  const c = b.replace(VOWELS, "");
  return [...c].length >= 2 ? c : "";
};

export type Finder = (form: string) => Candidate | null;

/** Looks a read form up among the candidates. */
export function finder(candidates: readonly Candidate[], how: How): Finder {
  const exact = new Map<string, Candidate>();
  for (const c of candidates) {
    const k = keyOf(c.word, how);
    if (k !== "" && !exact.has(k)) exact.set(k, c);
  }
  if (how !== "near") return (form) => exact.get(keyOf(form, how)) ?? null;
  // One letter apart: the same word with a letter blanked, or left out of one side.
  const holes = new Map<string, Candidate>();
  const shorter = new Map<string, Candidate>();
  const cut = (k: string): { hole: string; less: string }[] => {
    const l = [...k];
    return l.map((_, i) => ({ hole: [...l.slice(0, i), HOLE, ...l.slice(i + 1)].join(""), less: [...l.slice(0, i), ...l.slice(i + 1)].join("") }));
  };
  for (const [k, c] of exact) {
    if ([...k].length < 4) continue;
    for (const x of cut(k)) {
      if (!holes.has(x.hole)) holes.set(x.hole, c);
      if (!shorter.has(x.less)) shorter.set(x.less, c);
    }
  }
  return (form) => {
    const k = keyOf(form, how);
    const same = exact.get(k);
    if (same) return same;
    if ([...k].length < 4) return null;
    const longer = shorter.get(k);
    if (longer) return longer;
    for (const x of cut(k)) {
      const near = holes.get(x.hole) ?? ([...x.less].length >= 4 ? exact.get(x.less) : undefined);
      if (near) return near;
    }
    return null;
  };
}

export type Setup = {
  words: readonly Word[];
  mode: SignMode;
  values: ReadonlyMap<string, string>;
  madeFrom: readonly string[];
  candidates: readonly Candidate[];
  how: How;
  /** Words of fewer signs are left out: short ones match anything. */
  minSigns: number;
};

/** At most this many different words are tested, the commonest first. */
const MAX_WORDS = 3000;

export type Hit = { word: string; count: number; text: string; candidate: Candidate };
export type Tester = {
  /** Different words read whole, long enough, and not what the reading was made from. */
  words: number;
  /** Words left out because the reading was made from them. */
  held: number;
  hits: Hit[];
  /** How many words the same values find when dealt out at random: among all
   * the signs, or only among signs about as common (the harder one to beat). */
  deal: (random: () => number, alike: boolean) => number;
};

/** Signs about as common, for the harder deal: this many in a group. */
const GROUP = 8;

export function tester(s: Setup): Tester {
  const held = new Set(s.madeFrom.map((w) => signsOf(w, s.mode).join("\u0001")).filter((k) => k !== ""));
  const find = finder(s.candidates, s.how);
  const uses = new Map<string, number>();
  const types = new Map<string, { word: string; count: number; signs: string[] }>();
  let left = 0;
  for (const w of s.words) {
    const signs = signsOf(w.word, s.mode);
    for (const x of signs) uses.set(x, (uses.get(x) ?? 0) + w.count);
    if (signs.length < s.minSigns || !signs.every((x) => s.values.has(x))) continue;
    const k = signs.join("\u0001");
    if (held.has(k)) {
      left += 1;
      continue;
    }
    const t = types.get(k);
    if (t) t.count += w.count;
    else types.set(k, { word: w.word, count: w.count, signs });
  }
  const list = [...types.values()].sort((a, b) => b.count - a.count || (a.word < b.word ? -1 : 1)).slice(0, MAX_WORDS);
  // Only signs the text uses are dealt to: a value on a sign never met is no part of the test.
  const signs = [...s.values.keys()].filter((x) => uses.has(x)).sort((a, b) => uses.get(b)! - uses.get(a)! || (a < b ? -1 : 1));
  const at = new Map(signs.map((x, i) => [x, i]));
  const cut = list.map((t) => t.signs.map((x) => at.get(x)!));
  const real = signs.map((x) => s.values.get(x)!);
  const hits: Hit[] = [];
  for (const t of list) {
    const text = t.signs.map((x) => s.values.get(x)!).join("");
    const candidate = find(text);
    if (candidate) hits.push({ word: t.word, count: t.count, text, candidate });
  }
  return {
    words: list.length,
    held: left,
    hits,
    deal: (random, alike) => {
      const v = [...real];
      if (!alike) shuffle(v, random);
      else
        for (let i = 0; i < v.length; i += GROUP) {
          // A short last group joins the one before.
          const end = v.length - (i + GROUP) < GROUP ? v.length : i + GROUP;
          shuffle(v, random, i, end);
          if (end === v.length) break;
        }
      let n = 0;
      for (const w of cut) {
        let text = "";
        for (const x of w) text += v[x]!;
        if (find(text)) n += 1;
      }
      return n;
    },
  };
}

export type Verdict = { found: number; words: number; held: number; expected: number; most: number; trials: number; p: number; pAlike: number; expectedAlike: number };

/** How often the deals do as well, counted with the reading itself as one deal, so it is never 0. */
export const chanceOf = (deals: readonly number[], got: number): number => (1 + deals.filter((x) => x >= got).length) / (1 + deals.length);

/** How a reading's finds stand against the deals. */
export function verdict(t: Tester, any: readonly number[], alike: readonly number[]): Verdict {
  const mean = (l: readonly number[]) => (l.length === 0 ? 0 : l.reduce((s, x) => s + x, 0) / l.length);
  const chance = (l: readonly number[]) => chanceOf(l, t.hits.length);
  return { found: t.hits.length, words: t.words, held: t.held, expected: mean(any), most: Math.max(0, ...any, ...alike), trials: any.length, p: chance(any), pAlike: chance(alike), expectedAlike: mean(alike) };
}

/** Both deals run at once (tests, and small corpora). */
export function runTest(s: Setup, trials = 999): Verdict {
  const t = tester(s);
  const random = seeded(seedOf(s));
  const any = Array.from({ length: trials }, () => t.deal(random, false));
  const alike = Array.from({ length: trials }, () => t.deal(random, true));
  return verdict(t, any, alike);
}

/** What makes two tests the same test: the words read, values, candidates, comparison, and what was
 * left out. More text makes a new test: looking again after every new text is trying again. */
export function testId(s: Setup): string {
  const parts = [s.mode, s.how, String(s.minSigns), [...s.values].map(([a, b]) => `${a}=${b}`).sort().join("\n"), s.candidates.map((c) => c.word).sort().join("\n"), [...s.madeFrom].sort().join("\n"), [...new Set(s.words.map((w) => w.word))].sort().join("\n")].join("\u0002");
  return `${hash32(parts).toString(16).padStart(8, "0")}${hash32(`${parts}\u0003`).toString(16).padStart(8, "0")}`;
}
const seedOf = (s: Setup): number => hash32(testId(s));
export const seedFor = seedOf;

/** The chance after `tried` different tests: with twenty tries, one passes 5% by luck (Bonferroni). */
export const afterTries = (p: number, tried: number): number => Math.min(1, p * Math.max(1, tried));

export const pct = (p: number): string => (p < 0.001 ? "less than 1 in 1,000" : p < 0.1 ? `about 1 in ${Math.round(1 / p).toLocaleString("en")}` : `${Math.round(100 * p)}%`);
/** Fewer testable words than this, and even a right reading may not show. */
export const FEW_WORDS = 20;

/** The result in words: what was found, what chance finds, and how far to believe it. */
export function verdictLines(v: Verdict, tried: number): { tone: "good" | "none" | "weak"; lines: string[] } {
  const held = v.held === 0 ? "" : ` ${v.held} ${v.held === 1 ? "word it was made from is" : "words it was made from are"} left out.`;
  if (v.words === 0) return { tone: "none", lines: [`No word can be tested: every one is too short, has an unread sign, or is what the reading was made from.${held}`] };
  const worst = Math.max(v.p, v.pAlike);
  const p = afterTries(worst, tried);
  const lines = [
    `${v.found} of ${v.words.toLocaleString("en")} words read whole are among the candidates.${held}`,
    `The same values dealt out at random find ${v.expected.toFixed(1)} on average, or ${v.expectedAlike.toFixed(1)} among signs about as common; the most in ${(2 * v.trials).toLocaleString("en")} deals was ${v.most}.`,
  ];
  const floor = worst <= 1 / (1 + v.trials) + 1e-12;
  const often = floor ? `None of the ${v.trials.toLocaleString("en")} random readings of either kind did this well, so chance does it at most 1 time in ${(v.trials + 1).toLocaleString("en")}` : `A random reading does this well ${pct(worst)}`;
  const tries = tried > 1 ? ` after counting the ${tried} different tests run in this project` : "";
  if (p <= 0.01) lines.push(`${often}${tried > 1 ? `, ${pct(p)}${tries}` : ""}. Chance is a poor explanation. Now test it on words nobody has looked at yet, and look for what else could explain it: candidates chosen to fit, or a language close to the right one.`);
  else if (p <= 0.05) lines.push(`${often}${tried > 1 ? `, ${pct(p)}${tries}` : ""}. That is a hint, not a result: more text or stricter comparison should make it stronger if it is right.`);
  else lines.push(`${often}${tried > 1 ? `, ${pct(p)}${tries}` : ""}. This is what chance looks like, so these words are no evidence for the reading.`);
  if (v.words < FEW_WORDS) lines.push(`Only ${v.words} ${v.words === 1 ? "word" : "words"} could be tested${p <= 0.01 ? ": a small base for a large claim." : ", so even a right reading might not show."}`);
  return { tone: p <= 0.01 ? "good" : p <= 0.05 ? "weak" : "none", lines };
}

export function hitsTsv(hits: readonly Hit[]): string {
  return ["word\tcount\treads\tcandidate\tmeaning", ...hits.map((x) => [x.word, x.count, x.text, x.candidate.word, x.candidate.meaning].join("\t"))].join("\n") + "\n";
}

/** Every test run in the project, newest first, for a paper's methods section. */
export function triedTsv(tried: readonly Tried[]): string {
  return ["when\treading\tcomparison\tfound\twords\texpected_by_chance\tp", ...tried.map((t) => [t.when, t.reading, t.how, t.found, t.words, t.expected.toFixed(2), t.p.toFixed(4)].join("\t"))].join("\n") + "\n";
}
