//! LIFT 0.13 lexicons (FLEx's lexicon interchange format).
//!
//! Carried: entries (lexical-unit, citation, homograph `order`,
//! pronunciations with their media file names, notes, traits), senses
//! (gloss, definition, grammatical-info, notes, traits, semantic domains,
//! examples with their translations), variants, and
//! relations between entries and senses, in every writing system, plus
//! every attribute of entries, pronunciations, senses, examples, variants
//! and relations. Any other element of an entry, sense or example
//! (etymologies, custom fields, subsenses, an example's notes) is kept as
//! written and put back on export, counted in `ImportReport::kept`.
//! Everything else is counted in `ImportReport::not_carried`.

use wugs_core::{Project, SCOPE_LEXICON};
use wugs_model::{pos_seq, Value};
use wugs_xml::{self as xml, XmlNode};

use crate::common::*;

const F_ID: &str = "x.lift.id";
const F_GUID: &str = "x.lift.guid";
const F_LEXICAL_UNIT: &str = "x.lift.lexical_unit";
const F_CITATION: &str = "x.lift.citation";
const F_GLOSS: &str = "x.lift.gloss";
const F_DEFINITION: &str = "x.lift.definition";
const F_GRAMMATICAL_INFO: &str = "x.lift.grammatical_info";
const F_FORMS: &str = "x.lift.forms";
/// An example's `<translation>`s: `[{type?, forms}]`, the first one's first
/// form being the example's `translation`.
const F_TRANSLATIONS: &str = "x.lift.translations";
/// All attributes of the source element (dates, order, ref…), re-emitted on
/// export under the ones wugs derives.
const F_ATTRS: &str = "x.lift.attrs";
/// A pronunciation's `<media>` elements, each its attributes (`href`…), kept
/// for export: wugs hears a pronunciation in a project recording instead.
const F_MEDIA: &str = "x.lift.media";
/// A sense's `<illustration>`s whose picture is not in the project, each
/// `{attrs, label}`, written back as they came.
const F_ILLUSTRATIONS: &str = "x.lift.illustrations";
/// The `<label>` of the illustration that became the sense's picture.
const F_PICTURE_LABEL: &str = "x.lift.picture-label";
/// An entry's or sense's `<note>`s, each `{attrs, forms}`; the first one's
/// first form is its `notes`, the rest written back as they came.
const F_NOTES: &str = "x.lift.notes";
/// An entry's or sense's `<trait>`s as they came (each its attributes),
/// written back on export; a sense's semantic-domain traits that matched a
/// domain of the project are links instead, and go out from those.
const F_TRAITS: &str = "x.lift.traits";
/// FLEx's trait naming a sense's semantic domain (`value="1.1 Sky"`).
const DOMAIN_TRAIT: &str = "semantic-domain-ddp4";
/// An entry's, sense's or example's other elements, each as XML text,
/// written back after the ones wugs edits.
const F_KEPT: &str = "x.lift.kept";

#[derive(Debug, Default)]
pub struct ImportReport {
    pub entries_created: usize,
    /// Entries already here (matched by guid, else by headword and gloss).
    pub entries_skipped: usize,
    /// Of those, the ones that got something they lacked: a sense, a gloss, a
    /// category, examples and the like.
    pub entries_filled: usize,
    /// Of those, the headwords of the ones that say something else in the file.
    /// They stay as they are here.
    pub entries_differ: Vec<String>,
    pub senses_created: usize,
    pub variants_created: usize,
    pub examples_created: usize,
    pub pronunciations_created: usize,
    pub relations_created: usize,
    /// `<note>`s on entries and senses.
    pub notes: usize,
    /// Entries whose `<etymology type="borrowed" source>` gave their `borrowed-from`.
    pub loans: usize,
    /// Senses put in a semantic domain from a `semantic-domain-ddp4` trait.
    pub domains_linked: usize,
    /// Semantic-domain traits naming no domain of the project (kept as written).
    pub domains_unmatched: usize,
    /// Each `<illustration>`: the sense it belongs to and its `href`, for the
    /// caller to look for beside the file (`attach_illustration`).
    pub illustrations: Vec<(String, String)>,
    /// `<span>` runs flattened into plain text (their text is kept in order;
    /// the markup is not).
    pub spans_flattened: usize,
    pub not_carried: NotCarried,
    /// Elements wugs does not edit, kept as written and put back on export, by name.
    pub kept: NotCarried,
    pub commits: usize,
    pub findings: usize,
}

struct Entry {
    origin: String,
    id: Option<String>,
    guid: Option<String>,
    order: Option<f64>,
    attrs: Value,
    lexical_unit: MultiText,
    citation: MultiText,
    senses: Vec<Sense>,
    variants: Vec<(MultiText, Value)>,
    /// Each `<pronunciation>`: its attributes, forms and `<media>` attributes.
    pronunciations: Vec<(Value, MultiText, Vec<Value>)>,
    /// Each `<relation>`'s attributes (`type`, `ref`…).
    relations: Vec<Value>,
    /// Each `<note>`: `{attrs, forms}`.
    notes: Vec<Value>,
    /// Each `<trait>`'s attributes.
    traits: Vec<Value>,
    /// Other elements, as XML text.
    kept: Vec<String>,
    /// The source language of its first `<etymology type="borrowed">`.
    borrowed: Option<String>,
}

struct Sense {
    origin: String,
    id: Option<String>,
    guid: Option<String>,
    gloss: MultiText,
    definition: MultiText,
    grammatical_info: Option<String>,
    examples: Vec<Example>,
    attrs: Value,
    relations: Vec<Value>,
    /// Each `<illustration>`: `{attrs, label}`.
    illustrations: Vec<Value>,
    notes: Vec<Value>,
    traits: Vec<Value>,
    kept: Vec<String>,
}

struct Example {
    attrs: Value,
    forms: MultiText,
    translations: Vec<(Option<String>, MultiText)>,
    kept: Vec<String>,
}

fn kept_value(kept: &[String]) -> Value {
    Value::Arr(kept.iter().map(|x| Value::str(x)).collect())
}

