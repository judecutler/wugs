//! FlexText interlinear texts (FLEx's IGT export).
//!
//! interlinear-text -> Text · phrase -> Segment on the FLEx baseline tier ·
//! first phrase `gls` -> Segment on the free-translation tier · word -> Token
//! · morph -> Morph. Every `<item>` is kept verbatim in `x.flex.items`; the
//! mapped ones are also written to the semantic fields, and on export those
//! fields win, so edits made in wugs reach FLEx.
//!
//! Identity: a text or phrase is its FLEx guid. One without a guid gets a
//! positional key on import and a GUID derived from its wugs id on export,
//! so our own exports re-import onto the same entities. FLEx word and morph
//! guids name shared analyses, not occurrences, so they are kept for export
//! but never used as identity.

use std::collections::HashMap;

use wugs_core::{Project, SCOPE_CONFIG};
use wugs_model::{pos_seq, Value};
use wugs_xml::{self as xml, XmlNode};

use crate::common::*;
use crate::lift::ordered_children;

const F_GUID: &str = "x.flex.guid";
const F_ITEMS: &str = "x.flex.items";
const F_LANGUAGES: &str = "x.flex.languages";
const F_PARAGRAPH: &str = "x.flex.paragraph";
const F_PARAGRAPH_GUID: &str = "x.flex.paragraph_guid";
const F_WORD_KIND: &str = "x.flex.kind";
const F_MORPH_TYPE: &str = "x.flex.type";
/// All attributes of the source element, re-emitted on export under the ones
/// wugs derives (FLEx's `media-file`, `speaker`, dates…).
const F_ATTRS: &str = "x.flex.attrs";
const F_PARAGRAPH_ATTRS: &str = "x.flex.paragraph_attrs";
/// Children of `<interlinear-text>` the importer does not model (for
/// example `<media-files>`), carried verbatim.
const F_EXTRA: &str = "x.flex.extra";

pub const TIER_BASELINE: &str = "flextext:baseline";
pub const TIER_FREE: &str = "flextext:free";

#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub kind: String,
    pub lang: String,
    pub text: String,
}

#[derive(Debug, Default)]
pub struct ImportReport {
    /// One wugs text per `<interlinear-text>`, in document order.
    pub texts: Vec<String>,
    pub texts_created: usize,
    pub phrases_created: usize,
    /// Phrases already here (matched by guid, else by what they say).
    pub phrases_skipped: usize,
    /// Of those, the ones that got something they lacked: their text, words,
    /// morphs, glosses or a translation.
    pub phrases_filled: usize,
    /// Of those, the ones that say something else in the file. They stay as
    /// they are here; this is what they say here.
    pub phrases_differ: Vec<String>,
    pub tokens_created: usize,
    pub morphs_created: usize,
    /// Morphs linked to the one lexicon sense whose lemma and gloss match.
    pub senses_linked: usize,
    pub links_ambiguous: usize,
    pub links_unmatched: usize,
    pub not_carried: NotCarried,
    pub commits: usize,
    pub findings: usize,
}

struct IText {
    origin: String,
    guid: Option<String>,
    attrs: Value,
    extra: Vec<Value>,
    items: Vec<Item>,
    languages: Vec<Value>,
    paragraphs: Vec<Para>,
}

struct Para {
    guid: Option<String>,
    attrs: Value,
    phrases: Vec<Phrase>,
}

struct Phrase {
    origin: String,
    guid: Option<String>,
    attrs: Value,
    begin: Option<f64>,
    end: Option<f64>,
    items: Vec<Item>,
    words: Vec<Word>,
}

struct Word {
    origin: String,
    guid: Option<String>,
    attrs: Value,
    items: Vec<Item>,
    morphs: Vec<Morph>,
}

struct Morph {
    origin: String,
    guid: Option<String>,
    attrs: Value,
    flex_type: Option<String>,
    items: Vec<Item>,
}

fn first<'a>(items: &'a [Item], kind: &str) -> Option<&'a Item> {
    items.iter().find(|i| i.kind == kind)
}

/// FLEx morph types -> DATA-MODEL Morph.type. The original is kept in
/// `x.flex.type` for export.
fn morph_type(flex: Option<&str>) -> &'static str {
    match flex.unwrap_or("stem") {
        "stem" | "root" | "bound root" | "bound stem" | "particle" | "phrase" => "root",
        "prefix" | "prefixing interfix" => "prefix",
        "suffix" | "suffixing interfix" => "suffix",
        "infix" | "infixing interfix" => "infix",
        "circumfix" => "circumfix",
        "clitic" | "enclitic" | "proclitic" => "clitic",
        _ => "other",
    }
}

/// DATA-MODEL Morph.type -> the FLEx type to export: the original when the
/// type was not changed in wugs, else the nearest FLEx name.
fn flex_morph_type(wugs: Option<&str>, original: Option<&str>) -> Option<String> {
    match (wugs, original) {
        (Some(w), Some(o)) if morph_type(Some(o)) == w => Some(o.to_string()),
        (Some("root"), _) => Some("stem".to_string()),
        (Some("other"), o) => o.map(str::to_string),
        (Some(w), _) => Some(w.to_string()),
        (None, o) => o.map(str::to_string),
    }
}

