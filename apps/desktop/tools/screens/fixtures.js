// Synthetic backend answers for the screenshot harness, shaped after
// src/api.ts. Every name, word and recording here is made up: the language
// ("Tokari"), the people and the waveform. Loaded before mock-tauri.js.
(() => {
  const PROJECT = "01JC8R2V7Q5N3M4K6P9T0W1XYZ";
  const PROJECT_PATH = "/projects/field-trip-2026";
  const DAY = Date.UTC(2026, 10, 9, 14, 30);

  // Words of an invented syllabary (the Signs panel's grid): endings change
  // the vowel and keep the consonant, and a sign's vowel leans on what follows.
  const syllabary = () => {
    let seed = 7;
    const pick = (a) => a[(seed = (seed * 48271) % 2147483647) % a.length];
    const chance = (p) => pick([...Array(100).keys()]) < p * 100;
    const next = { a: ["r", "s"], e: ["k", "w"], i: ["t", "n"], o: ["m", "p"], u: ["n", "s"] };
    const words = new Set();
    for (let i = 0; i < 600; i++) {
      const signs = [];
      let c = pick([..."ptkmnrsw"]);
      for (let j = 0; j < 2 + (i % 2); j++) {
        const v = pick([..."aeiou"]);
        signs.push(c + v);
        c = chance(0.8) ? pick(next[v]) : pick([..."ptkmnrsw"]);
      }
      for (const v of "oai") if (chance(0.7)) words.add([...signs, c + v].join("-"));
    }
    return [...words].map((word) => ({ word, count: 1 }));
  };

  const projectInfo = { projectId: PROJECT, path: PROJECT_PATH, texts: 3, conflicts: 2, relocation: null };

  const texts = [
    { id: "t-count", title: "Counting to ten", kind: "elicitation", segments: 10, recording: "src-count" },
    { id: "t-fox", title: "The fox and the well", kind: "narrative", segments: 24, recording: "src-fox" },
    { id: "t-market", title: "Greetings at the market", kind: "conversation", segments: 7, recording: null },
  ];

  const tiers = [
    { id: "tier-utt", name: "utterance", kind: "time-aligned", role: "transcription", language: "x-tok", utterance: true },
    { id: "tier-tr", name: "translation", kind: "time-aligned", role: "translation", language: "en" },
  ];

  const seg = (id, tier, startMs, endMs, content, pos, machine = null) => ({ id, tier, startMs, endMs, content, pos, machine });
  const utterances = [
    seg("u01", "tier-utt", 620, 2480, "nikani ŋai toɾuma kesi", "a0"),
    seg("u02", "tier-utt", 2900, 4100, "kesi mopa", "a1"),
    seg("u03", "tier-utt", 4500, 5600, "liwa", "a2"),
    seg("u04", "tier-utt", 6000, 7300, "senu paki", "a3", { model: "wav2vec2-espeak", confidence: 0.81 }),
    seg("u05", "tier-utt", 7800, 8900, "ɾata", "a4", { model: "wav2vec2-espeak", confidence: 0.37 }),
    seg("u06", "tier-utt", 9400, 10700, "wuno tekal", "a5"),
    seg("u07", "tier-utt", 11200, 12600, "tekal ŋai", "a6"),
    seg("u08", "tier-utt", 13000, 14200, "", "a7"),
    seg("u09", "tier-utt", 14700, 16100, "", "a8"),
    seg("u10", "tier-utt", 16500, 18000, "nikani tekal", "a9"),
  ];
  const translations = [
    seg("r01", "tier-tr", 620, 2480, "I count: one, two, three.", "b0"),
    seg("r02", "tier-tr", 2900, 4100, "Three, four.", "b1"),
    seg("r03", "tier-tr", 4500, 5600, "Five.", "b2"),
    seg("r04", "tier-tr", 6000, 7300, "Six, seven.", "b3"),
    seg("r06", "tier-tr", 9400, 10700, "Nine, ten.", "b4"),
  ];
  const countingText = { id: "t-count", title: "Counting to ten", tiers, segments: [...utterances, ...translations] };
  const facsimile = {
    pages: [
      { source: "src-page1", label: "notebook p. 1.svg", path: "/project/blobs/page1.svg" },
      { source: "src-page2", label: "notebook p. 2.svg", path: "/project/blobs/page2.svg" },
    ],
    marked: [
      { segment: "u01", tier: "tier-utt", content: "nikani ŋai toɾuma kesi", area: { source: "src-page1", x: 0.08, y: 0.1, w: 0.8, h: 0.08 } },
      { segment: "u02", tier: "tier-utt", content: "kesi mopa", area: { source: "src-page1", x: 0.08, y: 0.22, w: 0.5, h: 0.08 } },
      { segment: "u03", tier: "tier-utt", content: "liwa", area: { source: "src-page2", x: 0.1, y: 0.1, w: 0.3, h: 0.08 } },
    ],
  };

  // The counting text as an ELAN file brings one: words that divide a sentence,
  // their glosses, and a free translation, none with times of its own.
  const elanText = () => {
    const top = tiers[0];
    const elan = [
      { id: "el-words", name: "words", kind: "symbolic-subdivision", role: null, language: null, parent: top.id },
      { id: "el-gloss", name: "gloss", kind: "symbolic-association", role: null, language: null, parent: "el-words" },
      { id: "el-free", name: "free translation", kind: "symbolic-association", role: "translation", language: "en", parent: top.id },
    ];
    const under = (id, tier, parent, content) => ({ id, tier, startMs: null, endMs: null, content, pos: id, parent, machine: null });
    const more = utterances.flatMap((x, i) => {
      const w = x.content.split(" ").filter((c) => c !== "");
      return [...w.flatMap((c, k) => [under(`${x.id}-w${k}`, "el-words", x.id, c), under(`${x.id}-g${k}`, "el-gloss", `${x.id}-w${k}`, ["one", "two", "three", "four"][k % 4])]), ...(i === 1 || w.length === 0 ? [] : [under(`${x.id}-f`, "el-free", x.id, `Sentence ${i + 1}, said slowly.`)])];
    });
    if (window.__WUGS_UNDER__) more.push(under("new-under", "el-free", window.__WUGS_UNDER__.segmentId, window.__WUGS_UNDER__.content));
    return { ...countingText, tiers: [top, ...elan], segments: [...utterances, ...more] };
  };

  const otherText = (t) => {
    const segments = Array.from({ length: t.segments }, (_, i) =>
      seg(`${t.id}-s${i}`, "tier-utt", 1000 + i * 2400, 3000 + i * 2400 - ((i * 337 + (i % 4) * 280) % 900), ["mopa tela wiripa", "kanu sele", "ŋai toɾu tela", "wiripa ni-kani"][i % 4], `c${i}`),
    );
    if (t.id === "t-fox" && window.__WUGS_PHONES__) {
      // A forced aligner's phones for the Durations panel's Rhythm: one sound a segment, pauses as sil.
      const phones = { id: "tier-phones", name: "phones (aligned)", kind: "time-aligned", role: "alignment", language: "x-tok" };
      const out = [];
      let at = 1000;
      "mopa tela wiripa sil kanu sele sil ŋai toɾu tela sil wiripa nikani".split(" ").forEach((w, wi) => {
        for (const [k, ch] of (w === "sil" ? ["sil"] : [...w]).entries()) {
          const ms = ch === "sil" ? 300 : "aeiou".includes(ch) ? 70 + ((wi * 7 + k * 13) % 5) * 22 : 55 + ((wi + k) % 3) * 15;
          out.push(seg(`${t.id}-p${out.length}`, "tier-phones", at, at + ms, ch, `p${out.length}`));
          at += ms;
        }
      });
      return { id: t.id, title: t.title, tiers: [tiers[0], phones], segments: [...segments, ...out] };
    }
    if (t.id !== "t-market") return { id: t.id, title: t.title, tiers: [tiers[0]], segments };
    // The market conversation was transcribed twice, for the Agreement panel:
    // the second hearing moves some boundaries, hears two words otherwise,
    // misses one turn and adds a short one.
    const second = { id: "tier-second", name: "second hearing", kind: "time-aligned", role: "transcription", language: "x-tok" };
    const heard = { 1: "kanu sela", 4: "ŋai toɾo tela" };
    const again = segments
      .filter((_, i) => i !== 5)
      .map((x, i0) => {
        const i = i0 >= 5 ? i0 + 1 : i0;
        return seg(`${t.id}-b${i}`, "tier-second", x.startMs + ((i * 53) % 90) - 30, x.endMs + ((i * 37) % 70) - 20, heard[i] ?? x.content, `d${i}`);
      });
    again.push(seg(`${t.id}-b-extra`, "tier-second", 17_600, 17_950, "ee", "d9"));
    return { id: t.id, title: t.title, tiers: [tiers[0], second], segments: [...segments, ...again] };
  };

  // ------------------------------------------------------------ recordings

  const SOURCES = [
    { id: "src-count", label: "Counting session, 3 Nov", kind: "audio", access: null, hasMedia: true, details: [["date", "2026-11-03"], ["equipment", "Zoom H5, lapel mic"], ["place", "Kelani village"]] },
    { id: "src-fox", label: "Fox story (phone memo)", kind: "audio", access: "restricted", hasMedia: true, details: [] },
    { id: "src-notes", label: "Notebook scan, p. 12", kind: "image", access: null, hasMedia: false, details: [] },
  ];
  const SAMPLE_RATE = 16000;
  const DURATION_MS = 20000;
  const FRAMES = (SAMPLE_RATE * DURATION_MS) / 1000;

  // Deterministic noise, so every run draws the same waveform.
  const noise = (n) => {
    const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  };

  /** Speech-like envelope: syllable bursts inside each utterance, room tone between. */
  function envelope(tMs) {
    let amp = 0.012 + 0.006 * noise(Math.floor(tMs / 7));
    for (const u of utterances) {
      if (tMs < u.startMs - 40 || tMs > u.endMs + 60) continue;
      const local = tMs - u.startMs;
      const syllable = 190 + 40 * noise(u.startMs);
      const phase = (local % syllable) / syllable;
      const burst = Math.pow(Math.sin(Math.PI * Math.min(Math.max(phase, 0), 1)), 1.6);
      const which = Math.floor(local / syllable);
      const loud = 0.35 + 0.45 * noise(which * 31 + u.startMs);
      const edge = Math.min(1, Math.max(0, (tMs - u.startMs + 40) / 80), Math.max(0, (u.endMs + 60 - tMs) / 120));
      amp = Math.max(amp, burst * loud * edge);
    }
    return amp;
  }

  function peaksQuery({ startFrame, endFrame, pixels }) {
    const end = Math.min(endFrame, FRAMES);
    const bucketFrames = Math.max(1, Math.ceil((endFrame - startFrame) / pixels));
    const mins = [];
    const maxs = [];
    for (let f = startFrame; f < end; f += bucketFrames) {
      const tMs = ((f + bucketFrames / 2) / SAMPLE_RATE) * 1000;
      const a = envelope(tMs) * 32767;
      const jitter = 0.75 + 0.25 * noise(f);
      maxs.push(Math.round(a * jitter));
      mins.push(-Math.round(a * (0.7 + 0.3 * noise(f + 1))));
    }
    return { bucketFrames, firstFrame: startFrame, mins, maxs };
  }

  function acousticAnalysis({ chunks }) {
    return chunks.map((index) => {
      const startMs = index * 10000;
      const stepMs = 10;
      const n = Math.max(0, Math.min(1000, Math.floor((DURATION_MS - startMs) / stepMs)));
      const pitch = [], intensity = [], f1 = [], f2 = [], f3 = [];
      for (let i = 0; i < n; i++) {
        const t = startMs + i * stepMs;
        const a = envelope(t);
        const voiced = a > 0.12;
        pitch.push(voiced ? 180 + 40 * Math.sin(t / 300) + 10 * noise(i) : null);
        intensity.push(40 + 40 * Math.min(1, a * 1.4));
        f1.push(voiced ? 550 + 150 * Math.sin(t / 170) : null);
        f2.push(voiced ? 1500 + 350 * Math.sin(t / 230) : null);
        f3.push(voiced ? 2600 + 150 * Math.sin(t / 410) : null);
      }
      return { index, startMs, stepMs, pitch, intensity, f1, f2, f3 };
    });
  }

  // A synthetic spectrogram in the Rust layout (src-tauri/src/spectrogram.rs):
  // 2500 columns of 100 rows, half-dB steps above -120 dB, with formant bands
  // where the fixture's voice is and a noisy hiss elsewhere.
  function spectrogram({ index, narrow }) {
    if (narrow) window.__WUGS_NARROW__ = true;
    const rows = 100, cols = 2500, out = new Uint8Array(rows * cols);
    for (let c = 0; c < cols; c++) {
      const t = index * 10000 + (c + 0.5) * 4;
      const a = t < DURATION_MS ? envelope(t) : 0;
      const voiced = a > 0.12;
      const formants = [550 + 150 * Math.sin(t / 170), 1500 + 350 * Math.sin(t / 230), 2600 + 150 * Math.sin(t / 410)];
      for (let r = 0; r < rows; r++) {
        const hz = (r + 0.5) * 50;
        let db = -95 + 6 * noise(c * 131 + r);
        if (voiced) for (const [k, f] of formants.entries()) db = Math.max(db, -30 - 6 * k - ((hz - f) / 120) ** 2 * 6);
        else if (a > 0.05 && hz > 3000) db = Math.max(db, -55 + 4 * noise(c + r * 7));
        out[c * rows + r] = Math.max(0, Math.min(255, Math.round((db + 120) * 2)));
      }
    }
    return out.buffer;
  }

  // ------------------------------------------------------------ glossing

  const morph = (id, surface, type, gloss, senseLabel = null, es = null) => ({
    id,
    surface,
    type,
    gloss,
    glossesByLang: es === null ? {} : { es },
    sense: senseLabel === null ? null : `sense-${id}`,
    senseLabel,
    category: senseLabel === null || type !== "root" ? null : surface.startsWith("kan") || surface.startsWith("toru") ? "v" : "num",
  });
  const glossView = (segmentId) => {
    if (segmentId !== "u01") {
      const s = utterances.find((u) => u.id === segmentId) ?? utterances[1];
      const forms = s.content.split(" ").filter((w) => w !== "");
      return {
        segmentId,
        // A word starting ni- gets a guess read from known morphs (never analysed in this spelling).
        words: forms.map((form, i) => ({
          id: `${segmentId}-w${i}`,
          form,
          morphs: [],
          suggestions: form.startsWith("ni") && form.length > 3
            ? [{ morphs: [{ surface: "ni", type: "prefix", gloss: "1SG", glossesByLang: {}, sense: null }, { surface: form.slice(2), type: "root", gloss: "count", glossesByLang: {}, sense: "sense-kani" }], count: 0, guessed: true }]
            : [],
          othersUnanalysed: 2,
          findings: [],
        })),
        readsAs: forms,
        hidden: [],
        alternatives: [],
        segmentNotes: [],
        topics: [],
      };
    }
    return {
      segmentId,
      words: [
        {
          id: "w1",
          form: "nikani",
          morphs: [morph("m1", "ni", "prefix", "1SG", null), morph("m2", "kani", "root", "count", "kani – count", "contar")],
          suggestions: [],
          othersUnanalysed: 0,
          findings: [],
        },
        { id: "w2", form: "ŋai", morphs: [morph("m3", "ŋai", "root", "one", "ŋai – one", "uno")], suggestions: [], othersUnanalysed: 0, findings: [] },
        {
          id: "w3",
          form: "toɾuma",
          morphs: [morph("m4", "toɾu", "root", "two", "toɾu – two", "dos"), morph("m5", "ma", "clitic", "FOC", null)],
          suggestions: [],
          othersUnanalysed: 0,
          findings: ["The morphs (toɾu=ma) do not spell the word (toɾuma) the same way."],
        },
        {
          id: "w4",
          form: "kesi",
          morphs: [],
          suggestions: [{ morphs: [{ surface: "kesi", type: "root", gloss: "three", glossesByLang: { es: "tres" }, sense: "sense-kesi", }], count: 3 }],
          othersUnanalysed: 4,
          findings: [],
        },
      ],
      readsAs: ["nikani", "ŋai", "toɾuma", "kesi"],
      hidden: [],
      alternatives: [],
      segmentNotes: segmentId === "u01" ? [{ id: "ann_1", body: "Speaker counts on her fingers here; check «ŋai» with her." }] : [],
      topics: segmentId === "u01" ? ["Numerals", "Person prefixes"] : [],
    };
  };

  // ------------------------------------------------------------ lexicon

  // Sentences a tagger tagged, and those a person has checked since (the Sentence panel).
  const TAGGED = ["u01", "u02", "u03", "u04"];
  const checkedTags = new Set();
  const checkStatus = () => ({ analysed: TAGGED.length, unchecked: TAGGED.filter((id) => !checkedTags.has(id)), sentences: utterances.map((u) => u.id) });

  let paradigmTemplatesFixture = [
  {
    id: "noun-class",
    label: "Noun class × number",
    rows: { feature: "noun-class", label: "Noun class", values: [{ value: "1", label: "1" }, { value: "3", label: "3" }, { value: "7", label: "7" }] },
    cols: { feature: "number", label: "Number", values: [{ value: "sg", label: "singular" }, { value: "pl", label: "plural" }] },
  },
];
const LEXICON = [
    ["lx-kani", "kani", null, "v", ["count", "reckon"]],
    ["lx-ni", "ni-", null, "prefix", ["1SG"]],
    ["lx-ma", "=ma", null, "clitic", ["FOC"]],
    ["lx-ngai", "ŋai", null, "num", ["one"]],
    ["lx-toru", "toɾu", null, "num", ["two"]],
    ["lx-kesi", "kesi", null, "num", ["three"]],
    ["lx-mopa", "mopa", null, "num", ["four"]],
    ["lx-liwa", "liwa", null, "num", ["five", "hand"]],
    ["lx-senu", "senu", null, "num", ["six"]],
    ["lx-tekal", "tekal", null, "num", ["ten"]],
    ["lx-tela1", "tela", 1, "n", ["river"]],
    ["lx-tela2", "tela", 2, "v", ["wade across"]],
    ["lx-wiripa", "wiripa", null, "n", ["fox"]],
    ["lx-toruma", "toruma", null, "", [""]],
    // Typed twice: Checks' "Entries that may be one word" pairs it with liwa.
    ["lx-lima", "lima", null, "n", ["hand"]],
    // A loanword.
    ["lx-buku", "buku", null, "n", ["book"]],
  ].map(([id, lemma, homograph, posOfSpeech, glosses]) => ({ id, lemma, homograph, posOfSpeech, glosses, used: !["lx-wiripa", "lx-toruma", "lx-tela2", "lx-lima", "lx-buku"].includes(id), borrowedFrom: id === "lx-buku" ? "Malay" : "", heard: id === "lx-ev", examples: id === "lx-ev", domains: ["lx-ev", "lx-kani"].includes(id), inDomains: posOfSpeech === "num" ? [["8.1.1", "Number"]] : id === "lx-kani" ? [["8.1.1.1", "Cardinal numbers"], ["3.2", "Think"]] : id === "lx-tela1" ? [["1.3.1.3", "River"]] : [] }));

  const DOMAINS = [
    { id: "dom-8", code: "8", label: "States", description: "Use this domain for general words referring to states and conditions.", depth: 0 },
    { id: "dom-8.1", code: "8.1", label: "Quantity", description: "Use this domain for words referring to the quantity or amount of something.", depth: 1 },
    { id: "dom-8.1.1", code: "8.1.1", label: "Number", description: "Use this domain for words referring to numbers.", depth: 2, words: 2 },
    { id: "dom-8.1.1.1", code: "8.1.1.1", label: "Cardinal numbers", description: "Use this domain for the cardinal numbers.", depth: 3, words: 7 },
    { id: "dom-8.1.1.2", code: "8.1.1.2", label: "Ordinal numbers", description: "Use this domain for the ordinal numbers.", depth: 3 },
    { id: "dom-1.3", code: "1.3", label: "Water", description: "Use this domain for general words referring to water.", depth: 1 },
    { id: "dom-1.6.1.1", code: "1.6.1.1", label: "Mammal", description: "Use this domain for general words referring to mammals.", depth: 3 },
  ];
  const domainRef = (id) => {
    const d = DOMAINS.find((x) => x.id === id);
    return { id: d.id, code: d.code, label: d.label };
  };

  function lexiconEntry({ id }) {
    const row = LEXICON.find((r) => r.id === id) ?? LEXICON[0];
    const sameLemma = LEXICON.filter((r) => r.lemma === row.lemma && r.id !== row.id).map((r) => [r.id, r.homograph]);
    if (row.id === "lx-kani") {
      return {
        id: row.id,
        lemma: "kani",
        citation: "kani",
        posOfSpeech: "v",
        homograph: null,
        notes: "Ask Mosa about the long vowel.",
        etymology: "Perhaps related to kan 'hand'; cf. Moru kaŋi 'count'.",
        borrowedFrom: "",
        sameLemma,
        allomorphs: [["frm-kan", "kan"], ["frm-hani", "hani"]],
        pronunciations: [
          { id: "prn-1", form: "ˈka.ni", audio: { sourceId: "src-1", label: "elicitation 1", startMs: 1200, endMs: 1850 } },
          { id: "prn-2", form: "ˈkaːni", audio: null },
        ],
        relations: [
          { id: "rel-1", relation: "synonym", hereSense: null, otherId: "lx-tela-1", otherLemma: "tela", otherHomograph: 1, otherSense: null },
          { id: "rel-2", relation: "compare", hereSense: 2, otherId: "lx-mopa", otherLemma: "mopa", otherHomograph: null, otherSense: null },
        ],
        senses: [
          {
            id: "sense-kani-1",
            gloss: "count",
            glossesByLang: { es: "contar" },
            definition: "To say numbers in order, aloud or under one's breath, or to find how many things there are.",
            usage: "With ni- when the speaker counts aloud: nikani ŋai toɾu.",
            notes: "",
            domains: [domainRef("dom-8.1.1"), domainRef("dom-8.1.1.1")],
            occurrences: 3,
            examples: [
              {
                id: "exm-1",
                sentence: "nikani ŋai toɾu",
                translation: "I count three",
                reference: "",
                from: { textId: "text-1", textTitle: "Counting to five", tierId: "tier-utt", segmentId: "seg-3", startMs: 3000, endMs: 4200 },
              },
              { id: "exm-2", sentence: "kani ta haru", translation: "count the stones", reference: "Notebook 2, p. 14", from: null },
            ],
            picture: { blob: "blake3:" + "ab".repeat(32), name: "counting.svg", path: "/project/blobs/counting.svg" },
          },
          { id: "sense-kani-2", gloss: "reckon", glossesByLang: {}, definition: "To think something likely.", usage: "", notes: "Only heard from younger speakers.", domains: [], occurrences: 1, examples: [] },
        ],
      };
    }
    return {
      id: row.id,
      lemma: row.lemma,
      citation: row.lemma,
      posOfSpeech: row.posOfSpeech,
      homograph: row.homograph,
      notes: "",
      etymology: "",
      borrowedFrom: row.lemma === "buku" ? "Malay" : "",
      sameLemma,
      allomorphs: [],
      pronunciations: [],
      relations: [],
      senses: row.glosses.map((g, i) => ({ id: `sense-${row.id}-${i}`, gloss: g, glossesByLang: {}, definition: "", usage: "", notes: "", domains: row.posOfSpeech === "num" ? [domainRef("dom-8.1.1.1")] : [], occurrences: i === 0 ? 2 : 0, examples: [] })),
    };
  }

  // ------------------------------------------------------------ elicitation

  const SWADESH = "I you we this that who what not all many one two big long small woman man person fish bird dog louse tree seed leaf root bark skin flesh blood bone grease egg horn tail feather hair head ear eye nose mouth tooth tongue claw foot knee hand belly neck breast heart liver drink eat bite see hear know sleep die kill swim fly walk come lie sit stand give say sun moon star water rain stone sand earth cloud smoke fire ash burn path mountain red green yellow white black night hot cold full new good round dry name".split(" ");
  const ANSWERS = {
    one: ["ŋai", "lx-ngai"],
    two: ["toɾu", "lx-toru"],
    I: ["ni", "lx-ni"],
    water: ["tela", "lx-tela1"],
    hand: ["liwa", "lx-liwa"],
    fish: ["sele", "lx-sele"],
    dog: ["kanu", "lx-kanu"],
    sun: ["mara", "lx-mara"],
    moon: ["pelu", "lx-pelu"],
    eye: ["miti", "lx-miti"],
    head: ["kopu", "lx-kopu"],
    tree: ["wala", "lx-wala"],
    stone: ["tuku", "lx-tuku"],
    fire: ["ahi", "lx-ahi"],
    eat: ["nam", "lx-nam"],
    drink: ["unu", "lx-unu"],
    see: ["kite", "lx-kite"],
    come: ["mai", "lx-mai"],
    give: ["ho", "lx-ho"],
    red: ["mea", "lx-mea"],
    night: ["poi", "lx-poi"],
    name: ["ina", "lx-ina"],
    bird: ["manu", "lx-manu"],
  };
  const SKIPPED = { louse: "No word offered; speaker unsure.", grease: "Asked twice, two different answers. Come back to it." };
  const concepts = SWADESH.map((gloss, i) => {
    const a = ANSWERS[gloss];
    return {
      id: `con-${i + 1}`,
      number: i + 1,
      gloss,
      concepticonGloss: gloss.toUpperCase(),
      skipped: gloss in SKIPPED,
      skipNote: SKIPPED[gloss] ?? "",
      answers: a === undefined ? [] : [{ senseId: `sense-${a[1]}`, lexemeId: a[1], lemma: a[0], homograph: a[1] === "lx-tela1" ? 1 : null, gloss, sound: a[1] === "lx-tela1" || a[1] === "lx-kani" ? { sourceId: "src-count", startMs: 620, endMs: 1300 } : null }],
    };
  });
  // Three lects for the tree: Teva and Tevu differ by a vowel, Rano is further off.
  const treeLists = (path) => {
    const base = { I: "nia", you: "kau", we: "kita", one: "tasa", two: "rua", fish: "ikan", bird: "manu", dog: "asu", water: "waiR", hand: "lima", eye: "mata", head: "qulu" };
    const lects = {
      Teva: (w) => w,
      Tevu: (w) => w.replace(/a$/u, "u"),
      Rano: (w) => [...w].reverse().join("").replace(/k/gu, "h"),
    };
    const forms = [];
    for (const [language, change] of Object.entries(lects)) for (const [concept, w] of Object.entries(base)) forms.push({ language, concept, form: change(w) });
    return { name: path.split("/").pop(), columns: ["DOCULECT", "CONCEPT", "FORM"], skipped: 0, forms };
  };
  const promptView = {
    list: { id: "valency-prompts", name: "Valency prompts", total: 4, answered: 1, textId: "t-count" },
    prompts: [
      { id: "1", number: 1, prompt: "The dog sleeps.", answers: [{ segmentId: "u02", tierId: "tier-utt", content: "wiripa nani" }] },
      { id: "2", number: 2, prompt: "The dog bit the man.", answers: [] },
      { id: "3", number: 3, prompt: "The man gave the dog a bone.", answers: [] },
      { id: "4", number: 4, prompt: "The bone was given to the dog.", answers: [] },
    ],
  };
  const listSummary = {
    id: "cl-swadesh-100",
    name: "Swadesh 1955 (100)",
    citation: "Swadesh, Morris. 1955. Towards greater accuracy in lexicostatistic dating. Via Concepticon.",
    total: concepts.length,
    answered: concepts.filter((c) => c.answers.length > 0).length,
    skipped: concepts.filter((c) => c.skipped).length,
  };

  // ------------------------------------------------------------ kits

  const tongues = window.__WUGS_SCREENS__?.kit ?? {
    id: "org.wugs.tongues",
    name: "Tongues",
    subtitle: "Fieldwork",
    version: "0.0.1",
    description: "Language documentation: record, slice, transcribe, gloss, build the lexicon.",
    tools: ["timeline", "media", "texts", "transcribe", "gloss", "lexicon", "elicit", "search", "assist", "people"],
    layout: [
      { panel: "timeline" },
      { panel: "media", place: "left", of: "timeline", width: 260 },
      { panel: "texts", place: "tab", of: "media" },
      { panel: "lexicon", place: "right", of: "timeline", width: 320 },
      { panel: "elicit", place: "tab", of: "lexicon" },
      { panel: "search", place: "tab", of: "lexicon" },
      { panel: "assist", place: "tab", of: "lexicon" },
      { panel: "people", place: "tab", of: "lexicon" },
      { panel: "devices", place: "tab", of: "lexicon" },
      { panel: "transcribe", place: "below", of: "timeline", height: 260 },
      { panel: "gloss", place: "right", of: "transcribe" },
      { panel: "conflicts", place: "right", of: "gloss", width: 320 },
    ],
    active: ["texts", "timeline"],
  };
  const sprint = {
    id: "word-list-sprint",
    name: "Word-list sprint",
    subtitle: "Elicitation",
    version: "0.2.0",
    description: "Just the word lists, the lexicon and who said what, for a quick elicitation session.",
    tools: ["elicit", "lexicon", "search", "people"],
    layout: [
      { panel: "elicit" },
      { panel: "lexicon", place: "right", of: "elicit", width: 420 },
      { panel: "search", place: "tab", of: "lexicon" },
      { panel: "people", place: "below", of: "elicit", height: 240 },
    ],
    active: ["elicit"],
    wug: { body: "#7a6cd8", accessories: ["crown", "scroll", "glasses"], colours: { "crown-shape": "#ffd135" } },
  };
  const kitsView = {
    active: tongues.id,
    kits: [
      { kit: tongues, bundled: true },
      ...(window.__WUGS_SCREENS__.scrolls ? [{ kit: window.__WUGS_SCREENS__.scrolls, bundled: true }] : []),
      ...(window.__WUGS_SCREENS__.glyphs ? [{ kit: window.__WUGS_SCREENS__.glyphs, bundled: true }] : []),
      { kit: sprint, bundled: false },
    ],
    starters: window.__WUGS_SCREENS__.typology ? [{ id: window.__WUGS_SCREENS__.typology.id, name: window.__WUGS_SCREENS__.typology.name, subtitle: window.__WUGS_SCREENS__.typology.subtitle, summary: window.__WUGS_SCREENS__.typology.bundle.summary }] : [],
    broken: [{ file: "old-transcription.toml", problems: ["line 14, column 1: unknown section [scripts]; kits cannot carry scripts", "line 3, column 6: id must be letters, digits, dots and dashes"] }],
  };
  // Packages: one index with a new kit, an update to one with changes, and a model.
  const pkIndex = "https://index.example.org/catalogue.json";
  const pkRow = (over) => ({ index: pkIndex, kind: "kit", version: "1.0.0", license: "CC-BY-4.0", authors: ["A. Tester"], bytes: 4200, files: 1, requires: [], standing: "new", installedVersion: "", edited: false, ...over });
  const packages = {
    indexes: [{ url: pkIndex, readAt: 1798300000, packages: 3, leftOut: 1, problem: "", public: false }],
    packages: [
      pkRow({ id: "tone-work", name: "Tone work", summary: "Pitch, contours and word melodies side by side, for a language with tone.", source: "https://github.com/tester/tone-work" }),
      pkRow({ id: "treebank-desk", name: "Treebank desk", version: "0.3.0", summary: "Sentences, trees and word order for annotators.", source: "https://github.com/tester/treebank-desk", requires: [["model", "udpipe-english", "2.5"]], standing: "update", installedVersion: "0.2.0", edited: true }),
      pkRow({ kind: "model", id: "udpipe-english", name: "UDPipe English", version: "2.5", summary: "Tags and parses English.", license: "CC-BY-SA-4.0", bytes: 17_000_000, source: "https://github.com/tester/udpipe-english", standing: "later" }),
    ],
  };
  // Gathering from the web: a finished job with one page of each kind.
  const web = { exists: false, running: false, seeds: [], maxPages: 200, delaySeconds: 3, asked: 0, kept: 0, waiting: 0, left: { robots: 0, reserved: 0, short: 0, duplicate: 0, other: 0, failed: 0 }, ended: "" };
  const webPage = (n, over) => ({ url: `https://news.example.org/${n}`, title: `Page ${n}`, site: "news.example.org", date: "2026-11-02", licence: "", words: 420, reads: "yes", foreign: 0, repeated: 0, sample: "Kesi tuna lomi rape sitela, naku melo tira kesi. Lomi tuna rasike pelo nasi tukera, simo lara kesi peta.", like: "", here: false, ...over });
  const webPages = [
    webPage(1, { title: "Rape sitela kesi", licence: "CC BY 4.0", words: 812 }),
    webPage(2, { title: "Tuna lomi", foreign: 2, repeated: 1 }),
    webPage(3, { title: "Mika silo raketi", like: "https://news.example.org/1" }),
    webPage(4, { title: "Budget statement", reads: "no", sample: "The committee shall transmit the annual budget to the chamber." }),
    webPage(5, { title: "Naku", reads: "unsure", words: 60 }),
  ];
  const goneTexts = [];
  const notebook = { title: "", by: "", entries: [] };
  const kitCode = ({ id }) =>
    id === sprint.id
      ? `[kit]\nid = "word-list-sprint"\nname = "Word-list sprint"\nsubtitle = "Elicitation"\nversion = "0.2.0"\ndescription = "Just the word lists, the lexicon and who said what."\n\n[tools]\nenabled = ["elicit", "lexicon", "search", "people"]\n\n[layout]\npanels = [\n  { panel = "elicit" },\n  { panel = "lexicon", place = "right", of = "elicit", width = 420 },\n  { panel = "search", place = "tab", of = "lexicon" },\n  { panel = "people", place = "below", of = "elicit", height = 240 },\n]\nactive = ["elicit"]\n\n[wug]\nbody = "#7a6cd8"\naccessories = ["crown", "scroll", "glasses"]\ncolours = { crown-shape = "#ffd135" }\n`
      : `[kit]\nid = "org.wugs.tongues"\nname = "Tongues"\nsubtitle = "Fieldwork"\n`;

  // ------------------------------------------------------------ people

  const coverable = [
    { id: PROJECT, kind: "project", label: "The whole project" },
    { id: "src-count", kind: "recording", label: "Counting session, 3 Nov" },
    { id: "src-fox", kind: "recording", label: "Fox story (phone memo)" },
    { id: "t-count", kind: "text", label: "Counting to ten" },
  ];
  const sessionsLog = {
    people: [["p-ama", "Ama Torvesi"], ["p-demo", "D. Mo"], ["p-kelo", "Kelo Marandi"]],
    sessions: [
      {
        id: "ses-2",
        date: "2026-11-20",
        place: "Kelani village, Ama's house",
        method: "recording",
        notes: "Recorded the fox story twice; the second telling is cleaner.\nAsk Ama next time: is «toɾu» also 'well' for a spring?",
        people: [["p-ama", "Ama Torvesi"], ["p-demo", "D. Mo"]],
        texts: [["t-fox", "The fox and the well"]],
      },
      { id: "ses-1", date: "2026-11-18", place: "Kelani school", method: "elicitation", notes: "Numbers one to ten, then body parts.", people: [["p-kelo", "Kelo Marandi"], ["p-demo", "D. Mo"]], texts: [["t-count", "Counting to ten"]] },
    ],
  };

  const peopleView = {
    coverable,
    people: [
      {
        id: "p-ama",
        name: "Ama Torvesi",
        roles: ["speaker"],
        details: [["born", "1952"], ["from", "Kelani village"], ["languages", "Kanu (first), Tok Pisin, English"]],
        deleted: false,
        consents: [
          {
            id: "c-ama-1",
            covers: PROJECT,
            terms: [["archive-ok", true], ["web-ok", false], ["community-only", null], ["AI-ok", true]],
            date: "2026-11-03",
            evidenceName: "consent-form-signed.pdf",
            hasEvidence: true,
          },
        ],
      },
      {
        id: "p-kelo",
        name: "Kelo Marandi",
        roles: ["consultant", "translator"],
        details: [],
        deleted: false,
        consents: [
          { id: "c-kelo-1", covers: "src-fox", terms: [["archive-ok", true], ["web-ok", null], ["community-only", true], ["AI-ok", false]], date: "2026-11-05", evidenceName: null, hasEvidence: false },
        ],
      },
      { id: "p-demo", name: "D. Mo", roles: ["researcher"], details: [], deleted: false, consents: [] },
    ],
  };

  // ------------------------------------------------------------ devices, assist, capabilities

  const devicesView = {
    paired: true,
    copyWarning: null,
    devices: [
      { key: "ed25519:7f3a9c", fingerprint: "K7QF 2M9X 4TRA", label: "Field laptop", standing: "member", guest: false, contested: false, thisDevice: true },
      { key: "ed25519:b21e44", fingerprint: "P3WZ 8NHC 1QLE", label: "Village tablet", standing: "member", guest: false, contested: false, thisDevice: false },
      { key: "ed25519:0c88d1", fingerprint: "HX4D 6YVB 9MSU", label: "Supervisor (read-only)", standing: "guest", guest: true, contested: false, thisDevice: false },
      { key: "ed25519:e5a017", fingerprint: "R2KT 5JGF 7CWN", label: "Lost phone", standing: "revoked", guest: false, contested: false, thisDevice: false },
    ],
  };

  const assistModels = [
    {
      id: "wav2vec2-espeak",
      name: "wav2vec 2.0 phones (espeak IPA)",
      about: "A phone recognizer exported to ONNX. Writes the phones it hears in any language as IPA. Expect to correct rarer segments.",
      license: "Apache-2.0",
      attribution: "Model © Meta Platforms (Xu, Baevski & Auli 2022); ONNX export by sadda-speech",
      homepage: "https://huggingface.co/sadda-speech/wav2vec2-espeak-ctc",
      capability: "phone-transcription",
      runsHere: true,
      approxMb: 640,
      installed: { files: [{ name: "model.onnx", bytes: 1262311424, sha256: "4be1f0c7a9d2e83b5c6a1f7e9d0b2c4a6e8f1a3b5c7d9e0f2a4b6c8d0e1f3a5b", published: false }, { name: "vocab.json", bytes: 5120, sha256: "9a0c1e3f5b7d9f1a3c5e7a9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d9f", published: false }] },
      download: null,
    },
    {
      id: "zipa-cr-small",
      name: "ZIPA-CR small (IPA phones)",
      about: "A 64M-parameter Zipformer CTC phone recognizer in its INT8 ONNX release. A third of the memory of wav2vec2.",
      license: "CC-BY-4.0",
      attribution: "ZIPA by Zhu, Samir, Chodroff and Mortensen (2025), CC BY 4.0",
      homepage: "https://huggingface.co/anyspeech/zipa-small-crctc-500k",
      capability: "phone-transcription",
      runsHere: true,
      approxMb: 75,
      installed: null,
      download: null,
    },
  ];

  const capabilities = [
    {
      id: "phone-transcription",
      title: "Phone transcription",
      machine: "automatic",
      pin: null,
      effective: "wav2vec2-espeak",
      problem: null,
      options: [
        { id: "wav2vec2-espeak", name: "wav2vec 2.0 phones (espeak IPA)", kind: "model", ready: true, note: "Downloaded", score: 0.21 },
        { id: "zipa-cr-small", name: "ZIPA-CR small (IPA phones)", kind: "model", ready: false, note: "Not downloaded", score: 0.228 },
      ],
    },
    {
      id: "acoustic-analysis",
      title: "Acoustic analysis",
      machine: "automatic",
      pin: null,
      effective: "praat",
      problem: null,
      options: [{ id: "praat", name: "Praat", kind: "program", ready: true, note: "Praat 6.4.27", score: null }],
    },
    {
      id: "segmentation",
      title: "Segmentation",
      machine: "automatic",
      pin: null,
      effective: "voice-activity",
      problem: null,
      options: [{ id: "voice-activity", name: "Voice activity", kind: "built-in", ready: true, note: "Built in", score: null }],
    },
    {
      id: "morphosyntax",
      title: "Tagging and parsing",
      machine: "automatic",
      pin: null,
      effective: null,
      problem: "UDPipe needs a model for the language (a .udpipe file from the UDPipe models page); choose one. Or set up spaCy or Stanza, or choose the UDPipe 2 web service.",
      options: [
        { id: "udpipe", name: "UDPipe on this computer", kind: "program", ready: false, note: "UDPipe needs a model for the language (a .udpipe file from the UDPipe models page); choose one.", score: null },
        { id: "spacy", name: "spaCy on this computer", kind: "program", ready: false, note: "spaCy needs a pipeline for the language (such as en_core_web_sm); type its name.", score: null },
        { id: "stanza", name: "Stanza on this computer", kind: "program", ready: false, note: "Stanza needs the language's code (such as en, de or grc); type it.", score: null },
        { id: "udpipe-lindat", name: "UDPipe 2 (LINDAT web service)", kind: "web service", ready: true, note: "Sends the text to ÚFAL in Prague, who may keep it.", score: null },
      ],
    },
  ];

  // ------------------------------------------------------------ conflicts

  const conflicts = [
    {
      target: "sense-lx-tela1-0",
      field: "gloss",
      title: "Gloss of «tela»",
      place: "Lexicon",
      textId: null,
      segmentId: null,
      editable: true,
      heads: ["h-tela-a", "h-tela-b"],
      versions: [
        { raw: '"river"', label: "river", atMs: DAY - 3 * 3600_000, mine: true, winner: true },
        { raw: '"stream"', label: "stream", atMs: DAY - 2 * 3600_000, mine: false, winner: false },
      ],
    },
    {
      target: "u06",
      field: "content",
      title: "Transcription of a segment",
      place: "Text «Counting to ten»",
      textId: "t-count",
      segmentId: "u06",
      editable: true,
      heads: ["h-u06-a", "h-u06-b"],
      versions: [
        { raw: '"wuno tekal"', label: "wuno tekal", atMs: DAY - 26 * 3600_000, mine: false, winner: true },
        { raw: '"wunu tekal"', label: "wunu tekal", atMs: DAY - 27 * 3600_000, mine: true, winner: false },
      ],
    },
  ];

  // ------------------------------------------------------------ search

  function search({ query }) {
    const q = String(query).trim();
    if (q === "") return [];
    const mark = (s) => s.split(q).join(`[${q}]`);
    const hits = utterances
      .filter((u) => u.content.includes(q))
      .map((u) => ({ target: u.id, kind: "segment", field: "content", snippet: mark(u.content), textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", tierName: "utterance", startMs: u.startMs, endMs: u.endMs }));
    hits.push({ target: "t-fox-s3", kind: "segment", field: "content", snippet: `wiripa [${q}] tela`, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", tierName: "utterance", startMs: 8200, endMs: 9400 });
    hits.push({ target: "lx-kesi", kind: "lexeme", field: "lemma", snippet: `[${q}]`, textId: null, textTitle: null, tierId: null, tierName: null, startMs: null, endMs: null });
    hits.push({ target: "sense-lx-kesi-0", kind: "sense", field: "gloss", snippet: "three (from [kesi])", textId: null, textTitle: null, tierId: null, tierName: null, startMs: null, endMs: null });
    return hits;
  }

  // ------------------------------------------------------------ the table

  const glossEdit = ({ segmentId }) => ({ view: glossView(segmentId), notes: [] });

  window.__WUGS_FIXTURES__ = {
    open_project: () => projectInfo,
    create_project: () => projectInfo,
    open_sample: () => projectInfo,
    concordance: ({ query, kind }) => ({
      total: kind === "sense" ? 4 : 3,
      hits: [
        { textId: "t-count", textTitle: "Counting to ten", segmentId: "u01", tierId: "tier-utt", startMs: 620, endMs: 2480, words: ["nikani", "ŋai", "toruma", "kesi"], at: 0, breakdown: "ni-kani", glosses: "1SG-count" },
        { textId: "t-fox", textTitle: "The fox and the well", segmentId: "f03", tierId: "tier-utt", startMs: 5100, endMs: 7900, words: ["wuno", "tekal", "nikani", "ra", "ŋai", "liwa"], at: 2, breakdown: "ni-kani", glosses: "1SG-count" },
        { textId: "t-greet", textTitle: "Greetings at the market", segmentId: "g07", tierId: "tier-utt", startMs: 12000, endMs: 13600, words: ["senu", "paki", "nikani"], at: 2, breakdown: "ni-kani", glosses: "1SG-count" },
        // An entry's uses (the paradigm's Forms in the texts) include a third person plural.
        ...(kind === "sense" ? [{ textId: "t-fox", textTitle: "The fox and the well", segmentId: "f05", tierId: "tier-utt", startMs: 9000, endMs: 10200, words: ["sakani", "ŋai"], at: 0, breakdown: "sa-kani", glosses: "3PL-count" }] : []),
      ],
    }),
    // A search's categories, kept in the page for the probe.
    hit_categories: () => window.__WUGS_CATS__ ?? { categories: [], lines: [] },
    set_hit_categories: ({ categories }) => {
      window.__WUGS_CATS__ = { categories, lines: window.__WUGS_CATS__?.lines ?? [] };
      return window.__WUGS_CATS__;
    },
    set_hit_category: ({ segmentId, at, category }) => {
      const cats = window.__WUGS_CATS__ ?? { categories: [], lines: [] };
      const key = `${segmentId}:${at}`;
      const lines = cats.lines.filter(([k]) => k !== key);
      if (category !== "") lines.push([key, category]);
      window.__WUGS_CATS__ = { categories: cats.categories, lines };
      return window.__WUGS_CATS__;
    },
    // Concordance lines saved as clips: the request kept for the probe.
    save_hit_clips: ({ query, hits, folder }) => {
      window.__WUGS_HITCLIPS__ = { query, hits };
      return { path: `${folder}/${query} clips`, clips: hits.length - 1, untimed: 0, missing: 1 };
    },
    export_spelling: ({ folder, date }) => ({ path: `${folder}/wugs-spelling-${date}`, words: 212, fromLexicon: 48, once: 31, code: "und" }),
    recording_levels: ({ sourceId }) =>
      sourceId === "src-fox"
        ? { durationMs: 20000, sampleRate: 16000, channels: 1, peakDb: -0.0, rmsDb: -21.4, floorDb: -33.0, speechDb: -15.2, clips: 4, clipTimesMs: [7420, 7480, 9010, 12300] }
        : { durationMs: 20000, sampleRate: 16000, channels: 1, peakDb: -4.1, rmsDb: -26.0, floorDb: -61.5, speechDb: -18.3, clips: 0, clipTimesMs: [] },
    list_texts: () => [...texts],
    split_moves: ({ atMs }) => countingText.segments.filter((s) => s.tier === "tier-utt" && s.startMs >= atMs).length,
    split_text: ({ textId, atMs, title }) => {
      const moved = countingText.segments.filter((s) => s.startMs >= atMs);
      window.__WUGS_SPLIT__ = moved;
      countingText.segments = countingText.segments.filter((s) => s.startMs < atMs);
      countingText.span = { start: 0, end: atMs };
      texts.push({ id: "t-part", title, kind: null, segments: moved.length, recording: "src-count" });
      return { text: textId, newText: "t-part", title, sentences: moved.filter((s) => s.tier === "tier-utt").length, moved: [], before: null, ops: 3 };
    },
    unsplit_text: () => {
      countingText.segments = [...countingText.segments, ...window.__WUGS_SPLIT__];
      countingText.span = null;
      texts.splice(texts.findIndex((t) => t.id === "t-part"), 1);
      return null;
    },
    rename_text: ({ textId, title }) => ((texts.find((t) => t.id === textId).title = title), null),
    delete_texts: ({ textIds }) => {
      for (const id of textIds) goneTexts.unshift(...texts.splice(texts.findIndex((t) => t.id === id), 1));
      return null;
    },
    restore_texts: ({ textIds }) => {
      for (const id of textIds) texts.push(...goneTexts.splice(goneTexts.findIndex((t) => t.id === id), 1));
      return null;
    },
    deleted_texts: () => goneTexts.map(({ id, title, segments }) => ({ id, title, segments })),
    link_recording: () => null,
    concordance_query: () => ({
      total: 1,
      hits: [{ textId: "t-count", textTitle: "Counting to ten", segmentId: "u01", tierId: "tier-utt", startMs: 620, endMs: 2480, words: ["nikani", "ŋai", "toruma", "kesi"], at: 0, len: 1, breakdown: null, glosses: null, tags: ["VERB", "NUM", "NUM", "NUM"] }],
    }),
    // Find and replace: three invented sentences, one glossed.
    replace_preview: ({ find }) => {
      const sentences = [
        ["t1", "Counting to six (tutorial)", "wʌn tuː θɹiː", true],
        ["t1", "Counting to six (tutorial)", "fɔɹ faɪv", false],
        ["t2", "Market day", "θɹiː kʊkiːz ænd θɹiː keɪks", false],
      ];
      const changes = [];
      for (const [textId, textTitle, before, glossed] of sentences) {
        const count = find.find === "" ? 0 : before.split(find.find).length - 1;
        if (count === 0) continue;
        const pieces = before.split(find.find);
        const parts = pieces.map((keep, i) => (i < pieces.length - 1 ? { keep, removed: find.find, added: find.with } : { keep, removed: "", added: "" }));
        changes.push({ textId, textTitle, tierId: "tier-u", segmentId: `seg-${changes.length}`, before, after: pieces.join(find.with), count, glossed, parts });
      }
      return { changes, total: changes.length };
    },
    replace_apply: ({ changes }) => ({ done: changes, skipped: 0 }),
    // A synthetic speaker's vowels: five qualities, six tokens each, spread deterministically.
    acoustic_voice: () => ({
      voice: "typical",
      voices: [
        { id: "typical", name: "Typical (pitch 75–600 Hz, formants to 5500 Hz)", pitchFloor: 75, pitchCeiling: 600, formantCeiling: 5500 },
        { id: "low", name: "Low voice (pitch 50–300 Hz, formants to 5000 Hz)", pitchFloor: 50, pitchCeiling: 300, formantCeiling: 5000 },
      ],
    }),
    measure_points: ({ tierId } = {}) => {
      // Another track is a second speaker with a shorter vocal tract: every formant higher.
      const k0 = tierId !== undefined && tierId !== "tier-utt" ? 1.18 : 1;
      const means = { i: [300, 2300], e: [450, 2000], a: [750, 1300], o: [480, 900], u: [320, 800] };
      const points = [];
      let k = 0;
      for (const [label, [f1, f2]] of Object.entries(means)) {
        for (let j = 0; j < 6; j++) {
          const w = Math.sin(++k * 1.7);
          const v = Math.cos(k * 2.3);
          // Its pitch: a tone per vowel quality, so the Pitch contours panel draws shapes.
          const shape = { i: [1, 0], e: [-1, 0], a: [0, 0], o: [0, 1], u: [1, -1] }[label];
          const contour = Array.from({ length: 10 }, (_, t) => (k % 7 === 0 && t > 7 ? null : 150 + 30 * shape[0] * (t / 9 - 0.5) + 25 * shape[1] * Math.sin((t / 9) * Math.PI) + 4 * w));
          // Monophthongs drift a little from 20% to 80%, toward the centre.
          const onset = [f1 + 40 * w + (f1 > 500 ? 20 : -15), f2 + 120 * v + 60 * w + (f2 > 1500 ? 60 : -60)];
          const offset = [f1 + 40 * w - (f1 > 500 ? 30 : -25), f2 + 120 * v + 60 * w - (f2 > 1500 ? 90 : -90)];
          points.push({ segment: `v${k}`, label, startMs: k * 400, endMs: k * 400 + 180, f0: 120 + 10 * w, f1: f1 + 40 * w, f2: f2 + 120 * v + 60 * w, f3: 2700, contour, onset, offset });
        }
      }
      // A diphthong that glides from [a] to [i].
      for (let j = 0; j < 4; j++) {
        const w = Math.sin(j * 2.1);
        points.push({ segment: `d${j}`, label: "ai", startMs: 14000 + j * 500, endMs: 14000 + j * 500 + 260, f0: 125, f1: 560 + 20 * w, f2: 1750 + 60 * w, f3: 2700, contour: Array(10).fill(140), onset: [720 + 25 * w, 1350 + 50 * w], offset: [380 + 20 * w, 2150 + 70 * w] });
      }
      points.push({ segment: "v-silent", label: "a", startMs: 13000, endMs: 13200, f0: null, f1: null, f2: null, f3: null, contour: Array(10).fill(null) });
      // An [a] labelled i by a slip, for the Vowels panel's possible outliers.
      points.push({ segment: "v-stray", label: "i", startMs: 16200, endMs: 16380, f0: 118, f1: 740, f2: 1320, f3: 2700, contour: Array(10).fill(150), onset: [740, 1320], offset: [740, 1320] });
      if (k0 !== 1)
        for (const p of points) {
          if (p.f1 !== null) [p.f1, p.f2] = [p.f1 * k0, p.f2 * k0];
          if (p.onset) p.onset = p.onset.map((x) => x * k0);
          if (p.offset) p.offset = p.offset.map((x) => x * k0);
        }
      return { points, untimed: 1, analysedBy: "Acoustic analysis (built in)" };
    },
    // One word broken up two ways; the token asked to copy kept for the probe.
    gloss_segmentations: () => [
      {
        form: "nikani",
        key: "nikani",
        total: 5,
        variants: [
          { breakdown: "ni-kani", glosses: "1SG-count", count: 4, tokenId: "tok-a", textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u01" },
          { breakdown: "nikani", glosses: "count", count: 1, tokenId: "tok-b", textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "f03" },
        ],
      },
    ],
    gloss_use_breakdown: ({ tokenId }) => {
      window.__WUGS_BREAKDOWN__ = tokenId;
      return 1;
    },
    gloss_consistency: () => [
      { surface: "ma", kind: "clitic", key: "ma", total: 9, slip: true, variants: [
        { gloss: "FOC", count: 7, textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u01" },
        { gloss: "foc.", count: 2, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "u01" },
      ] },
      { surface: "ka", kind: "suffix", key: "ka", total: 5, slip: false, variants: [
        { gloss: "PL", count: 4, textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u01" },
        { gloss: "3SG", count: 1, textId: "t-greet", textTitle: "Greetings at the market", tierId: "tier-utt", segmentId: "u01" },
      ] },
    ],
    gloss_unify: () => 1,
    // The character inventory: a Cyrillic «а» typed among Latin letters, and two apostrophes.
    typology_profile: ({ glottocode }) => {
      const f = (id, question, value, label, others) => ({ id, question, value, label, others: others.map(([v, l, count]) => ({ value: v, label: l, count })), othersCoded: others.reduce((n, o) => n + o[2], 0), codes: others.map(([v, l]) => ({ value: v, label: l })).sort((x, y) => x.value.localeCompare(y.value)) });
      return {
        glottocode,
        name: "Invented Austronesian",
        codedAs: null,
        codedName: null,
        comparedWith: "Austronesian languages",
        comparedCount: 312,
        edition: "Grambank 1.0 (CC BY 4.0): Skirgård et al. 2023, Science Advances",
        page: `https://grambank.clld.org/languages/${glottocode}`,
        features: [
          f("GB020", "Are there definite or specific articles?", null, null, [["1", "present", 201], ["0", "absent", 98]]),
          f("GB021", "Do indefinite nominals commonly have indefinite articles?", null, null, [["0", "absent", 180], ["1", "present", 110]]),
          f("GB024", "What is the order of numeral and noun in the NP?", null, null, [["1", "Num-N", 150], ["2", "N-Num", 120], ["3", "both", 30]]),
          f("GB025", "What is the order of adnominal demonstrative and noun?", null, null, [["2", "N-Dem", 210], ["1", "Dem-N", 70], ["3", "both", 20]]),
          f("GB026", "Can adnominal property words occur discontinuously?", null, null, []),
        ],
      };
    },
    // Invented Austronesian answers placed where Austronesian languages are spoken, Madagascar to Rapa Nui.
    typology_map: ({ glottocode, feature }) => {
      const places = [[-19, 47], [-6, 106], [-8, 115], [1, 104], [14, 121], [10, 124], [7, 125], [-2, 120], [-4, 122], [2, 128], [-6, 147], [-9, 160], [-17, 168], [-18, 178], [-13, -172], [-17, -150], [21, -157], [-27, -109], [23, 121], [5, 116], [-4, 138], [-10, 124], [0, 110], [13, 144], [7, 134], [-21, 166], [-38, 175], [-44, 171]];
      const points = places.map(([lat, lon], i) => ({ glottocode: `aust${1000 + i}`, name: `Language ${i + 1}`, lat, lon, value: i % 7 === 3 ? "?" : i % 3 === 0 ? "0" : "1", me: false }));
      points.push({ glottocode, name: "Invented Austronesian", lat: 9, lon: 123, value: null, me: true });
      return {
        feature,
        question: "Are there definite or specific articles?",
        codes: [{ value: "0", label: "absent" }, { value: "1", label: "present" }],
        comparedWith: "Austronesian languages",
        points,
        unplaced: 3,
        land: window.__WUGS_SCREENS__.land,
        edition: "Grambank 1.0 (CC BY 4.0): Skirgård et al. 2023, Science Advances",
      };
    },
    // Lines of an invented manuscript while the harness asks: "dabu" opens lines, "ro" ends them.
    // Invented accounts while the harness asks: "dabu" closes each list with its sum, once a slip.
    track_sources: () => window.__WUGS_TOTALS__ ? Array.from({ length: 16 }, (_, t) => {
      const items = Array.from({ length: 4 + (t % 4) }, (_, i) => [["tomi", "sela", "nupa", "pirato", "meki", "lisu", "wan", "kana"][(t * 3 + i * 5) % 8], 1 + ((t * 7 + i * 11 + i * i * 3) % 23)]);
      const sum = items.reduce((s, [, a]) => s + a, 0) + (t === 5 ? 1 : 0);
      const text = window.__WUGS_SCREENS__.texts?.[t]?.id ?? `tablet-${t}`;
      return [...items, ["dabu", sum]].map(([w, a], i) => ({ segment: `acc-${t}-${i}`, text, content: `${w} ${a}` }));
    }).flat() : window.__WUGS_LINES__ ? Array.from({ length: 300 }, (_, i) => {
      const w = Array.from({ length: 5 }, (_, j) => ["kana", "tomi", "sela", "nupa", "pirato", "meki", "lisu", "wan"][Math.floor(Math.abs(Math.sin(i * 12.9898 + j * 78.233)) * 43758.5453) % 8]);
      return { segment: `line-${i}`, text: `page-${Math.floor(i / 12)}`, content: [i % 5 === 0 ? "dabu" : w[0], ...w.slice(1), ...(i % 4 === 0 ? ["ro"] : [])].join(" ") };
    }) : utterances.filter((u) => u.content !== "").map((u) => ({ segment: u.id, content: u.content })),
    write_converted_track: ({ target, rows }) => ({ track: "tier-after", trackName: target, texts: 1, created: rows.length, updated: 0, unchanged: 0, kept: 0, empty: 0, unknown: [] }),
    orthography_get: () => ({
      profile: "# Kanu practical spelling\nGrapheme\tIPA\tFrequency\nsh\tʃ\t12\nng\tŋ\t9\nch\tt͡ʃ\t7\nj\tdʒ\t4\ny\tj\t6\n^h\tʔ\t3\ne\tɛ\t20\no\tɔ\t18\nx\tNULL\t1\n",
      check: { columns: ["IPA"], rules: 9, problems: [] },
      tracks: [
        { id: "tier-utt", name: "utterance", segments: 64 },
        { id: "tier-ipa", name: "IPA", segments: 52 },
      ],
    }),
    orthography_save: () => ({ columns: ["IPA"], rules: 9, problems: [] }),
    orthography_draft: () => "Grapheme\tIPA\tFrequency\na\ta\t30\ne\te\t20\n",
    orthography_preview: () => ({
      check: { columns: ["IPA"], rules: 9, problems: [] },
      segments: 64,
      changes: [
        { before: "Kesi mopa", after: "kɛsi mɔpa" },
        { before: "shanga yeho", after: "ʃaŋa jɛhɔ" },
        { before: "Hachi jolo", after: "ʔat͡ʃi dʒɔlɔ" },
        { before: "tela senu", after: "tɛla sɛnu" },
      ],
      unknown: [{ text: "q", count: 2, example: "qelo" }],
    }),
    orthography_pronounce: ({ write }) => {
      if (write) window.__WUGS_PRONOUNCED__ = true;
      return { entries: 41, already: 6, unconverted: 2, examples: [{ before: "nikani", after: "nikani" }, { before: "ngai", after: "ŋai" }, { before: "toruma", after: "toɾuma" }], unknown: [{ text: "q", count: 2, example: "qela" }], written: !!write };
    },
    orthography_convert: () => ({ track: "tier-ipa2", trackName: "IPA (converted)", texts: 3, created: 60, updated: 0, unchanged: 0, kept: 0, empty: 4, unknown: [] }),
    typology_alike: () => ({
      answered: 24,
      least: 12,
      languages: [
        { glottocode: "kanu1235", name: "Upper Kanu", family: "Kanuic", macroarea: "Papunesia", compared: 22, same: 20 },
        { glottocode: "lamb1240", name: "Lamba", family: "Kanuic", macroarea: "Papunesia", compared: 19, same: 15 },
        { glottocode: "suto1238", name: "Sutori", family: "Austronesian", macroarea: "Papunesia", compared: 24, same: 16 },
      ],
    }),
    typology_answers: () => [
      { id: "GB020", value: "1", note: "«ang» before common nouns (Kanu notebook 3, p. 12)" },
      { id: "GB024", value: "2", note: "" },
      { id: "GB026", value: "?", note: "ask about colour words" },
    ],
    set_typology_answer: ({ id, value, note }) => ({ id, value, note }),
    readings: () => (window.__WUGS_READINGS__ ??= {
      readings: [{ name: "Letters as written", mode: "letters", values: "k = k\na = a\nt = t\ni = i\nu = u\ns = s\nb = b\np = p\nm = m\nn = n\nl = l\ne = e\no = o", madeFrom: "kata", candidates: "pata\tfoot\nbata = path\ntata: father\nsuka\tdog\npati\tnight\nkunta\tstone\nmola\tmoon", note: "Each letter has its usual value: a reading that should pass." }],
      tried: [],
    }),
    save_reading: ({ reading, was }) => {
      const all = window.__WUGS_READINGS__;
      return (window.__WUGS_READINGS__ = { ...all, readings: [...all.readings.filter((r) => r.name !== was), reading] });
    },
    delete_reading: ({ name }) => (window.__WUGS_READINGS__ = { ...window.__WUGS_READINGS__, readings: window.__WUGS_READINGS__.readings.filter((r) => r.name !== name) }),
    reading_tried: ({ test }) => {
      const all = window.__WUGS_READINGS__;
      return (window.__WUGS_READINGS__ = all.tried.some((t) => t.id === test.id) ? all : { ...all, tried: [test, ...all.tried] });
    },
    sound_words: ({ tierId }) => ({
      tracks: [
        { id: "tier-utt", name: "utterance", words: 64 },
        { id: "tier-ipa", name: "IPA", words: 52 },
        { id: "tier-tone", name: "tones", words: 40 },
        ...(window.__WUGS_SYLLABARY__ ? [{ id: "tier-signs", name: "signs", words: 1400 }] : []),
      ],
      // A track written with tone marks, for the Sounds panel's tone melodies.
      words: tierId === "tier-signs" ? syllabary() : tierId === "tier-tone" ? [["bá", 6], ["kà", 4], ["sâ", 2], ["kálá", 5], ["tálá", 2], ["sálà", 4], ["mɔ́tɔ̀", 3], ["bɛ́lɛ̀", 1], ["kɔ̀lɔ̀", 3], ["pìlì", 2], ["dǎ", 1], ["sákàlá", 2], ["bàlámá", 1]].map(([word, count]) => ({ word, count })) : (tierId === "tier-utt" ? ["kesi mopa", "tela senu"] : ["tʰaka", "ŋaːla", "t͡ʃimbo", "ᵐbeli", "kʼosu", "ɓaɾu", "ǃxoa", "ɛʔɛ", "jɔɣu", "Wiri", "łuwe", "ɲĩda", "fɪsu", "pata", "bata", "tata", "kata", "pati", "bati", "suka", "ʃuka", "smaka", "kunta", "palks", "spina"]).flatMap((w, i) => w.split(" ").map((word) => ({ word, count: (9 - (i % 7)) * (tierId === null ? 10 : 1) })))
        // Every track (the Checks panel): a slip and a variant beside common words.
        .concat(tierId === null ? [{ word: "tʰakka", count: 1 }, { word: "fisu", count: 1 }] : [])
        // Stems that share endings, for the Affixes panel's guesses.
        .concat(tierId === null ? ["kanu", "kanula", "kanuli", "tepa", "tepala", "tepali", "siro", "sirola", "siroli", "moru", "morula", "moruli"].map((word) => ({ word, count: 5 })) : []),
      running: tierId === "tier-utt" ? 64 : 52,
      omitted: 0,
    }),
    character_inventory: () => {
      const place = (context) => ({ textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u02", context });
      const row = (ch, code, name, script, kind, inTexts, inLexicon, flags = [], where = null) => ({ ch, code, name, script, kind, inTexts, inLexicon, place: where, entry: null, flags });
      return {
        mainScript: "Latin",
        notNfc: 0,
        rows: [
          row("а", "U+0430", "cyrillic small letter a", "Cyrillic", "letter", 1, 0, ["A Cyrillic letter among Latin ones: often typed by mistake for a look-alike.", "Used only once."], place("kesi mоpа")),
          row("'", "U+0027", "apostrophe", "Common", "other", 3, 0, ["Looks like «ʼ» (modifier letter apostrophe), which the project also uses."], place("ta'a tela")),
          row("ʼ", "U+02BC", "modifier letter apostrophe", "Common", "letter", 14, 6, ["Looks like «'» (apostrophe), which the project also uses."], place("taʼa senu")),
          row("a", "U+0061", "latin small letter a", "Latin", "letter", 212, 48),
          row("k", "U+006B", "latin small letter k", "Latin", "letter", 96, 21),
          row("ŋ", "U+014B", "latin small letter eng", "Latin", "letter", 40, 9),
          row("ɾ", "U+027E", "latin small letter r with fishhook", "Latin", "letter", 18, 4),
          row("\u0301", "U+0301", "combining acute accent", "Inherited", "mark", 7, 2),
        ],
      };
    },
    lexicon_example_gaps: () => ({ without: 6, fillable: 4 }),
    sound_changes: () => "",
    set_sound_changes: ({ rules }) => rules.trim(),
    word_sketch: ({ lemma }) => lemma.trim().toLowerCase() === "drink" ? {
      lemma: "drink",
      count: 120,
      parsed: 1180,
      groups: [
        { relation: "obj", direction: "dependent", total: 58, items: [["water", 25, 11.6, 25], ["tea", 14, 10.4, 14], ["fish", 2, 6.1, 2], ["bread", 2, 6.0, 2], ["milk", 9, 9.6, 9]].map(([l, c, d, a]) => ({ lemma: l, count: c, logDice: d, after: a })) },
        { relation: "nsubj", direction: "dependent", total: 40, items: [["child", 10, 9.7, 0], ["they", 12, 8.4, 0], ["cattle", 6, 8.9, 0]].map(([l, c, d, a]) => ({ lemma: l, count: c, logDice: d, after: a })) },
      ],
    } : ({
      lemma: lemma.trim().toLowerCase(),
      count: 214,
      parsed: 1180,
      groups: [
        { relation: "obj", direction: "dependent", total: 96, items: [["bread", 31, 11.2, 31], ["fish", 22, 10.6, 22], ["rice", 14, 9.9, 14], ["meat", 9, 9.1, 9], ["fruit", 6, 8.4, 6]].map(([l, c, d, a]) => ({ lemma: l, count: c, logDice: d, after: a })) },
        { relation: "nsubj", direction: "dependent", total: 71, items: [["child", 18, 10.1, 0], ["dog", 12, 9.6, 0], ["they", 15, 8.2, 0], ["we", 11, 7.9, 0]].map(([l, c, d, a]) => ({ lemma: l, count: c, logDice: d, after: a })) },
        { relation: "advmod", direction: "dependent", total: 23, items: [["quickly", 8, 9.4, 7], ["together", 6, 9.0, 6], ["already", 5, 8.1, 1]].map(([l, c, d, a]) => ({ lemma: l, count: c, logDice: d, after: a })) },
        { relation: "xcomp", direction: "head", total: 17, items: [["want", 9, 9.8, 0], ["go", 5, 7.7, 0], ["start", 3, 7.2, 0]].map(([l, c, d, a]) => ({ lemma: l, count: c, logDice: d, after: a })) },
        { relation: "obl:tmod", direction: "dependent", total: 7, items: [["morning", 4, 8.8, 4], ["night", 3, 8.3, 3]].map(([l, c, d, a]) => ({ lemma: l, count: c, logDice: d, after: a })) },
      ],
      frames: [
        { frame: "nsubj obj", count: 88, textId: "t-count", segmentId: "u02", tierId: "tier-utt", content: "The children eat bread every morning." },
        { frame: "nsubj", count: 61, textId: "t-count", segmentId: "u02", tierId: "tier-utt", content: "We ate together." },
        { frame: "obj", count: 30, textId: "t-count", segmentId: "u02", tierId: "tier-utt", content: "Eat the fish!" },
        { frame: "nsubj obj obl", count: 9, textId: "t-count", segmentId: "u02", tierId: "tier-utt", content: "They eat rice with their hands." },
        { frame: "", count: 4, textId: "t-count", segmentId: "u02", tierId: "tier-utt", content: "Eat!" },
      ],
    }),
    archive_readiness: () => ({
      total: 3,
      ready: 1,
      language: ["iso639_3"],
      texts: [
        { textId: "t-market", title: "Greetings at the market", missing: ["date", "place", "speakers", "recording", "consent", "translation"], sentences: 7, transcribed: 7, translated: 2 },
        { textId: "t-fox", title: "The fox and the well", missing: ["genre", "transcription"], sentences: 24, transcribed: 20, translated: 20 },
      ],
    }),
    consent_gaps: () => ({
      texts: [
        { textId: "t-market", title: "Greetings at the market", records: 0, no: [], communityOnly: false },
        { textId: "t-fox", title: "The fox and the well", records: 1, no: ["web-ok"], communityOnly: true },
      ],
      total: 3,
      records: 2,
    }),
    gloss_sense_drift: () => [
      { senseId: "sense-lx-tela1-0", entryId: "lx-tela1", headword: "tela", homograph: 1, senseGloss: "river", textGloss: "stream", count: 3, first: { gloss: "stream", count: 3, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "f03" } },
    ],
    gloss_forms: () => [
      { gloss: "count", count: 12, affixes: 0, textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u01" },
      { gloss: "pl", count: 7, affixes: 7, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "f03" },
      { gloss: "go out", count: 3, affixes: 0, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "u01" },
    ],
    gloss_regloss: () => 7,
    gloss_unglossed_morphs: () => [
      { surface: "ra", key: "ra", kind: "suffix", count: 6, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "f03", elsewhere: [["PST", 14]] },
      { surface: "haru", key: "haru", kind: "root", count: 2, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "u01", elsewhere: [] },
    ],
    gloss_fill: () => 6,
    gloss_settle_drift: (a) => (a.useLexicon ? 3 : 1),
    topics_overview: () => ({
      topics: [
        { name: "Numerals", sentences: [
          { textId: "t-count", textTitle: "Counting to ten", segmentId: "u01", tierId: "tier-utt", content: "nikani ŋai toɾuma kesi", translation: "I count one, two, three", start: 0 },
          { textId: "t-fox", textTitle: "The fox and the well", segmentId: "f03", tierId: "tier-utt", content: "pelu ŋai haru", translation: "the fox found one stone", start: 4200 },
        ] },
        { name: "Person prefixes", sentences: [
          { textId: "t-count", textTitle: "Counting to ten", segmentId: "u01", tierId: "tier-utt", content: "nikani ŋai toɾuma kesi", translation: "I count one, two, three", start: 0 },
        ] },
      ],
    }),
    rename_topic: () => ({ topics: [] }),
    file_under_topic: (a) => ({ filed: Math.max(1, a.lines.length - 1), already: 1 }),
    all_notes: () => ({
      sentences: [
        { noteId: "n1", body: "Is wu- the third person or a plural? Ask again.", textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u01", content: "wu no" },
        { noteId: "n2", body: "Speaker laughed here.", textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u02", content: "fɔɹ faɪv" },
      ],
      entries: [{ entryId: "lx-tela1", headword: "tela", homograph: 1, sense: 1, gloss: "river", body: "Also a stream? Check with the fishers." }],
    }),
    tree_problems: () => ({
      sentences: [{ textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u02", content: "fɔɹ faɪv", problems: ["The tree has 2 roots: words 1 and 2."] }],
      total: 1,
      annotated: 4,
    }),
    lexicon_examples_from_texts: () => 4,
    gloss_missing: () => [
      { surface: "haru", key: "haru", total: 6, variants: [
        { gloss: "stone", count: 5, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "u01" },
        { gloss: "hill", count: 1, textId: "t-greet", textTitle: "Greetings at the market", tierId: "tier-utt", segmentId: "u01" },
      ] },
      { surface: "pelu", key: "pelu", total: 2, variants: [{ gloss: "fox", count: 2, textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "u01" }] },
    ],
    gloss_add_missing: () => ({ entries: 2, senses: 3, linked: 8 }),
    abbreviation_meanings: ({ abbreviations }) => abbreviations.map((a) => (a === "INCL" ? "inclusive (speaker and hearer)" : null)),
    set_abbreviation_meaning: () => null,
    dispersion: () => ({
      words: 1240,
      hits: 14,
      dp: 0.31,
      dpNorm: 0.36,
      texts: [
        { textId: "t-count", title: "Counting to ten", words: 64, hits: 5, positions: [0, 9, 18, 40, 61], meta: [["genre", "procedural"], ["date", "1962"], ["coordinates", "-8.65, 115.22"]] },
        { textId: "t-fox", title: "The fox and the well", words: 812, hits: 8, positions: [12, 40, 41, 200, 333, 520, 700, 790], meta: [["genre", "narrative"], ["date", "1968-07-01"], ["coordinates", "-8.11, 115.09"]] },
        { textId: "t-greet", title: "Greetings at the market", words: 364, hits: 1, positions: [180], meta: [["genre", "conversation"], ["date", "2019"], ["coordinates", "-8.34, 115.51"]] },
        { textId: "t-empty", title: "Untranscribed session", words: 0, hits: 0, positions: [], meta: [] },
      ],
    }),
    // Cosine Delta between the three texts.
    texts_alike: () => ({
      texts: [
        { id: "t-count", title: "Counting to ten", words: 64 },
        { id: "t-fox", title: "The fox and the well", words: 1840 },
        { id: "t-market", title: "Greetings at the market", words: 920 },
      ],
      mfw: 200,
      similarity: [
        [1, -0.42, 0.31],
        [-0.42, 1, -0.58],
        [0.31, -0.58, 1],
      ],
      omitted: 0,
    }),
    keywords: ({ minCount }) => {
      // Computed by the same formulas as src-tauri/src/keywords.rs.
      const c = 23, d = 42, n = c + d;
      const t = (o, e) => (o > 0 && e > 0 ? o * Math.log(o / e) : 0);
      const row = (item, a, b) => {
        const k = a + b, other = n - k;
        let ll = 2 * (t(a, (c * k) / n) + t(b, (d * k) / n) + t(c - a, (c * other) / n) + t(d - b, (d * other) / n));
        if (a / c < b / d) ll = -ll;
        const fa = Math.max(a, 0.5) / c, fb = Math.max(b, 0.5) / d;
        return { item, focus: a, reference: b, logLikelihood: ll, logRatio: Math.log2(fa / fb), percentDiff: ((fa - fb) * 100) / fb, simpleMaths: ((a * 1e6) / c + 1) / ((b * 1e6) / d + 1) };
      };
      const all = [row("nikani", 9, 2), row("toruma", 4, 0), row("liwa", 1, 0), row("ŋai", 3, 16), row("kesi", 0, 11)];
      const rows = all.filter((r) => (r.logLikelihood >= 0 ? r.focus : r.reference) >= (minCount ?? 1));
      return { focusTokens: c, referenceTokens: d, types: 6, omitted: 0, critical: 9.14, rows, lockwords: [row("mopa", 3, 5), row("wuno", 2, 4)] };
    },
    similar_words: ({ word }) => ({
      word: word.toLowerCase(),
      freq: word === "" ? 0 : 12,
      tokens: 317,
      compared: 41,
      rows: [
        { item: "mopa", similarity: 0.71, freq: 9, shared: ["tela", "ni-kani", "ŋai"] },
        { item: "toɾu", similarity: 0.58, freq: 11, shared: ["tela", "wiripa"] },
        { item: "liwa", similarity: 0.42, freq: 6, shared: ["ŋai", "sele"] },
        { item: "kanu", similarity: 0.19, freq: 14, shared: ["wiripa"] },
      ],
    }),
    collocates: ({ node }) => ({
      node: node === "" ? 0 : 23,
      tokens: 65,
      types: 5,
      rows: node === "kesi" ? [
        { item: "ŋai", together: 3, left: 2, right: 1, freq: 19, logLikelihood: 4.1, mutualInformation: 1.1, logDice: 10.6, tScore: 1.2, deltaPNode: 0.12, deltaPCollocate: 0.08 },
        { item: "mopa", together: 5, left: 0, right: 5, freq: 6, logLikelihood: 12.3, mutualInformation: 2.6, logDice: 12.1, tScore: 1.9, deltaPNode: 0.12, deltaPCollocate: 0.08 },
      ] : [
        { item: "ŋai", together: 14, left: 2, right: 12, freq: 19, logLikelihood: 31.42, mutualInformation: 2.11, logDice: 11.11, tScore: 1.2, deltaPNode: 0.12, deltaPCollocate: 0.08 },
        { item: "kesi", together: 6, left: 6, right: 0, freq: 11, logLikelihood: 9.87, mutualInformation: 1.53, logDice: 10.53, tScore: 1.2, deltaPNode: 0.12, deltaPCollocate: 0.08 },
        { item: "toruma", together: 4, left: 1, right: 3, freq: 7, logLikelihood: 5.02, mutualInformation: 1.48, logDice: 10.48, tScore: 1.2, deltaPNode: 0.12, deltaPCollocate: 0.08 },
        { item: "liwa", together: 1, left: 0, right: 1, freq: 1, logLikelihood: 2.6, mutualInformation: 2.9, logDice: 11.9, tScore: 1.2, deltaPNode: 0.12, deltaPCollocate: 0.08 },
        { item: "tekama", together: 1, left: 1, right: 0, freq: 4, logLikelihood: -0.31, mutualInformation: 0.0, logDice: 9.0, tScore: 1.2, deltaPNode: 0.12, deltaPCollocate: 0.08 },
      ],
    }),
    frequencies: ({ kind, size }) =>
      kind === "lemma"
        ? { tokens: 52, types: 3, words: 65, unlabelled: 13, rows: [{ item: "kani", count: 23, texts: 3 }, { item: "ŋai", count: 19, texts: 3 }, { item: "kesi", count: 10, texts: 2 }] }
        : size > 1
        ? { tokens: 58, types: 9, words: 65, once: 5, rows: [{ item: "nikani ŋai", count: 12, texts: 3 }, { item: "ŋai kesi", count: 7, texts: 2 }, { item: "kesi toruma", count: 4, texts: 1 }, { item: "toruma liwa", count: 2, texts: 1 }] }
        : ({
      tokens: kind === "gloss" ? 29 : 65,
      types: kind === "gloss" ? 3 : 6,
      rows:
        kind === "gloss"
          ? [{ item: "1SG", count: 14, texts: 3 }, { item: "count", count: 9, texts: 2 }, { item: "FOC", count: 6, texts: 2 }]
          : kind !== "word"
          ? [{ item: "one", count: 9, texts: 2 }, { item: "two", count: 7, texts: 2 }]
          : [
              { item: "nikani", count: 23, texts: 3, lexicon: "analysed", dp: 0.08 },
              { item: "ŋai", count: 19, texts: 3, lexicon: "entry", dp: 0.14 },
              { item: "kesi", count: 11, texts: 2, lexicon: "entry", dp: 0.41 },
              { item: "toruma", count: 7, texts: 1, lexicon: "none", dp: 0.86 },
              { item: "tekama", count: 4, texts: 2, lexicon: "entry", dp: 0.52 },
              { item: "liwa", count: 1, texts: 1, lexicon: "none", dp: 0.93 },
            ],
        }),
    get_text: ({ textId }) => (textId === "t-count" ? (window.__WUGS_ELAN__ ? elanText() : countingText) : otherText(texts.find((t) => t.id === textId) ?? texts[1])),
    conflict_count: () => conflicts.length,
    list_sources: () => SOURCES,
    source_set_detail: ({ source, key, value }) => {
      const s = SOURCES.find((x) => x.id === source);
      s.details = [...s.details.filter(([k]) => k !== key), ...(value ? [[key, value]] : [])].sort();
      return SOURCES;
    },
    peaks_info: ({ sourceId }) => ({ frames: FRAMES, sampleRate: SAMPLE_RATE, channels: 1, durationMs: DURATION_MS, mediaPath: `${PROJECT_PATH}/blobs/${sourceId}.wav` }),
    peaks_query: peaksQuery,
    media_overview: () => {
      const slice = peaksQuery({ startFrame: 0, endFrame: FRAMES, pixels: 120 });
      return { state: "ready", durationMs: DURATION_MS, mins: slice.mins, maxs: slice.maxs };
    },
    speech_spans: () => utterances.map((u) => [u.startMs + 30, u.endMs - 40]),
    acoustic_analysis: acousticAnalysis,
    spectrogram,
    load_layout: () => null,
    save_layout: () => null,
    kits_list: () => ({ ...kitsView, kits: [...kitsView.kits] }),
    feedback_details: ({ page }) => ({ wugs: "0.1.0", os: "windows", arch: "x86_64", ...page }),
    feedback_retry: () => ({ sent: false, waiting: 0, problem: null, configured: true }),
    feedback_keep: () => "01JC0000000000000000000000",
    feedback_deliver: () => ({ sent: true, waiting: 0, problem: null, configured: true }),
    help_ask: () => ({
      answer: "Select the segment, move the playhead to where it should be cut, and press S (or click Split at the playhead in the Timeline toolbar). The transcription stays on the first part.",
      sources: ["Segment the recording › Split, merge, and nudge"],
    }),
    kit_code: kitCode,
    kit_set_sharing: ({ id, sharing }) => {
      const entry = kitsView.kits.find((k) => k.kit.id === id);
      entry.kit = { ...entry.kit, bundle: { requires: [], ...entry.kit.bundle, ...sharing } };
      return entry;
    },
    notebook_view: () => structuredClone(notebook),
    notebook_add: ({ entry }) => (notebook.entries.push({ ...entry, id: `nbk-${notebook.entries.length + 1}`, version: "0.1.0" }), structuredClone(notebook)),
    notebook_set: ({ id, heading, note }) => {
      const e = notebook.entries.find((x) => x.id === id);
      if (heading !== null) e.heading = heading;
      if (note !== null) e.note = note;
      return structuredClone(notebook);
    },
    notebook_front: ({ title, by }) => (Object.assign(notebook, { title, by }), structuredClone(notebook)),
    notebook_move: ({ id, up }) => {
      const at = notebook.entries.findIndex((x) => x.id === id);
      const to = at + (up ? -1 : 1);
      if (notebook.entries[to] !== undefined) [notebook.entries[at], notebook.entries[to]] = [notebook.entries[to], notebook.entries[at]];
      return structuredClone(notebook);
    },
    notebook_delete: ({ id }) => ((notebook.entries = notebook.entries.filter((x) => x.id !== id)), structuredClone(notebook)),
    web_view: () => ({ ...web }),
    web_start: ({ seeds, maxPages, delaySeconds }) => {
      Object.assign(web, { exists: true, running: true, seeds: [...web.seeds, ...seeds.map((s) => `https://${s}/`)], maxPages, delaySeconds });
      const first = { ...web };
      Object.assign(web, { running: false, asked: 31, kept: 5, waiting: 0, left: { ...web.left, short: 9, robots: 2 }, ended: "It has read every page it could find." });
      return first;
    },
    web_stop: () => null,
    web_clear: () => Object.assign(web, { exists: false, seeds: [], kept: 0 }) && { ...web },
    web_review: () => ({ judged: true, pages: structuredClone(webPages) }),
    web_import: ({ urls }) => {
      for (const p of webPages) p.here ||= urls.includes(p.url);
      return { text: null, lines: [`${urls.length} new texts.`] };
    },
    packages_view: () => structuredClone(packages),
    packages_refresh: () => structuredClone(packages),
    packages_add_index: ({ address }) => {
      packages.indexes.push({ url: `${address.replace(/\/$/u, "")}/catalogue.json`, readAt: 1798300000, packages: 0, leftOut: 0, problem: "", public: false });
      return structuredClone(packages);
    },
    packages_remove_index: ({ url }) => {
      packages.indexes = packages.indexes.filter((i) => i.url !== url);
      return structuredClone(packages);
    },
    package_install: ({ id }) => {
      const row = packages.packages.find((p) => p.id === id);
      const updated = row.standing === "update";
      Object.assign(row, { standing: "installed", installedVersion: row.version, edited: false });
      return { kit: { id, name: row.name }, updated, keptAs: updated ? `${row.name} (mine)` : "", missing: row.requires, view: structuredClone(packages) };
    },
    kit_prepare: ({ folder }) => ({ folder: `${folder}/word-list-sprint-0.2.0-publish`, files: 1, bytes: 512 }),
    kit_add_starter: ({ id }) => {
      const entry = { kit: window.__WUGS_SCREENS__.typology, bundled: false };
      kitsView.starters = kitsView.starters.filter((s) => s.id !== id);
      kitsView.kits.push(entry);
      return entry;
    },
    kit_set_active: ({ id }) => ((kitsView.active = id), null),
    capture_reset: () => 0,
    capture_recovered_list: () => [{ id: "take-20261108-1742", bytes: 5_760_044, durationMs: 60_000, modifiedMs: DAY - 20 * 3600_000 }],
    device_identity: () => ({ publicKey: "ed25519:7f3a9c51d0e8b2a4c6f19e3d7b5a0c2e4f6a8b1d3c5e7f9a0b2c4d6e8f1a3b5c", fingerprint: "K7QF 2M9X 4TRA", store: "keychain", fallbackReason: null }),
    devices_list: () => devicesView,
    discover_peers: () => ["192.168.4.21:47011"],
    assist_models: () => assistModels,
    capabilities: () => capabilities,
    speech_dataset_summary: () => ({ ready: 40, recordedNo: 2, restricted: 1, untimed: 5, noRecording: 0, unchecked: 3, partial: null }),
    speech_dataset_export: ({ folder, date }) => ({ folder: `${folder}/wugs-speech-${date}`, written: 40, problems: [], failed: 0 }),
    corrections_summary: () => ({ ready: 12, recordedNo: 1, restricted: 2, unchecked: 3, unusable: 0, emptied: 1, partial: null }),
    praat_status: () => ({ path: "/usr/bin/praat", version: "6.4.27", chosen: false, problem: null }),
    praat_pending: () => false,
    morphosyntax_setup: () => ({ local: { program: "/usr/bin/udpipe", model: null }, spacy: { python: null, pipeline: null, about: null }, stanza: { python: null, pipeline: null, about: null }, webOk: false }),
    morphosyntax_choose_stanza: ({ python, language }) => ({ python, pipeline: language, about: language ? `Stanza 1.10.1, ${language} (tokenize, pos, lemma, depparse)` : null }),
    morphosyntax_choose_spacy: ({ python, pipeline }) => ({ python, pipeline, about: pipeline ? `spaCy 3.8.18, ${pipeline} 3.8.0 (tok2vec, tagger, parser, attribute_ruler, lemmatizer, ner)` : null }),
    project_language: () => ({ name: "Kanu", glottocode: "abcd1234", iso: "" }),
    // The last document saved, for probes to read back.
    save_document: ({ folder, title, extension, contents }) => {
      window.__WUGS_SAVED__ = { title, extension, contents };
      return { path: `${folder}/${title}.${extension}`, notes: [] };
    },
    set_project_language: ({ language }) => ({ name: language.name.trim(), glottocode: language.glottocode.trim().toLowerCase(), iso: language.iso.trim().toLowerCase() }),
    glottolog_find: ({ query }) =>
      query.toLowerCase().startsWith("tur")
        ? [
            { glottocode: "nucl1301", iso: "tur", name: "Turkish", dialect: false, family: "Turkic", macroarea: "Eurasia", language: "" },
            { glottocode: "turk1304", iso: "tuk", name: "Turkmen", dialect: false, family: "Turkic", macroarea: "Eurasia", language: "" },
            { glottocode: "cypr1248", iso: "", name: "Cypriot Turkish", dialect: true, family: "Turkic", macroarea: "Eurasia", language: "Turkish" },
          ]
        : [],
    corpus_preview: ({ path }) => ({ shape: "jsonLines", name: "kanu_clean", items: 12430, words: 3910000, unread: 2, licence: "", first: ["Nikani ŋai toruma kesi mopa tela. Wiripa nani kesi.", "Tekama liwa senu paki rata.", "Kesi mopa wuno tekal ŋai."], most: 5000, reads: { judged: 1000, like: 640, unsure: 60 } }),
    corpus_import: async ({ asked }) => {
      window.__WUGS_CORPUS__ = asked;
      window.__WUGS_EMIT__("corpus-progress", 240);
      await new Promise((r) => setTimeout(r, 1500));
      return { text: null, lines: [`${asked.take} new texts, 9000 sentences. Each keeps where it came from in its details.`] };
    },
    corpus_stop: () => null,
    add_translation: (args) => ((window.__WUGS_UNDER__ = args), "new-under"),
    export_tables: ({ folder }) => ({ path: `${folder}/wugs-data-2026-12-30`, texts: 3, sentences: 21, words: 65, morphs: 58, senses: 9, restrictedLeftOut: 1 }),
    wikipedia_import: ({ wiki, titles, random }) => {
      window.__WUGS_WIKI__ = { wiki, titles, random };
      return { text: null, lines: [`${titles.length + random} new texts from ${wiki}.wikipedia.org, 40 sentences.`] };
    },
    corpus_tracks: () => [{ id: "tier-utt", name: "utterance" }, { id: "tier-ipa", name: "IPA" }],
    speaker_values: () => [["sex", [["female", 1], ["male", 1]]]],
    track_speakers: () => [["tier-utt", [["sex", "female"]]]],
    metadata_values: () => [
      { key: "genre", values: [["narrative", 2], ["procedural", 1]] },
      { key: "speaker", values: [["A. Speaker (synthetic)", 3]] },
    ],
    text_metadata: () => ({
      fields: [
        { key: "genre", value: "procedural" },
        { key: "speaker", value: "A. Speaker (synthetic)" },
        { key: "date", value: "2024-06-12" },
      ],
      keys: [{ key: "genre", texts: 3 }, { key: "speaker", texts: 3 }, { key: "date", texts: 2 }, { key: "place", texts: 1 }],
    }),
    update_check: () => ({ currentVersion: "0.0.1", available: null }),
    gloss_get: ({ segmentId }) => glossView(segmentId),
    collexemes: () => ({
      constructions: 14,
      tokens: 65,
      types: 4,
      positions: 2,
      rows: [
        { item: "ŋai", together: 7, freq: 12, expected: 2.58, strength: 3.41, logLikelihood: 9.2 },
        { item: "kesi", together: 4, freq: 9, expected: 1.94, strength: 1.52, logLikelihood: 3.1 },
        { item: "mopa", together: 2, freq: 6, expected: 1.29, strength: 0.48, logLikelihood: 0.6 },
        { item: "liwa", together: 1, freq: 15, expected: 3.23, strength: -1.1, logLikelihood: -2.2 },
      ],
    }),
    distinctive_collexemes: () => ({
      first: 14,
      second: 11,
      rows: [
        { item: "ŋai", first: 7, second: 0, strength: 2.9 },
        { item: "kesi", first: 4, second: 3, strength: 0.2 },
        { item: "liwa", first: 0, second: 6, strength: -2.6 },
      ],
    }),
    phon_pairs: () => ({
      tracks: [["tier-chi", "CHI"]],
      omitted: 0,
      pairs: [
        { track: "tier-chi", text: "t-c1", title: "Bath time", segment: "c1", target: "bɔl", actual: "bɑ" },
        { track: "tier-chi", text: "t-c1", title: "Bath time", segment: "c2", target: "dɔɡi", actual: "dɔdi" },
        { track: "tier-chi", text: "t-c2", title: "In the park", segment: "c3", target: "bɔl dɔɡi", actual: "bɔl dɔɡi" },
      ],
    }),
    brown_morphemes: () => [
      {
        tier: "tier-chi",
        name: "CHI",
        sessions: [
          { text: "t-c1", title: "Bath time", utterances: 120, counts: [6, 2, 1, 9, 0, 0, 3, 4, 0, 0, 0, 1, 2, 0] },
          { text: "t-c2", title: "In the park", utterances: 102, counts: [11, 5, 3, 14, 2, 1, 6, 12, 1, 2, 0, 3, 5, 1] },
        ],
      },
    ],
    gloss_still_to_gloss: () => ["u03", "u10"],
    // Sentences like the one on screen, with a translation for the first.
    like_sentences: ({ segmentId }) =>
      segmentId === "u01"
        ? [
            { textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "f03", content: "wuno tekal nikani ra ŋai liwa", translation: "Then I counted one by one.", shared: ["nikani", "ŋai"], score: 0.52 },
            { textId: "t-greet", textTitle: "Greetings at the market", tierId: "tier-utt", segmentId: "g07", content: "senu paki nikani", translation: null, shared: ["nikani"], score: 0.27 },
          ]
        : [],
    // What the translations suggest an unanalysed word means.
    likely_meanings: ({ forms }) => forms.map((f) => (f === "tekal" ? [{ word: "walks", together: 3, of: 4, dice: 0.71 }, { word: "away", together: 2, of: 4, dice: 0.4 }] : [])),
    gloss_add_note: glossEdit,
    gloss_add_topic: glossEdit,
    gloss_remove_topic: glossEdit,
    gloss_set_note: glossEdit,
    sentence_check_status: () => checkStatus(),
    sentence_mark_checked: ({ segmentIds }) => {
      for (const id of segmentIds.length === 0 ? TAGGED : segmentIds) checkedTags.add(id);
      return checkStatus();
    },
    // A tagged sentence for the Sentence panel: ni-kani ŋai toɾu-ma kesi, "I count one, two, three".
    sentence_get: ({ segmentId }) => ({
      segmentId,
      content: "nikani ŋai toɾuma kesi.",
      annotated: true,
      emptyNodes: 0,
      problems: [],
      machine: checkedTags.has(segmentId) ? null : "udpipe kanu-test.udpipe",
      words: [
        { token: "w1", form: "nikani", lemma: "kani", upos: "VERB", xpos: "v", feats: "Person=1|Number=Sing", head: 0, deprel: "root" },
        { token: "w2", form: "ŋai", lemma: "ŋai", upos: "NUM", xpos: "num", feats: "NumType=Card", head: 1, deprel: "obj" },
        { token: "w3", form: "toɾuma", lemma: "toɾu", upos: "NUM", xpos: "num", feats: "NumType=Card", head: 2, deprel: "conj" },
        { token: "w4", form: "kesi", lemma: "kesi", upos: "NUM", xpos: "num", feats: "NumType=Card", head: 2, deprel: "conj" },
        { token: "w5", form: ".", lemma: ".", upos: "PUNCT", xpos: "", feats: "", head: 1, deprel: "punct" },
      ],
    }),
    gloss_tokenize: glossEdit,
    gloss_retokenize: glossEdit,
    gloss_apply: glossEdit,
    gloss_set: glossEdit,
    gloss_pick_sense: glossEdit,
    gloss_lexicon: ({ surface }) =>
      LEXICON.filter((r) => r.lemma.replace(/[-=]/g, "") === surface).map((r) => ({ lexeme: r.id, sense: `sense-${r.id}-0`, lemma: r.lemma, gloss: r.glosses[0] })),
    lexicon_list: ({ query }) => {
      const q = String(query ?? "").toLowerCase();
      return LEXICON.filter((r) => q === "" || r.lemma.includes(q) || r.glosses.some((g) => g.includes(q)));
    },
    lexicon_entry: lexiconEntry,
    // Words of the texts glossed with each entry, for the Commonest order.
    lexicon_uses: () => ({ "lx-kani": 12, "lx-ngai": 5 }),
    gloss_word_types: () => ({
      rows: [
        { form: "nikani", unanalysed: 4, uses: 9, suggestion: { morphs: [{ surface: "ni", type: "prefix", gloss: "1SG", glossesByLang: {}, sense: null }, { surface: "kani", type: "root", gloss: "count", glossesByLang: {}, sense: null }], count: 5, guessed: false }, meanings: [{ word: "counted", together: 4, of: 6, dice: 0.62 }] },
        { form: "kanira", unanalysed: 3, uses: 3, suggestion: { morphs: [{ surface: "kani", type: "root", gloss: "count", glossesByLang: {}, sense: null }, { surface: "ra", type: "suffix", gloss: "PL", glossesByLang: {}, sense: null }], count: 0, guessed: true }, meanings: [] },
        { form: "wuno", unanalysed: 2, uses: 2, suggestion: null, meanings: [{ word: "eats", together: 2, of: 2, dice: 0.8 }, { word: "food", together: 2, of: 2, dice: 0.5 }] },
        { form: "ŋai", unanalysed: 2, uses: 2, suggestion: { morphs: [{ surface: "ŋai", type: "root", gloss: "one", glossesByLang: {}, sense: "sense-lx-ngai-0" }], count: 0, guessed: true }, meanings: [], headword: true },
      ],
      unbrokenWords: 14,
      unbrokenSentences: 3,
      types: 40,
    }),
    gloss_break_all: () => 3,
    gloss_apply_type: () => ({ applied: 4, texts: 2 }),
    // Two page images of «Counting to ten» (the brand wug stands in for a scan), three lines marked.
    facsimile_view: () => facsimile,
    facsimile_set_area: ({ segment, area }) => {
      facsimile.marked = facsimile.marked.filter((m) => m.segment !== segment);
      const s = countingText.segments.find((x) => x.id === segment);
      if (area !== null && s) facsimile.marked.push({ segment, tier: s.tier, content: s.content, area });
      return facsimile;
    },
    facsimile_add_line: ({ area }) => {
      const segment = `u-new-${facsimile.marked.length}`;
      facsimile.marked.push({ segment, tier: "tier-utt", content: "", area });
      return { segment, tier: "tier-utt", view: facsimile };
    },
    facsimile_add_page: () => facsimile,
    facsimile_remove_page: () => facsimile,
    facsimile_move_page: () => facsimile,
    project_affixes: () => {
      const ex = { word: "ni-kani-ra", textId: "t-count", tierId: "tier-utt", segmentId: "seg-1" };
      const a = (surface, kind, gloss, slot, uses, roots, positions, categories, stems = []) => ({ surface, kind, gloss, uses, roots, positions, slot, categories, example: ex, stems, types: roots + 1, hapaxes: Math.max(0, roots - 2) });
      return {
        words: 52,
        withoutRoot: 1,
        indices: { words: 140, morphs: 241, roots: 142, prefixes: 20, suffixes: 46, infixes: 0, clitics: 7, single: 88 },
        affixes: [
          a("ni", "prefix", "1SG", -1, 14, 6, [[-1, 14]], [["verb", 14]]),
          a("ka", "prefix", "2SG", -1, 6, 4, [[-1, 6]], [["verb", 6]]),
          a("ra", "suffix", "PST", 1, 11, 5, [[1, 11]], [["verb", 11]]),
          a("si", "suffix", "PL", 1, 9, 7, [[1, 9]], [["noun", 9]], [["kesi", 4], ["sele", 3], ["liwe", 2]]),
          a("ma", "clitic", "FOC", 2, 7, 6, [[2, 5], [1, 2]], [["verb", 4], ["noun", 3]]),
          // The plural is -su after back vowels: the Forms of one gloss section finds the harmony.
          a("su", "suffix", "PL", 1, 6, 4, [[1, 6]], [["noun", 6]], [["toɾu", 3], ["kanu", 2], ["wuno", 1]]),
        ],
        orders: [
          { first: 2, second: 4, count: 5 },
          { first: 0, second: 2, count: 4 },
          { first: 2, second: 3, count: 2 },
          { first: 4, second: 2, count: 1 },
        ],
      };
    },
    // Two speakers of a CHAT-style transcript: a child and her mother.
    // Three days of work: today's glossing, an earlier day's transcribing and an import.
    work_log: () => {
      const iso = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
      const day = (date, over) => ({ date, segments: 0, transcribed: 0, translated: 0, analysed: 0, glossed: 0, entries: 0, senses: 0, notes: 0, importedTexts: 0, importedEntries: 0, machine: 0, ops: 40, devices: 1, ...over });
      return [day(iso(0), { analysed: 24, glossed: 61, entries: 5, senses: 6 }), day(iso(2), { segments: 18, transcribed: 18, translated: 11, notes: 2 }), day(iso(9), { transcribed: 12, analysed: 30 }), day(iso(12), { importedTexts: 3, devices: 2 })];
    },
    speaker_lengths: () => [
      { tier: "tier-mot", name: "MOT", texts: 2, utterances: 48, words: 211, types: 96, longest: 11, analysed: 48, morphemes: 262, mtld: 52.4, vocd: 58.3, person: "", sex: "", age: "", born: "", byText: [] },
      { tier: "tier-chi", name: "CHI", texts: 2, utterances: 41, words: 83, types: 37, longest: 4, analysed: 30, morphemes: 71, mtld: null, vocd: 31.7, person: "Mina", sex: "female", age: "2;06", born: "2023-05-01",
        byText: [
          { text: "t-c1", title: "Bath time", age: "2;03.12", date: "", utterances: 120, words: 190, analysed: 120, morphemes: 214 },
          { text: "t-c2", title: "In the park", age: "", date: "2025-11-14", utterances: 102, words: 230, analysed: 102, morphemes: 262 },
          { text: "t-c3", title: "Lunch", age: "2;10", date: "", utterances: 41, words: 120, analysed: 30, morphemes: 85 },
        ] },
    ],
    vocabulary_growth: () => {
      // A synthetic curve that flattens: 317 running words over three texts.
      const points = [];
      for (let t = 0; t <= 317; t += 8) points.push({ tokens: t, types: Math.round(2.5 * t ** 0.6) });
      points.push({ tokens: 317, types: Math.round(2.5 * 317 ** 0.6) });
      return { points, tokens: 317, types: Math.round(2.5 * 317 ** 0.6), texts: [{ title: "Counting to ten", at: 0 }, { title: "The fox and the well", at: 65 }, { title: "Greetings at the market", at: 279 }], once: 58, twice: 19 };
    },
    project_progress: () => ({
      texts: [
        { id: "t-count", title: "Counting to ten", recordingMs: 62_000, sentences: 10, transcribed: 10, transcribedMs: 41_000, words: 65, glossedWords: 52, morphs: 97, translated: 9, meta: [["genre", "procedural"], ["speaker", "A. Speaker"], ["coordinates", "-8.51, 115.26"]] },
        { id: "t-fox", title: "The fox and the well", recordingMs: 754_000, sentences: 24, transcribed: 17, transcribedMs: 402_000, words: 214, glossedWords: 60, morphs: 131, translated: 11, meta: [["genre", "narrative"], ["speaker", "B. Speaker"], ["gps", "8°27'S 115°20'E"]] },
        { id: "t-market", title: "Greetings at the market", recordingMs: null, sentences: 7, transcribed: 7, transcribedMs: 0, words: 38, glossedWords: 0, morphs: 0, translated: 7, meta: [["genre", "conversation"], ["place", "the market"]] },
      ],
      recordedMs: 816_000,
      recordingsMissing: 0,
      entries: 22,
      senses: 25,
      sensesWithoutGloss: 1,
      people: 2,
      consentRecords: 2,
    }),
    world_land: () => window.__WUGS_SCREENS__.land,
    saved_searches: () => window.__WUGS_SAVED_SEARCHES__ ?? [],
    align_preview: ({ source, translation }) => {
      window.__WUGS_ALIGN__ = { source, translation };
      return {
        sources: 4, translations: 3, oneToOne: 2, unmatched: 0, already: 0, written: 0,
        pairs: [
          { segment: "a1", source: ["Mtu mmoja alikwenda sokoni asubuhi."], translation: ["A man went to the market in the morning."], hasOne: false },
          { segment: "a2", source: ["Alinunua ndizi.", "Na machungwa."], translation: ["He bought bananas and oranges."], hasOne: false },
          { segment: "a4", source: ["Kisha akarudi nyumbani."], translation: ["Then he went back home."], hasOne: false },
        ],
      };
    },
    save_search: ({ search }) => (window.__WUGS_SAVED_SEARCHES__ = [...(window.__WUGS_SAVED_SEARCHES__ ?? []).filter((x) => x.name.toLowerCase() !== search.name.trim().toLowerCase()), { ...search, name: search.name.trim() }]),
    delete_saved_search: ({ name }) => (window.__WUGS_SAVED_SEARCHES__ = (window.__WUGS_SAVED_SEARCHES__ ?? []).filter((x) => x.name.toLowerCase() !== name.toLowerCase())),
    lexicon_add: () => ({ entry: lexiconEntry({ id: LEXICON[0].id }), notes: [] }),
    frequency_trends: () => ({
      keys: ["date"],
      key: "date",
      labels: ["1950s", "1960s", "1970s", "1980s", "1990s"],
      periodWords: [820, 640, 0, 1210, 930],
      undated: 1,
      tested: 48,
      rising: [
        { item: "toruma", total: 31, rates: [2.4, 4.7, null, 9.1, 12.9], tau: 1 },
        { item: "liwa", total: 18, rates: [1.2, 1.6, null, 3.3, 4.3], tau: 0.82 },
      ],
      falling: [{ item: "ŋai", total: 40, rates: [19.5, 14.1, null, 6.6, 3.2], tau: -1 }],
    }),
    rough_time: () => ({ tier: "tier-utt", tierName: "utterance", sentences: 3, spans: 3, states: [] }),
    rough_untime: () => null,
    set_tier: () => null,
    set_tier_speaker: () => null,
    project_title: () => "Kanu documentation project",
    set_project_title: () => null,
    shift_track: ({ deltaMs }) => ({ tier: "tier-utt", tierName: "utterance", sentences: 5, spans: 0, states: [] }),
    import_sessions: () => ({ sessions: 3, transcribed: 2, empty: 1, recordings: 3, details: 12, failed: [], text: null }),
    export_text: ({ textId }) => {
      (window.__WUGS_EXPORTED__ ??= []).push(textId);
      return { path: `/tmp/out/${textId}.eaf`, notes: [] };
    },
    lexicon_add_words: ({ words }) => {
      window.__WUGS_ADDED_WORDS__ = words.length;
      return words.length;
    },
    // A paradigm answered for whatever axes the panel asks: every cell of the
    // grid, the first one filled, so the coverage line has something to count.
    lexicon_paradigm: ({ id, axes }) => {
      const cells = [];
      const walk = (i, f) => {
        if (i === axes.length) return void cells.push({ features: { ...f }, forms: [] });
        for (const v of axes[i].values) walk(i + 1, { ...f, [axes[i].feature]: v });
      };
      walk(0, {});
      if (cells.length > 0) cells[0].forms.push({ id: "form-1", form: "kani", features: cells[0].features });
      return { lexeme: id, cells, others: [] };
    },
    paradigm_templates: () => paradigmTemplatesFixture,
    save_paradigm_template: ({ template }) => {
      paradigmTemplatesFixture = [...paradigmTemplatesFixture.filter((t) => t.id !== template.id), template];
      return paradigmTemplatesFixture;
    },
    delete_paradigm_template: ({ id }) => (paradigmTemplatesFixture = paradigmTemplatesFixture.filter((t) => t.id !== id)),
    domains_list: () => DOMAINS,
    domain_suggestions: ({ gloss }) => (gloss ? [{ id: "dom-8.1.1.2", code: "8.1.1.2", label: "Ordinal numbers" }, { id: "dom-1.3", code: "1.3", label: "Water" }] : []),
    typing_shortcuts: () => ";n ŋ\nb' ɓ\n;e ɛ",
    set_typing_shortcuts: ({ table }) => table,
    concept_lists_bundled: () => [
      { source: "Swadesh-1955-100", name: "Swadesh 1955 (100)", citation: "Swadesh 1955, via Concepticon", count: 100, listId: listSummary.id },
      { source: "Swadesh-1952-200", name: "Swadesh 1952 (200)", citation: "Swadesh 1952, via Concepticon", count: 200, listId: null },
      { source: "Tadmor-2009-100", name: "Leipzig-Jakarta (100)", citation: "Tadmor 2009, via Concepticon", count: 100, listId: null },
    ],
    concept_lists: () => [listSummary],
    duplicate_sentences: () => ({
      listed: [{ sentence: "wuno tekal nikani ra", copies: [{ textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "f03" }, { textId: "t-market", textTitle: "Greetings at the market", tierId: "tier-utt", segmentId: "g02" }] }],
      groups: 1,
      extra: 1,
      read: 31,
    }),
    unclear_passages: () => ({
      checked: 41,
      total: 2,
      rows: [
        { textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "s3", content: "toruma kesi (?) liwa", startMs: 4200, endMs: 6100, markers: ["(?)"] },
        { textId: "t-fox", textTitle: "The fox and the well", tierId: "tier-utt", segmentId: "f7", content: "wuno tekal xxx ŋai", startMs: 31200, endMs: 33800, markers: ["xxx"] },
      ],
    }),
    segment_timing: () => ({
      timed: 42,
      overlaps: 1,
      short: 1,
      long: 0,
      issues: [
        { kind: "overlap", textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u03", sentence: "kesi mopa", startMs: 4100, endMs: 5600, other: "u02", overlapMs: 180 },
        { kind: "short", textId: "t-count", textTitle: "Counting to ten", tierId: "tier-utt", segmentId: "u07", sentence: "a", startMs: 9000, endMs: 9080, other: null, overlapMs: null },
      ],
    }),
    sentence_lists: () => [{ ...promptView.list }],
    sentence_list_view: () => promptView,
    // A list made from frames, kept for the probe to read back.
    sentence_list_make: ({ name, prompts }) => {
      window.__WUGS_MADE__ = { name, prompts };
      return { id: "frames", name, total: prompts.length, answered: 0, textId: null };
    },
    sentence_answer: ({ prompt, sentence }) => {
      const r = promptView.prompts.find((x) => x.id === prompt);
      r.answers.push({ segmentId: `se-${prompt}-${r.answers.length}`, tierId: "tier-utt", content: sentence });
      promptView.list.answered = promptView.prompts.filter((x) => x.answers.length > 0).length;
      return promptView;
    },
    cognates: () => "y\tKelani\tone\tŋaːi",
    set_cognates: ({ table }) => table,
    word_order: () => {
      const ex = (sentence) => ({ textId: "t-count", tierId: "tier-utt", segmentId: "u02", sentence });
      const o = (label, code, count, sentence = null) => ({ label, code, count, example: sentence === null ? null : ex(sentence) });
      return {
        parsed: 120,
        patterns: [
          { id: "81A", title: "Order of subject, object and verb", orders: [o("SOV", "1", 31, "nani wiripa kani"), o("SVO", "2", 3, "nani kani wiripa"), o("VSO", "3", 0), o("VOS", "4", 0), o("OVS", "5", 1, "wiripa kani nani"), o("OSV", "6", 0)] },
          { id: "83A", title: "Order of object and verb", orders: [o("OV", "1", 52, "wiripa kani"), o("VO", "2", 6, "kani wiripa")] },
          { id: "85A", title: "Order of adposition and noun phrase", orders: [o("Postpositions", "1", 18, "tela ri"), o("Prepositions", "2", 14, "ri tela")] },
          { id: "87A", title: "Order of adjective and noun", orders: [o("Adjective-Noun", "1", 2, "kesi tela"), o("Noun-Adjective", "2", 1, "tela kesi")] },
        ],
      };
    },
    phoible_compare: () => ({
      name: "Kelani",
      own: [{ id: "9001", source: "upsid", name: "Kelani", phonemes: ["p", "b", "t", "d", "k", "ɡ", "ʔ", "m", "n", "ŋ", "s", "h", "l", "ɾ", "w", "j", "t̠ʃ", "a", "e", "i", "o", "u", "ə"] }],
      comparedWith: "Austronesian languages",
      relatives: 48,
      shares: [["a", 48], ["i", 48], ["u", 47], ["k", 47], ["m", 47], ["n", 46], ["t", 45], ["p", 44], ["ŋ", 44], ["s", 43], ["l", 41], ["ʔ", 33], ["ə", 27], ["ɓ", 2], ["ǃ", 0]].map(([phoneme, languages]) => ({ phoneme, languages })),
      edition: "PHOIBLE 2.0 (CC BY-SA 3.0)",
    }),
    phoible_map: ({ phoneme }) => {
      const places = [[-19, 47], [-6, 106], [-8, 115], [1, 104], [14, 121], [10, 124], [-2, 120], [-6, 147], [-9, 160], [-17, 178], [-13, -172], [-27, -109], [23, 121], [-38, 175]];
      const points = places.map(([lat, lon], i) => ({ glottocode: `aust${2000 + i}`, name: `Language ${i + 1}`, lat, lon, value: i % 4 === 0 ? "1" : "0", me: false }));
      points.push({ glottocode: "kela1234", name: "Kelani", lat: 9, lon: 123, value: "0", me: true });
      return { feature: phoneme, question: `Is /${phoneme}/ in the inventory?`, codes: [{ value: "0", label: `no /${phoneme}/` }, { value: "1", label: `/${phoneme}/` }], comparedWith: "Austronesian languages", points, unplaced: 1, land: window.__WUGS_SCREENS__.land, edition: "PHOIBLE 2.0 (CC BY-SA 3.0)" };
    },
    // Three related lects of twelve concepts each, for a tree.
    compare_read: ({ path }) => (path.includes("tree") ? treeLists(path) : {
      name: path.split("/").pop(),
      columns: ["DOCULECT", "CONCEPT", "FORM"],
      skipped: 1,
      forms: [
        ["Kelani", "one", "ŋaːi"], ["Kelani", "two", "tolu"], ["Kelani", "I", "nii"], ["Kelani", "water", "wai"], ["Kelani", "hand", "lima"], ["Kelani", "fish", "sela"],
        ["Moru", "one", "isa"], ["Moru", "two", "doru"], ["Moru", "water", "tela"], ["Moru", "hand", "kamay"], ["Moru", "fish", "ikan"],
      ].map(([language, concept, form]) => ({ language, concept, form })),
    }),
    concept_list_view: () => ({ summary: listSummary, concepts }),
    // Entries glossed like concepts still to do; the links asked for kept for the probe.
    elicit_gloss_matches: () => [
      { conceptId: "con-3", number: 3, conceptGloss: concepts[2].gloss, answer: { senseId: "sense-lx-kulit", lexemeId: "lx-kulit", lemma: "kulit", homograph: null, gloss: `${concepts[2].gloss}; skin`, sound: null } },
      { conceptId: "con-3", number: 3, conceptGloss: concepts[2].gloss, answer: { senseId: "sense-lx-kaun", lexemeId: "lx-kaun", lemma: "kaun", homograph: null, gloss: `${concepts[2].gloss} (of a dog)`, sound: null } },
    ],
    elicit_link_matches: ({ pairs }) => {
      window.__WUGS_LINKED__ = pairs;
      return { summary: listSummary, concepts };
    },
    domain_questions: ({ domainId }) => {
      const d = DOMAINS.find((x) => x.id === domainId) ?? DOMAINS[2];
      return {
        id: d.id,
        code: d.code,
        label: d.label,
        description: d.description,
        questions: [
          { q: "(1) What words refer to numbers?", words: "number, numeral, digit" },
          { q: "(2) What words are used when counting?", words: "count, add up, tally" },
        ],
        words: [{ senseId: "sense-lx-kani-0", lexemeId: "lx-kani", lemma: "kani", homograph: null, gloss: "count" }],
      };
    },
    conflicts_list: () => conflicts,
    people_view: () => peopleView,
    field_sessions_view: () => sessionsLog,
    field_session_add: ({ date }) => {
      sessionsLog.sessions.unshift({ id: `ses-${sessionsLog.sessions.length + 1}`, date, place: "", method: "", notes: "", people: [], texts: [] });
      return sessionsLog;
    },
    field_session_set: ({ session, field, value }) => {
      const s = sessionsLog.sessions.find((x) => x.id === session);
      s[field] = String(value).trim();
      return sessionsLog;
    },
    field_session_person: ({ session, person, add }) => {
      const s = sessionsLog.sessions.find((x) => x.id === session);
      const who = sessionsLog.people.find(([id]) => id === person);
      s.people = add ? [...s.people, who] : s.people.filter(([id]) => id !== person);
      return sessionsLog;
    },
    field_session_delete: ({ session }) => {
      sessionsLog.sessions = sessionsLog.sessions.filter((x) => x.id !== session);
      return sessionsLog;
    },
    person_set_detail: ({ person, key, value }) => {
      const p = peopleView.people.find((x) => x.id === person);
      p.details = [...p.details.filter(([k]) => k !== key), ...(value ? [[key, value]] : [])].sort();
      return peopleView;
    },
    search,
  };
})();