/// An element wugs does not edit, as XML text to write back. Mixed content
/// (`a<span>b</span>c`) is read as its text, as everywhere else in LIFT.
fn keep(node: &XmlNode, owner: &str, report: &mut ImportReport) -> String {
    fn plain(n: &XmlNode, report: &mut ImportReport) -> XmlNode {
        let mixed = !n.head.trim().is_empty() || n.children.iter().any(|c| !c.tail.trim().is_empty());
        if mixed {
            report.spans_flattened += count_spans(n);
            let mut flat = XmlNode::new(&n.name);
            flat.attrs = n.attrs.clone();
            flat.text = n.deep_text();
            return flat;
        }
        let mut out = XmlNode::new(&n.name);
        out.attrs = n.attrs.clone();
        out.text = if n.children.is_empty() { n.text.clone() } else { String::new() };
        out.children = n.children.iter().map(|c| plain(c, report)).collect();
        out
    }
    report.kept.add(&format!("{owner}/{}", node.name));
    let xml = plain(node, report).to_xml();
    xml.split_once('\n').map(|(_, body)| body.trim_end().to_string()).unwrap_or(xml)
}

/// The kept elements of an entity, parsed back.
fn kept_nodes(project: &Project, id: &str) -> Result<Vec<XmlNode>, String> {
    let Some(Value::Arr(items)) = field_value(project, id, F_KEPT)? else { return Ok(Vec::new()) };
    items.iter().filter_map(|v| v.as_str()).map(|x| xml::parse(x).map_err(|e| format!("a kept LIFT element no longer reads: {e}"))).collect()
}

fn translations_value(ts: &[(Option<String>, MultiText)]) -> Value {
    Value::Arr(
        ts.iter()
            .map(|(kind, forms)| {
                let mut o = vec![("forms", multi_value(forms))];
                if let Some(k) = kind {
                    o.push(("type", Value::str(k)));
                }
                Value::obj(o)
            })
            .collect(),
    )
}

fn translations_from(v: Option<Value>) -> Vec<(Option<String>, MultiText)> {
    match v {
        Some(Value::Arr(items)) => items
            .iter()
            .map(|t| (t.get_str("type").map(str::to_string), t.get("forms").and_then(multi_from).unwrap_or_default()))
            .collect(),
        _ => Vec::new(),
    }
}

/// An imported `<illustration>` whose file was found and stored as `blob`:
/// it becomes the sense's picture under `name`, its label is kept for
/// export, and it leaves the illustrations still waiting for a file.
pub fn attach_illustration(project: &mut Project, sense: &str, href: &str, blob: &str, name: &str) -> Result<(), String> {
    let items = match field_value(project, sense, F_ILLUSTRATIONS)? {
        Some(Value::Arr(items)) => items,
        _ => Vec::new(),
    };
    let is_it = |v: &Value| v.get("attrs").and_then(|a| a.get_str("href")) == Some(href);
    let label = items.iter().find(|v| is_it(v)).and_then(|v| v.get("label").cloned());
    let rest: Vec<Value> = items.iter().filter(|v| !is_it(v)).cloned().collect();
    project.set_sense_picture(sense, Some((blob, name)))?;
    let mut t = project.intent("import-lift-picture");
    t.set("sense", sense, SCOPE_LEXICON, F_ILLUSTRATIONS, if rest.is_empty() { Value::Null } else { Value::Arr(rest) })?;
    if let Some(l) = label {
        t.set("sense", sense, SCOPE_LEXICON, F_PICTURE_LABEL, l)?;
    }
    t.commit()?;
    Ok(())
}

/// Import a whole LIFT lexicon. One txn per entry, all in the lexicon scope.
/// An entry already in the project (matched by guid or id, else by headword and
/// gloss) keeps everything it has and takes only what it lacks, so a lexicon
/// worked on in FLEx comes back with its new senses, and re-importing the same
/// file or our own export writes nothing.
pub fn import_lift(project: &mut Project, lift: &str) -> Result<ImportReport, ImportError> {
    let mut report = ImportReport::default();
    let entries = parse_lift(lift, &mut report)?;
    let mut index = origin_index(project, "lexeme")?;
    let mut by_word: std::collections::HashMap<(String, String), Vec<String>> = std::collections::HashMap::new();
    for lex in live_of_kind(project, "lexeme")? {
        if field_value(project, &lex, F_ORIGIN)?.is_none() {
            index.entry(derived_guid(&lex)).or_insert(lex.clone());
            let lemma = project.proj.field_str(&lex, "lemma")?.unwrap_or_default();
            for sen in ordered_children(project, "lexeme", &lex, "sense")? {
                if let Some(g) = project.proj.field_text(&sen, "gloss")? {
                    by_word.entry((lemma.clone(), g.trim().to_string())).or_default().push(lex.clone());
                }
            }
        }
    }
    let domains = domain_codes(project)?;
    // Relations wait until every entry is in, since they point at each other.
    let mut pending: Vec<(String, Value)> = Vec::new();

    for e in entries {
        let lemma = e.lexical_unit.first().map(|(_, t)| t.clone()).unwrap_or_default();
        let mut here = resolve_origin(project, &index, "lexeme", &e.origin)?;
        if here.is_none() {
            // An entry sent out before exports carried a guid comes back under a new one.
            let word = project.proj.nfc(&lemma);
            let mut like: Vec<&String> = e.senses.iter().filter_map(|s| s.gloss.first()).filter_map(|(_, g)| by_word.get(&(word.clone(), project.proj.nfc(g.trim())))).flatten().collect();
            like.sort();
            like.dedup();
            if let [only] = like[..] {
                here = Some(only.clone());
            }
        }
        if let Some(lex) = here {
            report.entries_skipped += 1;
            fill_entry(project, &lex, &e, &domains, &mut pending, &mut report)?;
            continue;
        }
        let mut t = project.intent("import-lift");
        let mut fields = vec![
            ("lemma", Value::str(&lemma)),
            (F_ORIGIN, Value::str(&e.origin)),
            (F_LEXICAL_UNIT, multi_value(&e.lexical_unit)),
            (F_ATTRS, e.attrs.clone()),
        ];
        if let Some((_, c)) = e.citation.first() {
            fields.push(("citation", Value::str(c)));
            fields.push((F_CITATION, multi_value(&e.citation)));
        }
        if let Some(o) = e.order {
            fields.push(("homograph", Value::Num(o)));
        }
        push_opt(&mut fields, "pos-of-speech", &category(&e));
        push_opt(&mut fields, F_ID, &e.id);
        push_opt(&mut fields, F_GUID, &e.guid);
        push_notes(&mut fields, &e.notes, &mut report);
        if let Some(b) = &e.borrowed {
            fields.push(("borrowed-from", Value::str(b)));
            report.loans += 1;
        }
        if !e.traits.is_empty() {
            fields.push((F_TRAITS, Value::Arr(e.traits.clone())));
        }
        if !e.kept.is_empty() {
            fields.push((F_KEPT, kept_value(&e.kept)));
        }
        let lex = t.create("lexeme", "lex", SCOPE_LEXICON, fields);
        pending.extend(e.relations.iter().map(|r| (lex.clone(), r.clone())));

        for (i, x) in e.senses.iter().enumerate() {
            create_sense(&mut t, &lex, i, x, &domains, &mut pending, &mut report);
        }
        create_pronunciations(&mut t, &lex, &e, &mut report);
        create_variants(&mut t, &lex, &e, &mut report);
        let res = t.commit()?;
        report.entries_created += 1;
        report.commits += 1;
        report.findings += res.findings.len();
    }
    if !pending.is_empty() {
        let ids = lift_ids(project)?;
        // A symmetric relation FLEx lists on both its ends becomes one relation.
        let mut made: Vec<(String, String, String, Value)> = Vec::new();
        for (from, attrs) in pending {
            let Some(to) = attrs.get_str("ref").and_then(|r| ids.get(r)).cloned() else {
                report.not_carried.add("relation (points at no entry in the file or project)");
                continue;
            };
            let lift_type = attrs.get_str("type").unwrap_or("").to_string();
            let relation = relation_of(&lift_type);
            if relation.is_empty() || to == from {
                report.not_carried.add("relation (no type, or to itself)");
                continue;
            }
            let symmetric = wugs_core::relations::symmetric(&relation);
            let twin = made.iter().any(|(a, b, r, _)| *r == relation && ((*a == from && *b == to) || (symmetric && *a == to && *b == from)))
                || project.relations_between(&from, &to, &relation, symmetric)?;
            if !twin {
                made.push((from, to, relation, attrs));
            }
        }
        if !made.is_empty() {
            let mut t = project.intent("import-lift");
            for (from, to, relation, attrs) in &made {
                t.create(
                    "lexical-relation",
                    "rel",
                    SCOPE_LEXICON,
                    vec![("from", Value::str(from)), ("to", Value::str(to)), ("relation", Value::str(relation)), (F_ATTRS, attrs.clone())],
                );
                report.relations_created += 1;
            }
            let res = t.commit()?;
            report.commits += 1;
            report.findings += res.findings.len();
        }
    }
    Ok(report)
}