/// Import every `<interlinear-text>` in a FlexText document. Import the LIFT
/// lexicon first: morphs link to senses at import time.
///
/// Txns: one for the shared tiers (config scope), one per text creation, one
/// per phrase (segment, free translation, tokens and morphs; text scope).
/// A phrase already in the project (matched by origin, else by what it says in
/// a text already here) keeps everything it has and takes only what it lacks,
/// so a text sent to FLEx for glossing comes back glossed.
pub fn import_flextext(project: &mut Project, input: &str, title_fallback: &str) -> Result<ImportReport, ImportError> {
    let mut report = ImportReport::default();
    let texts = parse_flextext(input, &mut report)?;
    let mut flex_tiers: Option<(String, String)> = None;
    let senses = SenseIndex::build(project)?;
    let mut text_index = origin_index(project, "text")?;
    for t in crate::lift::live_of_kind(project, "text")? {
        text_index.entry(derived_guid(&t)).or_insert(t);
    }

    for it in texts {
        let text = match resolve_origin(project, &text_index, "text", &it.origin)? {
            Some(id) => id,
            None => {
                let title = first(&it.items, "title").map(|i| i.text.clone()).unwrap_or_else(|| title_fallback.to_string());
                let mut fields = vec![
                    ("title", Value::str(&title)),
                    ("kind", Value::str("unspecified")),
                    (F_ORIGIN, Value::str(&it.origin)),
                    (F_ITEMS, items_value(&it.items)),
                    (F_LANGUAGES, Value::Arr(it.languages.clone())),
                    (F_ATTRS, it.attrs.clone()),
                    (F_EXTRA, Value::Arr(it.extra.clone())),
                ];
                if let Some(g) = &it.guid {
                    fields.push((F_GUID, Value::str(g)));
                }
                let mut t = project.intent("import-flextext");
                let id = t.create_scope_root("text", "txt", fields);
                t.commit()?;
                report.texts_created += 1;
                report.commits += 1;
                id
            }
        };
        report.texts.push(text.clone());

        let existing: HashMap<String, String> = {
            let mut m = HashMap::new();
            for seg in project.proj.children_by_ref("text", &text, "segment")? {
                m.insert(derived_guid(&seg), seg.clone());
                if let Some(o) = project.proj.field_str(&seg, F_ORIGIN)? {
                    m.insert(o, seg);
                }
            }
            m
        };

        let which = match_phrases(project, &it, &existing)?;
        // New phrases of a text that was not FLEx's go on its own track.
        let mut tiers: Option<(String, String)> = None;
        if let Some(seg) = which.values().min() {
            let own = project.proj.field_str(seg, "tier")?.unwrap_or_default();
            if !own.is_empty() && project.proj.field_str(&own, F_ORIGIN)?.as_deref() != Some(TIER_BASELINE) {
                tiers = Some((own.clone(), String::new()));
            }
        }

        let mut phrase_no = 0;
        for (pi, para) in it.paragraphs.iter().enumerate() {
            for ph in &para.phrases {
                let pos = pos_seq(phrase_no);
                phrase_no += 1;
                if let Some(seg) = which.get(&ph.origin) {
                    report.phrases_skipped += 1;
                    fill_phrase(project, &text, seg, &pos, ph, &senses, &mut report)?;
                    continue;
                }
                if tiers.is_none() {
                    if flex_tiers.is_none() {
                        flex_tiers = Some(ensure_tiers(project, &mut report)?);
                    }
                    tiers.clone_from(&flex_tiers);
                }
                if let Some((own, free)) = &mut tiers {
                    if free.is_empty() && first(&ph.items, "gls").is_some() {
                        *free = translation_tier(project, own)?;
                    }
                }
                let (baseline, free) = tiers.clone().expect("set above");
                let mut t = project.intent("import-flextext");
                let mut fields = vec![
                    ("text", Value::str(&text)),
                    ("tier", Value::str(&baseline)),
                    ("pos", Value::str(&pos)),
                    ("content", Value::str(&phrase_content(ph))),
                    (F_ORIGIN, Value::str(&ph.origin)),
                    (F_ITEMS, items_value(&ph.items)),
                    (F_PARAGRAPH, Value::Num(pi as f64)),
                    (F_PARAGRAPH_ATTRS, para.attrs.clone()),
                    (F_ATTRS, ph.attrs.clone()),
                ];
                if let Some(b) = ph.begin {
                    fields.push(("start", Value::Num(b)));
                }
                if let Some(e) = ph.end {
                    fields.push(("end", Value::Num(e)));
                }
                if let Some(g) = &ph.guid {
                    fields.push((F_GUID, Value::str(g)));
                }
                if let Some(g) = &para.guid {
                    fields.push((F_PARAGRAPH_GUID, Value::str(g)));
                }
                let seg = t.create("segment", "seg", &text, fields);
                // FLEx's Note line: each note item is also a note on the
                // sentence (an Annotation), so wugs shows and edits it; the
                // export writes the item back only from these notes.
                for note in ph.items.iter().filter(|i| i.kind == "note" && !i.text.trim().is_empty()) {
                    t.create("annotation", "ann", &text, vec![("target", Value::str(&seg)), ("kind", Value::str("note")), ("body", Value::str(&note.text))]);
                }
                if let Some(gls) = first(&ph.items, "gls") {
                    t.create(
                        "segment",
                        "seg",
                        &text,
                        vec![
                            ("text", Value::str(&text)),
                            ("tier", Value::str(&free)),
                            ("pos", Value::str(&pos)),
                            ("parent", Value::str(&seg)),
                            ("content", Value::str(&gls.text)),
                        ],
                    );
                }
                create_words(&mut t, &text, &seg, &ph.words, &senses, &mut report);
                let res = t.commit()?;
                report.phrases_created += 1;
                report.commits += 1;
                report.findings += res.findings.len();
            }
        }
    }
    Ok(report)
}

/// Which segment here each phrase of the file is: by guid or origin, else, in a
/// text already here, the first unclaimed one saying the same.
fn match_phrases(project: &Project, it: &IText, existing: &HashMap<String, String>) -> Result<HashMap<String, String>, String> {
    let phrases = || it.paragraphs.iter().flat_map(|p| &p.phrases);
    let mut which: HashMap<String, String> = HashMap::new();
    for ph in phrases() {
        if let Some(seg) = existing.get(&ph.origin) {
            which.insert(ph.origin.clone(), seg.clone());
        }
    }
    let taken: std::collections::HashSet<&String> = which.values().collect();
    let mut free: HashMap<String, Vec<String>> = HashMap::new();
    let mut rest: Vec<&String> = existing.values().filter(|s| !taken.contains(s)).collect();
    rest.sort();
    rest.dedup();
    let mut placed = Vec::new();
    for seg in rest {
        placed.push((project.proj.field_str(seg, "pos")?.unwrap_or_default(), seg.clone()));
    }
    placed.sort();
    for (_, seg) in placed.into_iter().rev() {
        let role = crate::languages::tier_role(project, &project.proj.field_str(&seg, "tier")?.unwrap_or_default())?;
        let says = letters(&project.proj.field_str(&seg, "content")?.unwrap_or_default());
        if !says.is_empty() && matches!(role.as_deref(), None | Some("transcription")) {
            free.entry(says).or_default().push(seg);
        }
    }
    for ph in phrases() {
        if !which.contains_key(&ph.origin) {
            if let Some(seg) = free.get_mut(&letters(&project.proj.nfc(&phrase_content(ph)))).and_then(Vec::pop) {
                which.insert(ph.origin.clone(), seg);
            }
        }
    }
    Ok(which)
}