/// The category an entry's first sense with one gives it; wugs keeps one an entry.
fn category(e: &Entry) -> Option<String> {
    e.senses.iter().find_map(|s| s.grammatical_info.clone().filter(|g| !g.trim().is_empty()))
}

type Domains = std::collections::HashMap<String, String>;

fn create_sense(t: &mut wugs_core::Txn<'_>, lex: &str, i: usize, s: &Sense, domains: &Domains, pending: &mut Vec<(String, Value)>, report: &mut ImportReport) {
    let mut fields = vec![
        ("lexeme", Value::str(lex)),
        ("pos", Value::str(&pos_seq(i))),
        (F_ORIGIN, Value::str(&s.origin)),
        (F_GLOSS, multi_value(&s.gloss)),
        (F_ATTRS, s.attrs.clone()),
    ];
    if let Some((_, g)) = s.gloss.first() {
        fields.push(("gloss", Value::str(g)));
    }
    let others: Vec<String> = s.gloss.iter().skip(1).filter(|(l, _)| !l.is_empty()).map(|(l, _)| format!("gloss:{l}")).collect();
    for (field, (_, g)) in others.iter().zip(s.gloss.iter().skip(1).filter(|(l, _)| !l.is_empty())) {
        fields.push((field.as_str(), Value::str(g)));
    }
    if let Some((_, d)) = s.definition.first() {
        fields.push(("definition", Value::str(d)));
        fields.push((F_DEFINITION, multi_value(&s.definition)));
    }
    push_opt(&mut fields, F_GRAMMATICAL_INFO, &s.grammatical_info);
    push_opt(&mut fields, F_ID, &s.id);
    push_opt(&mut fields, F_GUID, &s.guid);
    if !s.illustrations.is_empty() {
        fields.push((F_ILLUSTRATIONS, Value::Arr(s.illustrations.clone())));
    }
    push_notes(&mut fields, &s.notes, report);
    // A semantic-domain trait naming a domain the project has becomes a link.
    let mut linked: Vec<String> = Vec::new();
    let mut kept = Vec::new();
    for tr in &s.traits {
        let domain = (tr.get_str("name") == Some(DOMAIN_TRAIT)).then(|| tr.get_str("value").and_then(domain_code)).flatten();
        match domain {
            Some(code) => match domains.get(code) {
                Some(dom) => {
                    if !linked.contains(dom) {
                        linked.push(dom.clone());
                    }
                }
                None => {
                    report.domains_unmatched += 1;
                    kept.push(tr.clone());
                }
            },
            None => kept.push(tr.clone()),
        }
    }
    if !kept.is_empty() {
        fields.push((F_TRAITS, Value::Arr(kept)));
    }
    if !s.kept.is_empty() {
        fields.push((F_KEPT, kept_value(&s.kept)));
    }
    let sen = t.create("sense", "sen", SCOPE_LEXICON, fields);
    for dom in &linked {
        t.create("sense-domain", "sdm", SCOPE_LEXICON, vec![("sense", Value::str(&sen)), ("domain", Value::str(dom))]);
        report.domains_linked += 1;
    }
    for ill in &s.illustrations {
        if let Some(href) = ill.get("attrs").and_then(|a| a.get_str("href")) {
            report.illustrations.push((sen.clone(), href.to_string()));
        }
    }
    report.senses_created += 1;
    pending.extend(s.relations.iter().map(|r| (sen.clone(), r.clone())));
    create_examples(t, &sen, &s.examples, report);
}

fn create_examples(t: &mut wugs_core::Txn<'_>, sen: &str, examples: &[Example], report: &mut ImportReport) {
    for (j, x) in examples.iter().enumerate() {
        let mut fields = vec![
            ("sense", Value::str(sen)),
            ("pos", Value::str(&pos_seq(j))),
            ("sentence", Value::str(x.forms.first().map(|(_, t)| t.as_str()).unwrap_or(""))),
            (F_FORMS, multi_value(&x.forms)),
            (F_TRANSLATIONS, translations_value(&x.translations)),
            (F_ATTRS, x.attrs.clone()),
        ];
        if let Some((_, tr)) = x.translations.first().and_then(|(_, f)| f.first()) {
            fields.push(("translation", Value::str(tr)));
        }
        if let Some(src) = x.attrs.get_str("source") {
            fields.push(("reference", Value::str(src)));
        }
        if !x.kept.is_empty() {
            fields.push((F_KEPT, kept_value(&x.kept)));
        }
        t.create("example", "exm", SCOPE_LEXICON, fields);
        report.examples_created += 1;
    }
}