/// A line's letters, marks and digits: what two spellings of its spacing and
/// punctuation share.
fn letters(s: &str) -> String {
    wugs_model::words_of(s).concat().chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// The first translation track paired with `sentences`, made when there is none.
fn translation_tier(project: &mut Project, sentences: &str) -> Result<String, String> {
    for t in project.proj.entities_of_kind("tier")? {
        if project.proj.field_str(&t, "kind")?.as_deref() == Some("symbolic-association")
            && project.proj.field_str(&t, "parent")?.as_deref() == Some(sentences)
            && crate::languages::tier_role(project, &t)?.as_deref() == Some("translation")
        {
            return Ok(t);
        }
    }
    Ok(project.add_translation_tier("translation", sentences)?.0)
}

fn word_form(w: &Word) -> (&str, &str) {
    match first(&w.items, "txt").or_else(|| first(&w.items, "punct")) {
        Some(i) => (i.kind.as_str(), i.text.as_str()),
        None => ("txt", ""),
    }
}

fn create_words(t: &mut wugs_core::Txn<'_>, text: &str, seg: &str, words: &[Word], senses: &SenseIndex, report: &mut ImportReport) -> Vec<String> {
    let mut out = Vec::new();
    for (wi, w) in words.iter().enumerate() {
        let (kind, form) = word_form(w);
        let mut fields = vec![
            ("segment", Value::str(seg)),
            ("pos", Value::str(&pos_seq(wi))),
            ("form", Value::str(form)),
            (F_WORD_KIND, Value::str(if kind == "punct" { "punct" } else { "word" })),
            (F_ORIGIN, Value::str(&w.origin)),
            (F_ITEMS, items_value(&w.items)),
            (F_ATTRS, w.attrs.clone()),
        ];
        if let Some(g) = &w.guid {
            fields.push((F_GUID, Value::str(g)));
        }
        let tok = t.create("token", "tok", text, fields);
        report.tokens_created += 1;
        create_morphs(t, text, &tok, &w.morphs, senses, report);
        out.push(tok);
    }
    out
}

fn create_morphs(t: &mut wugs_core::Txn<'_>, text: &str, tok: &str, morphs: &[Morph], senses: &SenseIndex, report: &mut ImportReport) {
    for (mi, m) in morphs.iter().enumerate() {
        let surface = first(&m.items, "txt").map(|i| i.text.as_str()).unwrap_or("");
        let mut fields = vec![
            ("token", Value::str(tok)),
            ("pos", Value::str(&pos_seq(mi))),
            ("surface", Value::str(surface)),
            ("type", Value::str(morph_type(m.flex_type.as_deref()))),
            (F_ORIGIN, Value::str(&m.origin)),
            (F_ITEMS, items_value(&m.items)),
            (F_ATTRS, m.attrs.clone()),
        ];
        let gloss = first(&m.items, "gls").map(|i| i.text.clone());
        if let Some(g) = &gloss {
            fields.push(("gloss", Value::str(g)));
        }
        if let Some(ft) = &m.flex_type {
            fields.push((F_MORPH_TYPE, Value::str(ft)));
        }
        if let Some(g) = &m.guid {
            fields.push((F_GUID, Value::str(g)));
        }
        let cf = first(&m.items, "cf").map(|i| i.text.as_str()).unwrap_or(surface);
        match senses.lookup(cf, gloss.as_deref()) {
            Link::One(sen) => {
                fields.push(("sense", Value::str(&sen)));
                report.senses_linked += 1;
            }
            Link::Many => report.links_ambiguous += 1,
            Link::None => report.links_unmatched += 1,
        }
        t.create("morph", "mor", text, fields);
        report.morphs_created += 1;
    }
}

/// Give a phrase already here what the file has and it lacks: its words when it
/// has none, the morphs of a word no one analysed, a gloss left empty, a
/// translation. What it has already is never changed; when the file says
/// otherwise, or a person here took it away, the phrase is reported instead.
fn fill_phrase(project: &mut Project, text: &str, seg: &str, pos: &str, ph: &Phrase, senses: &SenseIndex, report: &mut ImportReport) -> Result<(), String> {
    let p = &project.proj;
    let content = p.field_str(seg, "content")?.unwrap_or_default();
    let same = |a: &str, b: &str| strip_markers(a.trim()) == strip_markers(b.trim());
    let mut differs = false;
    // A sentence nobody had written down yet.
    let theirs = p.nfc(phrase_content(ph).trim());
    let written = (content.trim().is_empty() && !theirs.is_empty()).then_some(theirs);
    let says_here = written.clone().unwrap_or_else(|| content.clone());

    let mut here: Vec<String> = Vec::new();
    for tok in p.members(seg)? {
        if !p.is_punct_token(&tok) {
            here.push(tok);
        }
    }
    let words: Vec<&Word> = ph.words.iter().filter(|w| word_form(w).0 != "punct").collect();
    let analysed = words.iter().any(|w| !w.morphs.is_empty());
    let mut all_words = false;
    let mut morphs: Vec<(String, usize)> = Vec::new();
    let mut glosses: Vec<(String, String)> = Vec::new();
    if here.is_empty() {
        // A list left empty is a person's doing.
        let cleared = p.field(seg, "tokens")?.is_some();
        let says = letters(&p.nfc(&words.iter().map(|w| word_form(w).1).collect::<Vec<_>>().join(" ")));
        all_words = analysed && !cleared && says == letters(&says_here);
        differs |= !words.is_empty() && says != letters(&says_here);
    } else if !words.is_empty() {
        let mut aligned = here.len() == words.len();
        for (tok, w) in here.iter().zip(&words) {
            aligned &= p.field_str(tok, "form")?.unwrap_or_default().trim() == p.nfc(word_form(w).1).trim();
        }
        differs |= !aligned;
        for (i, (tok, w)) in here.iter().zip(&words).enumerate().filter(|_| aligned) {
            let mine = p.members(tok)?;
            if w.morphs.is_empty() {
                continue;
            }
            if mine.is_empty() {
                if p.field(tok, "morphs")?.is_some() {
                    differs = true;
                } else {
                    morphs.push((tok.clone(), i));
                }
                continue;
            }
            let mut surfaces = mine.len() == w.morphs.len();
            for (m, f) in mine.iter().zip(&w.morphs) {
                surfaces &= same(&p.field_str(m, "surface")?.unwrap_or_default(), &p.nfc(first(&f.items, "txt").map_or("", |i| i.text.as_str())));
            }
            differs |= !surfaces;
            for (m, f) in mine.iter().zip(&w.morphs).filter(|_| surfaces) {
                let theirs = p.nfc(first(&f.items, "gls").map_or("", |i| i.text.trim()));
                let ours = p.field_str(m, "gloss")?.unwrap_or_default();
                if ours.trim().is_empty() && !theirs.is_empty() {
                    glosses.push((m.clone(), theirs));
                } else if !theirs.is_empty() && !same(&ours, &theirs) {
                    differs = true;
                }
            }
        }
    }

    let mut translation = None;
    if let Some(theirs) = first(&ph.items, "gls").map(|i| p.nfc(i.text.trim())).filter(|t| !t.is_empty()) {
        let ours = crate::languages::translations_of(project, seg)?;
        if ours.is_empty() {
            let mut gone = false;
            for c in p.children_by_ref_with_deleted("parent", seg, "segment")? {
                gone |= p.is_tombstoned(&c)?;
            }
            if gone {
                differs = true;
            } else {
                translation = Some(theirs);
            }
        } else if !ours.iter().any(|(_, t)| t.trim() == theirs) {
            differs = true;
        }
    }

    if differs {
        report.phrases_differ.push(content);
    }
    if written.is_none() && !all_words && morphs.is_empty() && glosses.is_empty() && translation.is_none() {
        return Ok(());
    }
    let track = match &translation {
        Some(_) => {
            let own = p.field_str(seg, "tier")?.unwrap_or_default();
            Some(translation_tier(project, &own)?)
        }
        None => None,
    };
    let mut t = project.intent("import-flextext");
    if let Some(w) = &written {
        t.text_edit("segment", seg, text, "content", w)?;
    }
    if all_words {
        create_words(&mut t, text, seg, &ph.words, senses, report);
    }
    for (tok, i) in &morphs {
        create_morphs(&mut t, text, tok, &words[*i].morphs, senses, report);
    }
    for (m, g) in &glosses {
        t.set("morph", m, text, "gloss", Value::str(g))?;
    }
    if let (Some(content), Some(tier)) = (&translation, &track) {
        t.create(
            "segment",
            "seg",
            text,
            vec![("text", Value::str(text)), ("tier", Value::str(tier)), ("pos", Value::str(pos)), ("parent", Value::str(seg)), ("content", Value::str(content))],
        );
    }
    let res = t.commit()?;
    report.phrases_filled += 1;
    report.commits += 1;
    report.findings += res.findings.len();
    Ok(())
}

/// A phrase's own `txt` item if it has one, else its words joined the way
/// FLEx displays them: spaces between words, punctuation attached.
fn phrase_content(ph: &Phrase) -> String {
    if let Some(i) = first(&ph.items, "txt") {
        return i.text.clone();
    }
    let mut out = String::new();
    for w in &ph.words {
        if let Some(i) = first(&w.items, "txt") {
            if !out.is_empty() {
                out.push(' ');
            }
            out.push_str(&i.text);
        } else if let Some(p) = first(&w.items, "punct") {
            out.push_str(&p.text);
        }
    }
    out
}

fn ensure_tiers(project: &mut Project, report: &mut ImportReport) -> Result<(String, String), ImportError> {
    let index = origin_index(project, "tier")?;
    if let (Some(b), Some(f)) = (index.get(TIER_BASELINE), index.get(TIER_FREE)) {
        return Ok((b.clone(), f.clone()));
    }
    let mut t = project.intent("import-flextext");
    let baseline = match index.get(TIER_BASELINE) {
        Some(b) => b.clone(),
        None => t.create(
            "tier",
            "tir",
            SCOPE_CONFIG,
            vec![
                ("name", Value::str("Baseline (FLEx)")),
                ("kind", Value::str("time-aligned")),
                (F_ORIGIN, Value::str(TIER_BASELINE)),
            ],
        ),
    };
    let free = match index.get(TIER_FREE) {
        Some(f) => f.clone(),
        None => t.create(
            "tier",
            "tir",
            SCOPE_CONFIG,
            vec![
                ("name", Value::str("Free translation (FLEx)")),
                ("kind", Value::str("symbolic-association")),
                ("parent", Value::str(&baseline)),
                (F_ORIGIN, Value::str(TIER_FREE)),
            ],
        ),
    };
    t.commit()?;
    report.commits += 1;
    Ok((baseline, free))
}

enum Link {
    One(String),
    Many,
    None,
}

/// (form, gloss) -> senses, where form is a lemma or citation form with and
/// without its affix markers.
struct SenseIndex(HashMap<(String, String), Vec<String>>);

fn strip_markers(s: &str) -> &str {
    s.trim_matches(|c| matches!(c, '-' | '=' | '~'))
}

impl SenseIndex {
    fn build(project: &Project) -> Result<SenseIndex, String> {
        let p = &project.proj;
        let mut m: HashMap<(String, String), Vec<String>> = HashMap::new();
        for lex in crate::lift::live_of_kind(project, "lexeme")? {
            let mut forms: Vec<String> = Vec::new();
            for f in ["lemma", "citation"] {
                if let Some(v) = p.field_str(&lex, f)? {
                    forms.push(strip_markers(&v).to_string());
                }
            }
            forms.sort();
            forms.dedup();
            for sen in p.children_by_ref("lexeme", &lex, "sense")? {
                let gloss = p.field_str(&sen, "gloss")?.unwrap_or_default();
                for f in &forms {
                    m.entry((f.clone(), gloss.clone())).or_default().push(sen.clone());
                }
            }
        }
        Ok(SenseIndex(m))
    }

    fn lookup(&self, form: &str, gloss: Option<&str>) -> Link {
        let Some(g) = gloss else { return Link::None };
        match self.0.get(&(strip_markers(form).to_string(), g.to_string())).map(Vec::as_slice) {
            Some([one]) => Link::One(one.clone()),
            Some([_, _, ..]) => Link::Many,
            _ => Link::None,
        }
    }
}

// ------------------------------------------------------------------ parse

fn parse_flextext(input: &str, report: &mut ImportReport) -> Result<Vec<IText>, ImportError> {
    let root = xml::parse(input)?;
    if root.name != "document" {
        return Err(format_err(format!("root element is <{}>, expected <document>", root.name)));
    }
    let doc_key = format!("flextext-fnv:{:016x}", fnv1a(input));
    let mut out = Vec::new();
    for (ti, it) in root.children.iter().enumerate() {
        if it.name != "interlinear-text" {
            report.not_carried.add(&it.name);
            continue;
        }
        let guid = it.attr("guid").map(str::to_string);
        let origin = guid.clone().unwrap_or_else(|| format!("{doc_key}#{ti}"));
        let mut text = IText {
            origin,
            guid,
            attrs: attrs_value(it),
            extra: Vec::new(),
            items: Vec::new(),
            languages: Vec::new(),
            paragraphs: Vec::new(),
        };
        for c in &it.children {
            match c.name.as_str() {
                "item" => text.items.push(item(c, report)?),
                "paragraphs" => {
                    for (pi, p) in c.children_named("paragraph").enumerate() {
                        text.paragraphs.push(parse_para(p, &text.origin, pi, report)?);
                    }
                }
                "languages" => {
                    for l in c.children_named("language") {
                        text.languages.push(Value::Obj(
                            l.attrs.iter().map(|(k, v)| (k.clone(), Value::str(v))).collect(),
                        ));
                    }
                }
                _ => text.extra.push(node_value(c)),
            }
        }
        out.push(text);
    }
    let mut seen = std::collections::HashSet::new();
    for o in out
        .iter()
        .flat_map(|t| std::iter::once(&t.origin).chain(t.paragraphs.iter().flat_map(|p| p.phrases.iter().map(|ph| &ph.origin))))
    {
        if !seen.insert(o.clone()) {
            return Err(format_err(format!("duplicate text or phrase guid {o}")));
        }
    }
    Ok(out)
}

fn parse_para(p: &XmlNode, text: &str, pi: usize, report: &mut ImportReport) -> Result<Para, ImportError> {
    let guid = p.attr("guid").map(str::to_string);
    let mut para = Para {
        guid,
        attrs: attrs_value(p),
        phrases: Vec::new(),
    };
    for c in &p.children {
        match c.name.as_str() {
            "phrases" => {
                for (phi, ph) in c.children_named("phrase").enumerate() {
                    para.phrases.push(parse_phrase(ph, &format!("{text}#p{pi}.{phi}"), report)?);
                }
            }
            other => report.not_carried.add(&format!("paragraph/{other}")),
        }
    }
    Ok(para)
}

fn parse_phrase(ph: &XmlNode, fallback: &str, report: &mut ImportReport) -> Result<Phrase, ImportError> {
    let guid = ph.attr("guid").map(str::to_string);
    let origin = guid.clone().unwrap_or_else(|| fallback.to_string());
    let mut phrase = Phrase {
        begin: opt_ms(ph, "begin-time-offset")?,
        end: opt_ms(ph, "end-time-offset")?,
        origin,
        guid,
        attrs: attrs_value(ph),
        items: Vec::new(),
        words: Vec::new(),
    };
    for c in &ph.children {
        match c.name.as_str() {
            "item" => phrase.items.push(item(c, report)?),
            "words" => {
                for (wi, w) in c.children_named("word").enumerate() {
                    phrase.words.push(parse_word(w, &format!("{}#w{wi}", phrase.origin), report)?);
                }
            }
            other => report.not_carried.add(&format!("phrase/{other}")),
        }
    }
    Ok(phrase)
}

fn parse_word(w: &XmlNode, origin: &str, report: &mut ImportReport) -> Result<Word, ImportError> {
    let mut word = Word {
        origin: origin.to_string(),
        guid: w.attr("guid").map(str::to_string),
        attrs: attrs_value(w),
        items: Vec::new(),
        morphs: Vec::new(),
    };
    for c in &w.children {
        match c.name.as_str() {
            "item" => word.items.push(item(c, report)?),
            "morphemes" => {
                for (mi, m) in c.children_named("morph").enumerate() {
                    let mut morph = Morph {
                        origin: format!("{}#m{mi}", word.origin),
                        guid: m.attr("guid").map(str::to_string),
                        attrs: attrs_value(m),
                        flex_type: m.attr("type").map(str::to_string),
                        items: Vec::new(),
                    };
                    for mc in &m.children {
                        match mc.name.as_str() {
                            "item" => morph.items.push(item(mc, report)?),
                            other => report.not_carried.add(&format!("morph/{other}")),
                        }
                    }
                    word.morphs.push(morph);
                }
            }
            other => report.not_carried.add(&format!("word/{other}")),
        }
    }
    Ok(word)
}

fn item(node: &XmlNode, report: &mut ImportReport) -> Result<Item, ImportError> {
    for (k, _) in node.attrs.iter().filter(|(k, _)| k != "type" && k != "lang") {
        report.not_carried.add(&format!("item@{k}"));
    }
    for c in &node.children {
        report.not_carried.add(&format!("item/{}", c.name));
    }
    Ok(Item {
        kind: req(node, "type")?.to_string(),
        lang: node.attr("lang").unwrap_or("").to_string(),
        text: node.deep_text(),
    })
}

fn items_value(items: &[Item]) -> Value {
    Value::Arr(
        items
            .iter()
            .map(|i| Value::Arr(vec![Value::str(&i.kind), Value::str(&i.lang), Value::str(&i.text)]))
            .collect(),
    )
}

fn items_from(v: Option<Value>) -> Vec<Item> {
    let Some(Value::Arr(a)) = v else { return Vec::new() };
    a.iter()
        .filter_map(|x| match x {
            Value::Arr(p) if p.len() == 3 => Some(Item {
                kind: p[0].as_str()?.to_string(),
                lang: p[1].as_str()?.to_string(),
                text: p[2].as_str()?.to_string(),
            }),
            _ => None,
        })
        .collect()
}

// ------------------------------------------------------------------ export

/// How an entity's current semantic value overrides its stored items.
struct Primary<'a> {
    kind: &'a str,
    value: Option<String>,
    /// Owned: the semantic field is the authority, so a value with no item
    /// adds one and a cleared value removes the item. Not owned (a phrase
    /// whose text FLEx rebuilds from its words): only replace an existing item.
    owned: bool,
    default_lang: &'a str,
}

fn render_items(mut items: Vec<Item>, primaries: &[Primary]) -> Vec<Item> {
    for p in primaries {
        let at = items.iter().position(|i| i.kind == p.kind);
        match (p.value.as_deref().filter(|v| !v.is_empty()), at) {
            (Some(v), Some(i)) => items[i].text = v.to_string(),
            (Some(v), None) if p.owned => items.push(Item {
                kind: p.kind.to_string(),
                lang: p.default_lang.to_string(),
                text: v.to_string(),
            }),
            (None, Some(i)) if p.owned => {
                items.remove(i);
            }
            _ => {}
        }
    }
    items
}

/// A phrase's note items as its notes in wugs say: unchanged notes keep the
/// items as they came (order and language), else the old note items go and
/// the notes are written after the other items, in the first note's language.
fn with_notes(mut items: Vec<Item>, notes: &[String]) -> Vec<Item> {
    let stored: Vec<&str> = items.iter().filter(|i| i.kind == "note").map(|i| i.text.as_str()).collect();
    if stored.iter().map(|t| t.trim()).eq(notes.iter().map(|n| n.as_str())) {
        return items;
    }
    let lang = items.iter().find(|i| i.kind == "note").map(|i| i.lang.clone()).unwrap_or_else(|| "en".into());
    items.retain(|i| i.kind != "note");
    items.extend(notes.iter().map(|n| Item { kind: "note".into(), lang: lang.clone(), text: n.clone() }));
    items
}