fn create_pronunciations(t: &mut wugs_core::Txn<'_>, lex: &str, e: &Entry, report: &mut ImportReport) {
    for (i, (attrs, forms, media)) in e.pronunciations.iter().enumerate() {
        let mut fields = vec![
            ("lexeme", Value::str(lex)),
            ("pos", Value::str(&pos_seq(i))),
            (F_FORMS, multi_value(forms)),
            (F_ATTRS, attrs.clone()),
        ];
        if let Some((_, f)) = forms.first().filter(|(_, f)| !f.is_empty()) {
            fields.push(("form", Value::str(f)));
        }
        if !media.is_empty() {
            fields.push((F_MEDIA, Value::Arr(media.clone())));
        }
        t.create("pronunciation", "prn", SCOPE_LEXICON, fields);
        report.pronunciations_created += 1;
    }
}

fn create_variants(t: &mut wugs_core::Txn<'_>, lex: &str, e: &Entry, report: &mut ImportReport) {
    for (i, (v, attrs)) in e.variants.iter().enumerate() {
        t.create(
            "form",
            "frm",
            SCOPE_LEXICON,
            vec![
                ("lexeme", Value::str(lex)),
                ("kind", Value::str("variant")),
                ("form", Value::str(v.first().map(|(_, t)| t.as_str()).unwrap_or(""))),
                ("pos", Value::str(&pos_seq(i))),
                (F_FORMS, multi_value(v)),
                (F_ATTRS, attrs.clone()),
            ],
        );
        report.variants_created += 1;
    }
}

/// Give an entry already here what the file has and it lacks: senses, glosses,
/// a definition, a citation form, a category, a loan source, and examples,
/// domains, pronunciations and variants when it has none at all. What it has is
/// never changed, what was deleted here stays deleted, and an entry that says
/// something else in the file is reported.
fn fill_entry(project: &mut Project, lex: &str, e: &Entry, domains: &Domains, pending: &mut Vec<(String, Value)>, report: &mut ImportReport) -> Result<(), String> {
    let p = &project.proj;
    let text = |m: &MultiText| m.first().map(|(_, t)| p.nfc(t.trim())).filter(|t| !t.is_empty());
    let mut differs = false;
    let mut sets: Vec<(&str, String, String, Value)> = Vec::new();
    // Fill `field` when it says nothing; compare when it says something.
    let mut take = |kind: &'static str, id: &str, field: &str, theirs: Option<String>| -> Result<(), String> {
        let Some(theirs) = theirs else { return Ok(()) };
        match p.field_text(id, field)?.filter(|ours| !ours.trim().is_empty()) {
            None => sets.push((kind, id.to_string(), field.to_string(), Value::str(&theirs))),
            Some(ours) => differs |= ours.trim() != theirs,
        }
        Ok(())
    };
    take("lexeme", lex, "lemma", text(&e.lexical_unit))?;
    take("lexeme", lex, "citation", text(&e.citation))?;
    take("lexeme", lex, "pos-of-speech", category(e).map(|c| p.nfc(c.trim())))?;
    take("lexeme", lex, "borrowed-from", e.borrowed.as_deref().map(|b| p.nfc(b.trim())).filter(|b| !b.is_empty()))?;

    let mine = p.children_by_ref_with_deleted("lexeme", lex, "sense")?;
    let live = ordered_children(project, "lexeme", lex, "sense")?.len();
    let mut taken: Vec<String> = Vec::new();
    let mut new: Vec<&Sense> = Vec::new();
    let mut new_examples: Vec<(String, &Sense)> = Vec::new();
    let mut new_domains: Vec<(String, String)> = Vec::new();
    for s in &e.senses {
        let mut which = None;
        for sen in mine.iter().filter(|m| !taken.contains(m)) {
            if *sen == s.origin || derived_guid(sen) == s.origin || p.field_str(sen, F_ORIGIN)?.as_deref() == Some(&s.origin) || s.id.as_ref().is_some_and(|id| id.contains(&derived_guid(sen))) {
                which = Some(sen.clone());
                break;
            }
        }
        if which.is_none() {
            for sen in mine.iter().filter(|m| !taken.contains(m)) {
                if !p.is_tombstoned(sen)? && p.field_text(sen, "gloss")?.is_some_and(|g| Some(g.trim().to_string()) == text(&s.gloss)) {
                    which = Some(sen.clone());
                    break;
                }
            }
        }
        let Some(sen) = which else {
            new.push(s);
            continue;
        };
        taken.push(sen.clone());
        if p.is_tombstoned(&sen)? {
            continue;
        }
        take("sense", &sen, "gloss", text(&s.gloss))?;
        take("sense", &sen, "definition", text(&s.definition))?;
        let stored = field_multi(project, &sen, F_GLOSS)?.unwrap_or_default();
        for (l, g) in s.gloss.iter().skip(1).filter(|(l, g)| !l.is_empty() && !g.trim().is_empty()) {
            // An import before glosses had their own fields kept this one for export only.
            if !stored.iter().skip(1).any(|(k, t)| k == l && t == g) {
                take("sense", &sen, &format!("gloss:{l}"), Some(p.nfc(g.trim())))?;
            }
        }
        if !s.examples.is_empty() && p.children_by_ref_with_deleted("sense", &sen, "example")?.is_empty() {
            new_examples.push((sen.clone(), s));
        }
        if p.children_by_ref_with_deleted("sense", &sen, "sense-domain")?.is_empty() {
            let mut codes: Vec<&String> = s.traits.iter().filter(|t| t.get_str("name") == Some(DOMAIN_TRAIT)).filter_map(|t| t.get_str("value").and_then(domain_code)).filter_map(|c| domains.get(c)).collect();
            codes.sort();
            codes.dedup();
            new_domains.extend(codes.into_iter().map(|d| (sen.clone(), d.clone())));
        }
    }
    let none_of = |kind: &str| p.children_by_ref_with_deleted("lexeme", lex, kind).map(|c| c.is_empty());
    let pronunciations = !e.pronunciations.is_empty() && none_of("pronunciation")?;
    let variants = !e.variants.is_empty() && none_of("form")?;
    if differs {
        report.entries_differ.push(p.field_str(lex, "lemma")?.unwrap_or_default());
    }
    if sets.is_empty() && new.is_empty() && new_examples.is_empty() && new_domains.is_empty() && !pronunciations && !variants {
        return Ok(());
    }
    let mut t = project.intent("import-lift");
    for (kind, id, field, v) in sets {
        t.set(kind, &id, SCOPE_LEXICON, &field, v)?;
    }
    for (i, s) in new.into_iter().enumerate() {
        create_sense(&mut t, lex, live + i, s, domains, pending, report);
    }
    for (sen, s) in new_examples {
        create_examples(&mut t, &sen, &s.examples, report);
    }
    for (sen, dom) in new_domains {
        t.create("sense-domain", "sdm", SCOPE_LEXICON, vec![("sense", Value::str(&sen)), ("domain", Value::str(&dom))]);
        report.domains_linked += 1;
    }
    if pronunciations {
        create_pronunciations(&mut t, lex, e, report);
    }
    if variants {
        create_variants(&mut t, lex, e, report);
    }
    let res = t.commit()?;
    report.entries_filled += 1;
    report.commits += 1;
    report.findings += res.findings.len();
    Ok(())
}