fn item_node(i: &Item) -> XmlNode {
    XmlNode::new("item")
        .with_attr("type", &i.kind)
        .with_attr("lang", &i.lang)
        .with_text(&i.text)
}

/// Render one text as a FlexText document. Phrases are the text's segments
/// on the FLEx baseline tier, or, for a text that never came from FLEx, its
/// top-level segments. Reads the projection only.
pub fn export_flextext(project: &Project, text: &str) -> Result<String, String> {
    let p = &project.proj;
    if p.entity_kind(text)?.as_deref() != Some("text") {
        return Err(format!("{text} is not a text"));
    }
    let tiers = origin_index(project, "tier")?;
    let baseline = tiers.get(TIER_BASELINE);

    let all = ordered_children(project, "text", text, "segment")?;
    let on_baseline: Vec<String> = all
        .iter()
        .filter(|s| p.field_str(s, "tier").ok().flatten().as_ref() == baseline)
        .cloned()
        .collect();
    let phrases = if baseline.is_some() && !on_baseline.is_empty() {
        on_baseline
    } else {
        sentences(project, &all)?
    };

    let vern = |items: &[Item]| items.iter().find(|i| i.kind == "txt").map(|i| i.lang.clone());
    // The language of what was written here: the one the text's FLEx words are
    // in, else the project's.
    let mut own = None;
    for seg in &phrases {
        for tok in p.members(seg)? {
            own = own.or(vern(&items_from(field_value(project, &tok, F_ITEMS)?)));
        }
        own = own.or(vern(&items_from(field_value(project, seg, F_ITEMS)?)));
        if own.is_some() {
            break;
        }
    }
    let own = own.map_or_else(|| crate::languages::vernacular(project), Ok)?;

    let mut it = with_attrs(
        XmlNode::new("interlinear-text"),
        field_value(project, text, F_ATTRS)?,
        &[("guid", Some(p.field_str(text, F_GUID)?.unwrap_or_else(|| derived_guid(text))))],
    );
    for i in render_items(
        items_from(field_value(project, text, F_ITEMS)?),
        &[Primary { kind: "title", value: p.field_str(text, "title")?, owned: true, default_lang: "en" }],
    ) {
        it.children.push(item_node(&i));
    }

    // Languages FLEx wrote itself: whether it lists them is its own business.
    let mut flexs: Vec<String> = Vec::new();
    let mut note_langs = |items: &[Item]| flexs.extend(items.iter().map(|i| i.lang.clone()));
    note_langs(&items_from(field_value(project, text, F_ITEMS)?));

    let mut paragraphs = XmlNode::new("paragraphs");
    let mut current: Option<(i64, XmlNode)> = None;
    for seg in &phrases {
        let para_no = p.field_num(seg, F_PARAGRAPH)?.unwrap_or(0.0) as i64;
        if current.as_ref().map(|(n, _)| *n) != Some(para_no) {
            if let Some((_, node)) = current.take() {
                paragraphs.children.push(node);
            }
            let para = with_attrs(
                XmlNode::new("paragraph"),
                field_value(project, seg, F_PARAGRAPH_ATTRS)?,
                &[("guid", p.field_str(seg, F_PARAGRAPH_GUID)?)],
            );
            current = Some((para_no, para.with_child(XmlNode::new("phrases"))));
        }

        let mut ph = with_attrs(
            XmlNode::new("phrase"),
            field_value(project, seg, F_ATTRS)?,
            &[
                ("guid", Some(p.field_str(seg, F_GUID)?.unwrap_or_else(|| derived_guid(seg)))),
                ("begin-time-offset", p.field_num(seg, "start")?.map(ms)),
                ("end-time-offset", p.field_num(seg, "end")?.map(ms)),
            ],
        );
        let native = field_value(project, seg, F_ITEMS)?.is_none();
        let translations = crate::languages::translations_of(project, seg)?;
        let tag = |l: &Option<String>| l.as_deref().map_or_else(|| "en".to_string(), crate::languages::bcp47);
        let free = translations.first().map(|(_, t)| t.clone());
        let free_lang = translations.first().map_or_else(|| "en".to_string(), |(l, _)| tag(l));
        let stored = items_from(field_value(project, seg, F_ITEMS)?);
        note_langs(&stored);
        let tokens = p.members(seg)?;
        let content = p.field_str(seg, "content")?;
        let items = render_items(
            stored,
            &[
                Primary { kind: "txt", value: content.clone(), owned: tokens.is_empty(), default_lang: &own },
                Primary { kind: "gls", value: free, owned: true, default_lang: &free_lang },
            ],
        );
        let mut items = items;
        for (l, t) in translations.iter().skip(1) {
            if !items.iter().any(|i| i.kind == "gls" && i.lang == tag(l)) {
                items.push(Item { kind: "gls".into(), lang: tag(l), text: t.clone() });
            }
        }
        let items = with_notes(items, &project.segment_notes(seg)?.into_iter().map(|(_, body)| body).collect::<Vec<_>>());
        let (before, after): (Vec<&Item>, Vec<&Item>) = items.iter().partition(|i| i.kind == "segnum");
        for i in before {
            ph.children.push(item_node(i));
        }

        let mut words = XmlNode::new("words");
        let mut forms = Vec::new();
        let mut punctuated = false;
        for tok in &tokens {
            forms.push(p.field_str(tok, "form")?.unwrap_or_default());
            punctuated |= p.is_punct_token(tok);
        }
        // wugs keeps a sentence's punctuation in its transcription only; FLEx
        // builds the sentence from its words, so it needs the marks among them.
        let marks = if punctuated { None } else { punctuation(content.as_deref().unwrap_or(""), &forms) }.unwrap_or_default();
        let mark = |i: usize, words: &mut XmlNode| {
            for m in marks.get(i).into_iter().flatten() {
                words.children.push(XmlNode::new("word").with_child(item_node(&Item { kind: "punct".into(), lang: own.clone(), text: m.clone() })));
            }
        };
        for (ti, tok) in tokens.iter().enumerate() {
            mark(ti, &mut words);
            let mut w = with_attrs(
                XmlNode::new("word"),
                field_value(project, tok, F_ATTRS)?,
                &[("guid", p.field_str(tok, F_GUID)?)],
            );
            let kind = if p.field_str(tok, F_WORD_KIND)?.as_deref() == Some("punct") { "punct" } else { "txt" };
            let stored = items_from(field_value(project, tok, F_ITEMS)?);
            note_langs(&stored);
            let lang = vern(&stored).unwrap_or_else(|| own.clone());
            let items = render_items(
                stored,
                &[Primary { kind, value: p.field_str(tok, "form")?, owned: true, default_lang: &lang }],
            );
            let (head, tail): (Vec<&Item>, Vec<&Item>) = items.iter().partition(|i| i.kind == "txt" || i.kind == "punct");
            for i in head {
                w.children.push(item_node(i));
            }
            let morphs = p.members(tok)?;
            if !morphs.is_empty() {
                let mut ms_node = XmlNode::new("morphemes");
                let types = morphs.iter().map(|m| p.field_str(m, "type")).collect::<Result<Vec<_>, _>>()?;
                let root = types.iter().position(|t| matches!(t.as_deref(), None | Some("root")));
                for (mi, m) in morphs.iter().enumerate() {
                    let flex_type = flex_morph_type(p.field_str(m, "type")?.as_deref(), p.field_str(m, F_MORPH_TYPE)?.as_deref());
                    let stored = items_from(field_value(project, m, F_ITEMS)?);
                    note_langs(&stored);
                    let mut surface = p.field_str(m, "surface")?;
                    let (flex_type, linked) = if stored.is_empty() {
                        let flex_type = flex_type.map(|t| match (t.as_str(), root) {
                            ("clitic", Some(r)) if mi < r => "proclitic".to_string(),
                            ("clitic", _) => "enclitic".to_string(),
                            _ => t,
                        });
                        surface = surface.map(|s| marked(&s, flex_type.as_deref()));
                        (flex_type, entry_items(project, m, &lang)?)
                    } else {
                        (flex_type, Vec::new())
                    };
                    let mut mn = with_attrs(
                        XmlNode::new("morph"),
                        field_value(project, m, F_ATTRS)?,
                        &[("type", flex_type), ("guid", p.field_str(m, F_GUID)?)],
                    );
                    for i in render_items(
                        stored,
                        &[
                            Primary { kind: "txt", value: surface, owned: true, default_lang: &lang },
                            Primary { kind: "gls", value: p.field_str(m, "gloss")?, owned: true, default_lang: "en" },
                        ],
                    ) {
                        mn.children.push(item_node(&i));
                        if i.kind == "txt" {
                            mn.children.extend(linked.iter().map(item_node));
                        }
                    }
                    ms_node.children.push(mn);
                }
                w.children.push(ms_node);
            }
            for i in tail {
                w.children.push(item_node(i));
            }
            words.children.push(w);
        }
        mark(tokens.len(), &mut words);
        // FLEx reads `<words>` of every phrase when it asks about a new language.
        if native || !words.children.is_empty() {
            ph.children.push(words);
        }
        for i in after {
            ph.children.push(item_node(i));
        }
        let (_, para) = current.as_mut().expect("paragraph opened above");
        para.children[0].children.push(ph);
    }
    if let Some((_, node)) = current.take() {
        paragraphs.children.push(node);
    }
    it.children.push(paragraphs);

    // Every language the file uses, or FLEx cannot look it up.
    let mut langs: Vec<XmlNode> = Vec::new();
    if let Some(Value::Arr(stored)) = field_value(project, text, F_LANGUAGES)? {
        for l in stored {
            let mut n = XmlNode::new("language");
            if let Value::Obj(m) = l {
                for (k, v) in m {
                    if let Some(s) = v.as_str() {
                        n = n.with_attr(&k, s);
                    }
                }
            }
            langs.push(n);
        }
    }
    let mut used = Vec::new();
    languages_in(&it, &mut used);
    for (lang, vernacular) in used {
        let listed = langs.iter().any(|n| n.attr("lang") == Some(&lang));
        if !listed && !flexs.contains(&lang) {
            let n = XmlNode::new("language").with_attr("lang", &lang);
            langs.push(if vernacular { n.with_attr("vernacular", "true") } else { n });
        }
    }
    if !langs.is_empty() {
        let mut ln = XmlNode::new("languages");
        ln.children = langs;
        it.children.push(ln);
    }
    if let Some(Value::Arr(extra)) = field_value(project, text, F_EXTRA)? {
        it.children.extend(extra.iter().filter_map(value_node));
    }

    Ok(XmlNode::new("document").with_attr("version", "2").with_child(it).to_xml())
}