/// `notes` from the first `<note>`'s first form, every note kept for export.
fn push_notes<'a>(fields: &mut Vec<(&'a str, Value)>, notes: &[Value], report: &mut ImportReport) {
    let Some(first) = notes.first() else { return };
    if let Some((_, text)) = first.get("forms").and_then(multi_from).and_then(|m| m.into_iter().next()) {
        fields.push(("notes", Value::str(&text)));
    }
    fields.push((F_NOTES, Value::Arr(notes.to_vec())));
    report.notes += notes.len();
}

/// Every live semantic domain by its outline code (`1.1.1`).
fn domain_codes(project: &Project) -> Result<std::collections::HashMap<String, String>, String> {
    let mut out = std::collections::HashMap::new();
    for id in project.proj.entities_of_kind("domain")? {
        if project.proj.is_tombstoned(&id)? {
            continue;
        }
        if let Some(code) = project.proj.field_str(&id, "code")? {
            out.entry(code).or_insert(id);
        }
    }
    Ok(out)
}

/// The outline code a semantic-domain trait's value starts with
/// (`1.1 Sky` → `1.1`), when it starts with one.
fn domain_code(value: &str) -> Option<&str> {
    let code = value.split_whitespace().next()?;
    (code.split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))).then_some(code)
}

/// `<trait name value>`: its attributes; what it holds is not carried.
fn parse_trait(node: &XmlNode, report: &mut ImportReport) -> Value {
    for c in &node.children {
        report.not_carried.add(&format!("trait/{}", c.name));
    }
    attrs_value(node)
}

/// The stored traits, as they came.
fn trait_nodes(project: &Project, id: &str) -> Result<Vec<XmlNode>, String> {
    Ok(match field_value(project, id, F_TRAITS)? {
        Some(Value::Arr(items)) => items.into_iter().map(|a| with_attrs(XmlNode::new("trait"), Some(a), &[])).collect(),
        _ => Vec::new(),
    })
}

/// `<note type><form lang><text>…</text></form></note>`: `{attrs, forms}`.
fn parse_note(node: &XmlNode, report: &mut ImportReport) -> Value {
    for c in node.children.iter().filter(|c| c.name != "form") {
        report.not_carried.add(&format!("note/{}", c.name));
    }
    Value::Obj(vec![("attrs".to_string(), attrs_value(node)), ("forms".to_string(), multi_value(&read_multi(node, report)))].into_iter().collect())
}

/// The `<note>`s to write: the stored ones, the first carrying `notes` as
/// it reads now (a note typed in wugs goes out in `lang`, untyped).
fn note_nodes(project: &Project, id: &str, lang: &str) -> Result<Vec<XmlNode>, String> {
    let mut notes: Vec<(Option<Value>, MultiText)> = match field_value(project, id, F_NOTES)? {
        Some(Value::Arr(items)) => items.iter().map(|n| (n.get("attrs").cloned(), n.get("forms").and_then(multi_from).unwrap_or_default())).collect(),
        _ => Vec::new(),
    };
    let now = project.proj.field_str(id, "notes")?.filter(|n| !n.trim().is_empty());
    match notes.first_mut() {
        Some((_, forms)) => *forms = with_primary(Some(std::mem::take(forms)), now, lang),
        None => {
            if let Some(n) = now {
                notes.push((None, vec![(lang.to_string(), n)]));
            }
        }
    }
    Ok(notes
        .into_iter()
        .filter(|(_, forms)| !forms.is_empty())
        .map(|(attrs, forms)| with_attrs(multi_node("note", &forms), attrs, &[]))
        .collect())
}

fn push_opt<'a>(fields: &mut Vec<(&'a str, Value)>, key: &'a str, v: &Option<String>) {
    if let Some(v) = v {
        fields.push((key, Value::str(v)));
    }
}

fn parse_lift(input: &str, report: &mut ImportReport) -> Result<Vec<Entry>, ImportError> {
    let root = xml::parse(input)?;
    if root.name != "lift" {
        return Err(format_err(format!("root element is <{}>, expected <lift>", root.name)));
    }
    let mut entries = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for child in &root.children {
        match child.name.as_str() {
            "entry" => {
                // FLEx marks deleted entries with dateDeleted; they are not data.
                if child.attr("dateDeleted").is_some() {
                    report.not_carried.add("entry[dateDeleted]");
                    continue;
                }
                let e = parse_entry(child, report)?;
                if !seen.insert(e.origin.clone()) {
                    return Err(format_err(format!("duplicate entry {}", e.origin)));
                }
                entries.push(e);
            }
            "header" => report.not_carried.add("header"),
            other => report.not_carried.add(other),
        }
    }
    Ok(entries)
}