/// A text's sentences when it never came from FLEx: its top-level segments,
/// without translations, alignments and tracks converted from another, in time
/// order when all are timed.
fn sentences(project: &Project, all: &[String]) -> Result<Vec<String>, String> {
    let p = &project.proj;
    let (mut top, mut kept) = (Vec::new(), Vec::new());
    for s in all {
        if p.field_str(s, "parent")?.is_some() {
            continue;
        }
        top.push(s.clone());
        let role = crate::languages::tier_role(project, &p.field_str(s, "tier")?.unwrap_or_default())?;
        if matches!(role.as_deref(), None | Some("transcription")) && p.field_str(s, "x.converted-from")?.is_none() {
            kept.push((p.field_num(s, "start")?, s.clone()));
        }
    }
    if kept.is_empty() {
        return Ok(top);
    }
    if kept.iter().all(|(t, _)| t.is_some()) {
        kept.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    }
    Ok(kept.into_iter().map(|(_, s)| s).collect())
}

/// The punctuation before each word and after the last, or nothing when the
/// words are not the transcription's, in order.
fn punctuation(content: &str, forms: &[String]) -> Option<Vec<Vec<String>>> {
    let (mut out, mut rest) = (Vec::new(), content);
    let marks = |s: &str| s.split_whitespace().map(str::to_string).collect::<Vec<_>>();
    if forms.is_empty() {
        return None;
    }
    for f in forms {
        let at = if f.is_empty() { None } else { rest.find(f.as_str()) }?;
        if rest[..at].chars().any(char::is_alphanumeric) {
            return None;
        }
        out.push(marks(&rest[..at]));
        rest = &rest[at + f.len()..];
    }
    if rest.chars().any(char::is_alphanumeric) {
        return None;
    }
    out.push(marks(rest));
    Some(out)
}