fn parse_entry(node: &XmlNode, report: &mut ImportReport) -> Result<Entry, ImportError> {
    let id = node.attr("id").map(str::to_string);
    let guid = node.attr("guid").map(str::to_string);
    let origin = guid
        .clone()
        .or_else(|| id.clone())
        .ok_or_else(|| format_err("<entry> has neither guid nor id"))?;
    let order = match node.attr("order") {
        Some(o) => Some(
            o.trim()
                .parse::<f64>()
                .map_err(|_| format_err(format!("entry {origin} has non-numeric order {o:?}")))?,
        ),
        None => None,
    };
    let mut e = Entry {
        origin,
        id,
        guid,
        order,
        attrs: attrs_value(node),
        lexical_unit: Vec::new(),
        citation: Vec::new(),
        senses: Vec::new(),
        variants: Vec::new(),
        pronunciations: Vec::new(),
        relations: Vec::new(),
        notes: Vec::new(),
        traits: Vec::new(),
        kept: Vec::new(),
        borrowed: None,
    };
    for c in &node.children {
        match c.name.as_str() {
            "lexical-unit" => e.lexical_unit = read_multi(c, report),
            "citation" => e.citation = read_multi(c, report),
            "sense" => {
                let s = parse_sense(c, e.senses.len(), &e.origin, report)?;
                e.senses.push(s);
            }
            "variant" => {
                e.variants.push((read_multi(c, report), attrs_value(c)));
                for vc in c.children.iter().filter(|vc| vc.name != "form") {
                    report.not_carried.add(&format!("variant/{}", vc.name));
                }
            }
            "pronunciation" => {
                let mut media = Vec::new();
                for pc in &c.children {
                    match pc.name.as_str() {
                        "form" => {}
                        "media" => {
                            media.push(attrs_value(pc));
                            for mc in &pc.children {
                                report.not_carried.add(&format!("media/{}", mc.name));
                            }
                        }
                        other => report.not_carried.add(&format!("pronunciation/{other}")),
                    }
                }
                e.pronunciations.push((attrs_value(c), read_multi(c, report), media));
            }
            "relation" => e.relations.push(parse_relation(c, report)),
            "note" => e.notes.push(parse_note(c, report)),
            "trait" => e.traits.push(parse_trait(c, report)),
            _ => {
                // A loan's source language is the entry's `borrowed-from`; the
                // etymology itself stays as it came.
                if c.name == "etymology" && e.borrowed.is_none() && c.attr("type").is_some_and(|t| t.eq_ignore_ascii_case("borrowed")) {
                    e.borrowed = c.attr("source").map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
                }
                let x = keep(c, "entry", report);
                e.kept.push(x);
            }
        }
    }
    if e.lexical_unit.is_empty() {
        return Err(format_err(format!("entry {} has no lexical-unit form", e.origin)));
    }
    Ok(e)
}

fn parse_sense(node: &XmlNode, index: usize, entry: &str, report: &mut ImportReport) -> Result<Sense, ImportError> {
    let id = node.attr("id").map(str::to_string);
    let guid = node.attr("guid").map(str::to_string);
    let origin = guid
        .clone()
        .or_else(|| id.clone())
        .unwrap_or_else(|| format!("{entry}#sense{index}"));
    let mut s = Sense {
        origin,
        id,
        guid,
        gloss: Vec::new(),
        definition: Vec::new(),
        grammatical_info: None,
        examples: Vec::new(),
        attrs: attrs_value(node),
        relations: Vec::new(),
        illustrations: Vec::new(),
        notes: Vec::new(),
        traits: Vec::new(),
        kept: Vec::new(),
    };
    for c in &node.children {
        match c.name.as_str() {
            // LIFT puts one <gloss lang> per writing system, text directly inside.
            "gloss" => {
                for gc in c.children.iter().filter(|gc| gc.name != "text") {
                    report.not_carried.add(&format!("gloss/{}", gc.name));
                }
                s.gloss.push((
                    c.attr("lang").unwrap_or("und").to_string(),
                    c.child("text").map(|t| flat_text(t, report)).unwrap_or_default(),
                ))
            }
            "definition" => s.definition = read_multi(c, report),
            "grammatical-info" => {
                s.grammatical_info = c.attr("value").map(str::to_string);
                for gc in &c.children {
                    report.not_carried.add(&format!("grammatical-info/{}", gc.name));
                }
            }
            "example" => s.examples.push(parse_example(c, report)),
            "relation" => s.relations.push(parse_relation(c, report)),
            "note" => s.notes.push(parse_note(c, report)),
            "trait" => s.traits.push(parse_trait(c, report)),
            "illustration" => {
                let label = c.child("label").map(|l| read_multi(l, report)).unwrap_or_default();
                for ic in c.children.iter().filter(|ic| ic.name != "label") {
                    report.not_carried.add(&format!("illustration/{}", ic.name));
                }
                s.illustrations.push(Value::Obj(vec![("attrs".to_string(), attrs_value(c)), ("label".to_string(), multi_value(&label))].into_iter().collect()));
            }
            _ => {
                let x = keep(c, "sense", report);
                s.kept.push(x);
            }
        }
    }
    Ok(s)
}

/// `<relation type ref>`: its attributes; what it holds is not carried.
fn parse_relation(node: &XmlNode, report: &mut ImportReport) -> Value {
    for c in &node.children {
        report.not_carried.add(&format!("relation/{}", c.name));
    }
    attrs_value(node)
}

/// FLEx's relation type names as wugs's, where they mean the same.
fn relation_of(lift_type: &str) -> String {
    match lift_type.trim().to_lowercase().as_str() {
        "synonym" | "synonyms" => "synonym".into(),
        "antonym" | "antonyms" => "antonym".into(),
        "compare" | "confer" | "cf" => "compare".into(),
        _ => lift_type.trim().to_string(),
    }
}

/// wugs's relation types as FLEx names them.
fn lift_type_of(relation: &str) -> String {
    match relation {
        "synonym" => "Synonyms".into(),
        "antonym" => "Antonym".into(),
        "compare" => "Compare".into(),
        "part" => "Part".into(),
        "whole" => "Whole".into(),
        other => other.into(),
    }
}

/// Every live lexeme and sense by the LIFT `id` it came with, else its own.
/// The id a LIFT file knows an entry or a sense by: its own, else one FLEx reads
/// a guid from, so it keeps the entry's identity and brings it back under it.
fn lift_id(project: &Project, id: &str) -> Result<String, String> {
    Ok(project.proj.field_str(id, F_ID)?.unwrap_or_else(|| derived_guid(id)))
}

fn lift_ids(project: &Project) -> Result<std::collections::HashMap<String, String>, String> {
    let mut out = std::collections::HashMap::new();
    for kind in ["lexeme", "sense"] {
        for id in project.proj.entities_of_kind(kind)? {
            if project.proj.is_tombstoned(&id)? {
                continue;
            }
            out.insert(lift_id(project, &id)?, id.clone());
            out.insert(id.clone(), id);
        }
    }
    Ok(out)
}

/// `<example source><form>…</form><translation type><form>…</form></translation></example>`
fn parse_example(node: &XmlNode, report: &mut ImportReport) -> Example {
    let mut translations = Vec::new();
    let mut kept = Vec::new();
    for c in &node.children {
        match c.name.as_str() {
            "form" => {}
            "translation" => {
                for tc in c.children.iter().filter(|tc| tc.name != "form") {
                    report.not_carried.add(&format!("translation/{}", tc.name));
                }
                translations.push((c.attr("type").map(str::to_string), read_multi(c, report)));
            }
            _ => kept.push(keep(c, "example", report)),
        }
    }
    Example { attrs: attrs_value(node), forms: read_multi(node, report), translations, kept }
}

/// `<x><form lang><text>…</text></form>…</x>`
fn read_multi(node: &XmlNode, report: &mut ImportReport) -> MultiText {
    node.children_named("form")
        .map(|f| {
            for fc in f.children.iter().filter(|fc| fc.name != "text") {
                report.not_carried.add(&format!("form/{}", fc.name));
            }
            (
                f.attr("lang").unwrap_or("und").to_string(),
                f.child("text").map(|t| flat_text(t, report)).unwrap_or_default(),
            )
        })
        .collect()
}

fn flat_text(text: &XmlNode, report: &mut ImportReport) -> String {
    report.spans_flattened += count_spans(text);
    text.deep_text()
}

fn count_spans(n: &XmlNode) -> usize {
    n.children.iter().map(|c| (c.name == "span") as usize + count_spans(c)).sum()
}

// ------------------------------------------------------------------ export

/// Render the project's whole lexicon as LIFT. Reads the projection only.
pub fn export_lift(project: &Project) -> Result<String, String> {
    let p = &project.proj;
    let mut lexemes: Vec<(String, f64, String)> = Vec::new();
    for id in live_of_kind(project, "lexeme")? {
        let lemma = p.field_str(&id, "lemma")?.unwrap_or_default();
        let hn = p.field_num(&id, "homograph")?.unwrap_or(0.0);
        lexemes.push((lemma, hn, id));
    }
    lexemes.sort_by(|a, b| (&a.0, a.1, &a.2).partial_cmp(&(&b.0, b.1, &b.2)).unwrap());

    let mut other_glosses: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    for (target, field) in p.fields_with_prefix("gloss:")? {
        other_glosses.entry(target).or_default().push(field);
    }

    let mut root = XmlNode::new("lift").with_attr("producer", "wugs").with_attr("version", "0.13");
    for (lemma, _, lex) in &lexemes {
        let lang = default_lang(project, lex, F_LEXICAL_UNIT)?;
        let mut entry = with_attrs(
            XmlNode::new("entry"),
            field_value(project, lex, F_ATTRS)?,
            &[
                ("id", Some(lift_id(project, lex)?)),
                ("guid", match (p.field_str(lex, F_GUID)?, p.field_str(lex, F_ID)?) {
                    (None, None) => Some(derived_guid(lex)),
                    (guid, _) => guid,
                }),
                ("order", p.field_num(lex, "homograph")?.map(num)),
            ],
        );
        let lu = with_primary(field_multi(project, lex, F_LEXICAL_UNIT)?, Some(lemma.clone()), &lang);
        entry.children.push(multi_node("lexical-unit", &lu));
        let cit = with_primary(field_multi(project, lex, F_CITATION)?, p.field_str(lex, "citation")?, &lang);
        if !cit.is_empty() {
            entry.children.push(multi_node("citation", &cit));
        }
        entry.children.extend(trait_nodes(project, lex)?);
        for prn in ordered_children(project, "lexeme", lex, "pronunciation")? {
            // A pronunciation typed in wugs is written in the entry's language, as an IPA form.
            let forms = with_primary(field_multi(project, &prn, F_FORMS)?, p.field_str(&prn, "form")?.filter(|f| !f.is_empty()), &format!("{lang}-fonipa"));
            let mut x = with_attrs(multi_node("pronunciation", &forms), field_value(project, &prn, F_ATTRS)?, &[]);
            if let Some(Value::Arr(media)) = field_value(project, &prn, F_MEDIA)? {
                for m in media {
                    x.children.push(with_attrs(XmlNode::new("media"), Some(m), &[]));
                }
            }
            entry.children.push(x);
        }
        let senses = ordered_children(project, "lexeme", lex, "sense")?;
        // wugs keeps one category an entry, FLEx one a sense: the entry's stands
        // for its first sense's and every sense that agreed with it.
        let now = field_value(project, lex, "pos-of-speech")?;
        let category = p.field_text(lex, "pos-of-speech")?.filter(|c| !c.trim().is_empty());
        let mut first_category = None;
        for sen in &senses {
            first_category = first_category.or(p.field_text(sen, F_GRAMMATICAL_INFO)?);
        }
        for sen in senses {
            let mut sense = with_attrs(
                XmlNode::new("sense"),
                field_value(project, &sen, F_ATTRS)?,
                &[
                    ("id", Some(lift_id(project, &sen)?)),
                    ("guid", p.field_str(&sen, F_GUID)?),
                ],
            );
            let stored = p.field_text(&sen, F_GRAMMATICAL_INFO)?;
            let made_here = field_value(project, &sen, F_ORIGIN)?.is_none();
            let gi = if now.is_some() && (stored.is_none() && (made_here || first_category.is_none()) || stored.is_some() && stored == first_category) { category.clone() } else { stored };
            if let Some(gi) = gi {
                sense.children.push(XmlNode::new("grammatical-info").with_attr("value", &gi));
            }
            let mut gl = with_primary(field_multi(project, &sen, F_GLOSS)?, p.field_str(&sen, "gloss")?, "en");
            // Glosses in other languages, as they read now.
            for field in other_glosses.get(&sen).into_iter().flatten() {
                let lang = &field["gloss:".len()..];
                let text = p.field_text(&sen, field)?.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
                match (gl.iter().skip(1).position(|(l, _)| l == lang), text) {
                    (Some(i), Some(t)) => gl[i + 1].1 = t,
                    (Some(i), None) => {
                        gl.remove(i + 1);
                    }
                    (None, Some(t)) => gl.push((lang.to_string(), t)),
                    (None, None) => {}
                }
            }
            for (l, t) in &gl {
                sense.children.push(
                    XmlNode::new("gloss")
                        .with_attr("lang", l)
                        .with_child(XmlNode::new("text").with_text(t)),
                );
            }
            let def = with_primary(field_multi(project, &sen, F_DEFINITION)?, p.field_str(&sen, "definition")?, "en");
            if !def.is_empty() {
                sense.children.push(multi_node("definition", &def));
            }
            sense.children.extend(note_nodes(project, &sen, "en")?);
            sense.children.extend(trait_nodes(project, &sen)?);
            for (_, dom) in project.sense_domains(&sen)? {
                let code = p.field_str(&dom, "code")?.unwrap_or_default();
                let label = p.field_str(&dom, "label")?.unwrap_or_default();
                let value = [code, label].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
                if !value.is_empty() {
                    sense.children.push(XmlNode::new("trait").with_attr("name", DOMAIN_TRAIT).with_attr("value", &value));
                }
            }
            for exm in ordered_children(project, "sense", &sen, "example")? {
                let forms = with_primary(field_multi(project, &exm, F_FORMS)?, p.field_str(&exm, "sentence")?, &lang);
                let mut x = with_attrs(multi_node("example", &forms), field_value(project, &exm, F_ATTRS)?, &[("source", p.field_str(&exm, "reference")?.filter(|r| !r.is_empty()))]);
                let mut translations = translations_from(field_value(project, &exm, F_TRANSLATIONS)?);
                let first = translations.first().map(|(_, f)| f.clone());
                let now = with_primary(first, p.field_str(&exm, "translation")?, "en");
                match translations.first_mut() {
                    Some(t) => t.1 = now,
                    None if !now.is_empty() => translations.push((None, now)),
                    None => {}
                }
                for (kind, forms) in translations.iter().filter(|(_, f)| !f.is_empty()) {
                    let mut tr = multi_node("translation", forms);
                    if let Some(k) = kind {
                        tr = tr.with_attr("type", k);
                    }
                    x.children.push(tr);
                }
                x.children.extend(kept_nodes(project, &exm)?);
                sense.children.push(x);
            }
            relation_nodes(project, &sen, &mut sense)?;
            // The sense's picture first, by the name it was chosen under (FLEx
            // looks for it in a `pictures` folder beside the file), then any
            // illustration whose picture never reached the project.
            if let (Some(_), Some(name)) = (p.field_str(&sen, "picture")?.filter(|b| !b.is_empty()), p.field_str(&sen, "x.picture-name")?) {
                let mut ill = XmlNode::new("illustration").with_attr("href", &name);
                if let Some(label) = field_multi(project, &sen, F_PICTURE_LABEL)?.filter(|l| !l.is_empty()) {
                    ill.children.push(multi_node("label", &label));
                }
                sense.children.push(ill);
            }
            if let Some(Value::Arr(items)) = field_value(project, &sen, F_ILLUSTRATIONS)? {
                for item in items {
                    let mut ill = with_attrs(XmlNode::new("illustration"), item.get("attrs").cloned(), &[]);
                    if let Some(label) = item.get("label").and_then(multi_from).filter(|l| !l.is_empty()) {
                        ill.children.push(multi_node("label", &label));
                    }
                    sense.children.push(ill);
                }
            }
            sense.children.extend(kept_nodes(project, &sen)?);
            entry.children.push(sense);
        }
        entry.children.extend(note_nodes(project, lex, "en")?);
        relation_nodes(project, lex, &mut entry)?;
        for frm in ordered_children(project, "lexeme", lex, "form")? {
            // FLEx writes an entry's allomorphs as <variant>, so ours go out the same way.
            if !matches!(p.field_str(&frm, "kind")?.as_deref(), Some("variant" | "allomorph")) {
                continue;
            }
            let forms = with_primary(field_multi(project, &frm, F_FORMS)?, p.field_str(&frm, "form")?, &lang);
            let mut v = multi_node("variant", &forms);
            v = with_attrs(v, field_value(project, &frm, F_ATTRS)?, &[]);
            entry.children.push(v);
        }
        // A borrowed etymology says the entry's `borrowed-from` as it reads
        // now: its source follows an edit, a cleared one is left out, and a
        // loan marked in wugs gets one.
        let borrowed = p.field_str(lex, "borrowed-from")?.map(|b| b.trim().to_string()).filter(|b| !b.is_empty());
        let mut said = false;
        for mut k in kept_nodes(project, lex)? {
            if k.name == "etymology" && k.attr("type").is_some_and(|t| t.eq_ignore_ascii_case("borrowed")) && !said {
                said = true;
                match &borrowed {
                    Some(b) => match k.attrs.iter_mut().find(|(n, _)| n == "source") {
                        Some(a) => a.1 = b.clone(),
                        None => k.attrs.push(("source".into(), b.clone())),
                    },
                    None => continue,
                }
            }
            entry.children.push(k);
        }
        if let (Some(b), false) = (&borrowed, said) {
            entry.children.push(XmlNode::new("etymology").with_attr("type", "borrowed").with_attr("source", b));
        }
        root.children.push(entry);
    }
    Ok(root.to_xml())
}