/// A morph's surface with the marker FLEx writes for its type.
fn marked(surface: &str, flex_type: Option<&str>) -> String {
    let (before, after) = match flex_type {
        Some("prefix") => ("", "-"),
        Some("suffix") => ("-", ""),
        Some("infix") => ("-", "-"),
        Some("proclitic") => ("", "="),
        Some("enclitic") => ("=", ""),
        _ => ("", ""),
    };
    if surface.is_empty() || strip_markers(surface) != surface {
        return surface.to_string();
    }
    format!("{before}{surface}{after}")
}

/// The entry a morph is linked to, as FLEx finds it: its headword and its
/// homograph number.
fn entry_items(project: &Project, morph: &str, lang: &str) -> Result<Vec<Item>, String> {
    let p = &project.proj;
    let Some(sense) = p.field_str(morph, "sense")? else { return Ok(Vec::new()) };
    let Some(lex) = p.field_str(&sense, "lexeme")? else { return Ok(Vec::new()) };
    if p.is_tombstoned(&sense)? || p.is_tombstoned(&lex)? {
        return Ok(Vec::new());
    }
    let item = |kind: &str, text: String| Item { kind: kind.into(), lang: lang.into(), text };
    let mut out: Vec<Item> = p.field_str(&lex, "lemma")?.filter(|l| !l.is_empty()).map(|l| item("cf", l)).into_iter().collect();
    if let Some(n) = p.field_num(&lex, "homograph")?.filter(|n| *n > 0.0) {
        out.push(item("hn", ms(n)));
    }
    Ok(out)
}

/// Each language of a file's items as first met, and whether a word or a
/// sentence is written in it.
fn languages_in(n: &XmlNode, out: &mut Vec<(String, bool)>) {
    if n.name == "item" {
        if let Some(lang) = n.attr("lang").filter(|l| !l.is_empty()) {
            let vernacular = matches!(n.attr("type"), Some("txt" | "punct" | "cf" | "hn"));
            match out.iter_mut().find(|(l, _)| l == lang) {
                Some(known) => known.1 |= vernacular,
                None => out.push((lang.to_string(), vernacular)),
            }
        }
    }
    for c in &n.children {
        languages_in(c, out);
    }
}

fn ms(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{}", n as i64)
    } else {
        n.to_string()
    }
}