/// An entry's or sense's `<relation>`s: those it points from, and the
/// symmetric ones pointing at it, which FLEx lists on both ends.
fn relation_nodes(project: &Project, holder: &str, node: &mut XmlNode) -> Result<(), String> {
    let p = &project.proj;
    let mut rels: Vec<(String, String, bool)> = Vec::new();
    for (field, other_field) in [("from", "to"), ("to", "from")] {
        for id in p.children_by_ref(field, holder, "lexical-relation")? {
            let relation = p.field_str(&id, "relation")?.unwrap_or_default();
            if field == "to" && !wugs_core::relations::symmetric(&relation) {
                continue;
            }
            if let Some(other) = p.field_str(&id, other_field)? {
                rels.push((id, other, field == "from"));
            }
        }
    }
    rels.sort();
    for (id, other, own) in rels {
        if p.entity_kind(&other)?.is_none() || p.is_tombstoned(&other)? {
            continue;
        }
        let relation = p.field_str(&id, "relation")?.unwrap_or_default();
        let stored = field_value(project, &id, F_ATTRS)?;
        // The other end gets the type as the file wrote it, without the first end's other attributes.
        let lift_type = stored.as_ref().and_then(|a| a.get_str("type")).filter(|t| relation_of(t) == relation).map(str::to_string).unwrap_or_else(|| lift_type_of(&relation));
        let target = lift_id(project, &other)?;
        let base = XmlNode::new("relation");
        node.children.push(with_attrs(base, if own { stored } else { None }, &[("type", Some(lift_type)), ("ref", Some(target))]));
    }
    Ok(())
}

fn multi_node(name: &str, m: &MultiText) -> XmlNode {
    let mut n = XmlNode::new(name);
    for (l, t) in m {
        n.children.push(
            XmlNode::new("form")
                .with_attr("lang", l)
                .with_child(XmlNode::new("text").with_text(t)),
        );
    }
    n
}

fn default_lang(project: &Project, id: &str, field: &str) -> Result<String, String> {
    match field_multi(project, id, field)?.and_then(|m| m.first().map(|(l, _)| l.clone())) {
        Some(l) => Ok(l),
        None => crate::languages::vernacular(project),
    }
}

fn num(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{}", n as i64)
    } else {
        n.to_string()
    }
}

pub(crate) fn live_of_kind(project: &Project, kind: &str) -> Result<Vec<String>, String> {
    project.proj.entities_of_kind(kind)
}

/// Children by ref, ordered by their `pos` then id.
pub(crate) fn ordered_children(project: &Project, field: &str, parent: &str, kind: &str) -> Result<Vec<String>, String> {
    project.proj.ordered_children(field, parent, kind)
}
