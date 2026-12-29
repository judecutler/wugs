use std::collections::{HashMap, HashSet};
use std::fmt;

use wugs_core::{Project, SCOPE_CONFIG};
use wugs_model::{pos_seq, Value};

use crate::mapping::*;
use crate::xml::{self, XmlError, XmlNode};

/// Ops per commit when a single tier is large.
const CHUNK_OPS: usize = 400;

#[derive(Debug)]
pub enum ImportError {
    Xml(XmlError),
    Eaf(String),
    Project(String),
}

impl fmt::Display for ImportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ImportError::Xml(e) => e.fmt(f),
            ImportError::Eaf(m) => write!(f, "invalid EAF: {m}"),
            ImportError::Project(m) => write!(f, "project error: {m}"),
        }
    }
}

impl std::error::Error for ImportError {}

impl From<XmlError> for ImportError {
    fn from(e: XmlError) -> Self {
        ImportError::Xml(e)
    }
}

impl From<String> for ImportError {
    fn from(e: String) -> Self {
        ImportError::Project(e)
    }
}

#[derive(Debug, Default)]
pub struct ImportReport {
    pub text: String,
    pub text_created: bool,
    pub tiers_created: usize,
    pub tiers_skipped: usize,
    pub segments_created: usize,
    pub segments_skipped: usize,
    /// Changed in the file and not here since it was exported: brought up to date.
    pub segments_updated: usize,
    /// Changed in both: kept as they are here. The first few, as they read here.
    pub segments_differ: Vec<String>,
    /// Segments the file left with that are no longer in it; they stay.
    pub segments_missing: usize,
    /// Words, morphs and glosses tiers a wugs export wrote from its own
    /// glossing: read as already here, so they make no tiers or segments.
    pub analysis_tiers_skipped: usize,
    pub commits: usize,
    pub findings: usize,
}

struct EafDoc {
    key: String,
    /// The file is a wugs export: `key` is the text's id where it was made.
    exported: bool,
    /// Annotation id to segment id and exported state (`PROP_SEGMENTS`).
    which: HashMap<String, (String, String)>,
    title: Option<String>,
    tiers: Vec<TierIn>,
    analysis_tiers: usize,
}

struct TierIn {
    id: String,
    order: usize,
    lt_ref: Option<String>,
    constraints: Option<String>,
    kind: &'static str,
    parent: Option<String>,
    participant: Option<String>,
    /// `LANG_REF`, with the header `<LANGUAGE>`'s label and definition.
    lang: Option<(String, Option<String>, Option<String>)>,
    anns: Vec<AnnIn>,
}

struct AnnIn {
    id: String,
    content: String,
    shape: Shape,
}

enum Shape {
    Aligned { start: Option<f64>, end: Option<f64> },
    Ref { parent: String },
}

/// Import one EAF document as a new text. The same file again creates
/// nothing. An export of a text in this project comes back into that text:
/// what changed in the file since it left, and not here, is brought up to
/// date; what changed in both stays as it is here and is reported; new
/// annotations are added; nothing is deleted.
pub fn import_eaf(
    project: &mut Project,
    eaf: &str,
    title_fallback: &str,
) -> Result<ImportReport, ImportError> {
    let doc = parse_eaf(eaf)?;
    let mut report = ImportReport::default();

    let title = doc.title.as_deref().unwrap_or(title_fallback);
    let text = match find_text(project, &doc.key)? {
        Some(id) => id,
        None => {
            let mut t = project.intent("import-elan");
            let id = t.create_scope_root(
                "text",
                "txt",
                vec![
                    ("title", Value::str(title)),
                    (F_ORIGIN, Value::str(&doc.key)),
                    ("kind", Value::str("unspecified")),
                ],
            );
            t.commit()?;
            report.text_created = true;
            report.commits += 1;
            id
        }
    };
    report.text = text.clone();
    report.analysis_tiers_skipped = doc.analysis_tiers;

    let mut tier_ids = origin_map(project, "x.elan.text", &text, "tier")?;
    let mut seg_ids = origin_map(project, "text", &text, "segment")?;
    let returning = doc.exported && !report.text_created;
    if returning {
        // What the file says about itself wins over an id another file may share.
        for (ann, (seg, _)) in &doc.which {
            if project.proj.field_str(seg, "text")?.as_deref() == Some(&text) {
                seg_ids.insert(ann.clone(), seg.clone());
            }
        }
        match_unnamed(project, &text, &doc, &mut seg_ids)?;
        for tier in &doc.tiers {
            // A tier is the one its annotations are on, whatever it is called now.
            let mut on: HashMap<String, usize> = HashMap::new();
            for a in &tier.anns {
                if let Some(t) = seg_ids.get(&a.id).map(|s| project.proj.field_str(s, "tier")).transpose()?.flatten() {
                    *on.entry(t).or_default() += 1;
                }
            }
            if let Some((t, _)) = on.into_iter().max_by(|a, b| a.1.cmp(&b.1).then(b.0.cmp(&a.0))) {
                tier_ids.insert(tier.id.clone(), t);
            }
        }
    }

    // Tiers live in SCOPE_CONFIG and segments in the text's scope. Each txn
    // stays in one scope, or scope-filtered sync would deliver half of it.
    for tier in &doc.tiers {
        let tier_id = match tier_ids.get(&tier.id) {
            Some(id) => {
                report.tiers_skipped += 1;
                id.clone()
            }
            None => {
                let mut fields = vec![
                    ("name", Value::str(&tier.id)),
                    ("kind", Value::str(tier.kind)),
                    ("participant", Value::Bool(tier.participant.is_some())),
                    (F_ORIGIN, Value::str(&tier.id)),
                    (F_TIER_TEXT, Value::str(&text)),
                    (F_TIER_ORDER, Value::Num(tier.order as f64)),
                ];
                if let Some(p) = &tier.parent {
                    fields.push(("parent", Value::str(&tier_ids[p])));
                }
                let (lang, label, def) = match &tier.lang {
                    Some((l, label, def)) => (Some(l.clone()), label.clone(), def.clone()),
                    None => (None, None, None),
                };
                for (key, val) in [
                    (F_LING_TYPE, &tier.lt_ref),
                    (F_CONSTRAINTS, &tier.constraints),
                    (F_PARTICIPANT, &tier.participant),
                    ("language", &lang),
                    (F_LANG_LABEL, &label),
                    (F_LANG_DEF, &def),
                ] {
                    if let Some(v) = val {
                        fields.push((key, Value::str(v)));
                    }
                }
                let mut t = project.intent("import-elan");
                let id = t.create("tier", "tir", SCOPE_CONFIG, fields);
                let res = t.commit()?;
                report.commits += 1;
                report.findings += res.findings.len();
                tier_ids.insert(tier.id.clone(), id.clone());
                report.tiers_created += 1;
                id
            }
        };

        if returning {
            let mut changes = Vec::new();
            for ann in &tier.anns {
                if let Some(seg) = seg_ids.get(&ann.id) {
                    changes.extend(changed(project, seg, ann, doc.which.get(&ann.id).map(|w| w.1.as_str()), &mut report)?);
                }
            }
            for some in changes.chunks(CHUNK_OPS / 4) {
                let mut t = project.intent("elan-return").resolving();
                for c in some {
                    c.write(&mut t, &text)?;
                }
                let res = t.commit()?;
                report.commits += 1;
                report.findings += res.findings.len();
            }
            report.segments_updated += changes.len();
        }

        let mut txn = project.intent("import-elan");
        let mut pending = 0;
        for (i, ann) in tier.anns.iter().enumerate() {
            if seg_ids.contains_key(&ann.id) {
                report.segments_skipped += 1;
                continue;
            }
            let mut fields = vec![
                ("text", Value::str(&text)),
                ("tier", Value::str(&tier_id)),
                ("pos", Value::str(&pos_seq(i))),
                ("content", Value::str(&ann.content)),
                (F_ORIGIN, Value::str(&ann.id)),
            ];
            let made = state(ann.start(), ann.end(), &ann.content);
            if returning {
                fields.push((F_RETURNED, Value::str(&made)));
            }
            match &ann.shape {
                Shape::Aligned { start, end } => {
                    if let Some(s) = start {
                        fields.push(("start", Value::Num(*s)));
                    }
                    if let Some(e) = end {
                        fields.push(("end", Value::Num(*e)));
                    }
                }
                Shape::Ref { parent } => {
                    let pid = seg_ids.get(parent).ok_or_else(|| {
                        ImportError::Eaf(format!(
                            "annotation {} refers to {parent}, which is not in the parent tier",
                            ann.id
                        ))
                    })?;
                    fields.push(("parent", Value::str(pid)));
                }
            }
            let id = txn.create("segment", "seg", &text, fields);
            seg_ids.insert(ann.id.clone(), id);
            report.segments_created += 1;
            pending += 1;
            if pending >= CHUNK_OPS {
                let res = txn.commit()?;
                report.commits += 1;
                report.findings += res.findings.len();
                txn = project.intent("import-elan");
                pending = 0;
            }
        }
        let res = txn.commit()?;
        report.commits += 1;
        report.findings += res.findings.len();
    }
    if returning {
        let here: HashSet<&str> = doc.tiers.iter().flat_map(|t| &t.anns).map(|a| a.id.as_str()).collect();
        for (ann, (seg, _)) in &doc.which {
            if !here.contains(ann.as_str()) && !project.proj.is_tombstoned(seg)? && project.proj.field_str(seg, "text")?.as_deref() == Some(&text) {
                report.segments_missing += 1;
            }
        }
    }
    Ok(report)
}

impl AnnIn {
    fn start(&self) -> Option<f64> {
        if let Shape::Aligned { start, .. } = self.shape { start } else { None }
    }
    fn end(&self) -> Option<f64> {
        if let Shape::Aligned { end, .. } = self.shape { end } else { None }
    }
}

/// What a returned file changes about one segment.
struct Change {
    seg: String,
    start: Option<f64>,
    end: Option<f64>,
    content: Option<String>,
    now: String,
}

impl Change {
    fn write(&self, t: &mut wugs_core::Txn<'_>, text: &str) -> Result<(), String> {
        if let Some(s) = self.start {
            t.set("segment", &self.seg, text, "start", Value::Num(s))?;
        }
        if let Some(e) = self.end {
            t.set("segment", &self.seg, text, "end", Value::Num(e))?;
        }
        if let Some(c) = &self.content {
            t.text_edit("segment", &self.seg, text, "content", c)?;
        }
        t.set("segment", &self.seg, text, F_RETURNED, Value::str(&self.now))
    }
}

/// How the file changed this segment since it left (`left`, its state then),
/// when nobody changed it here; a segment changed in both is only reported.
fn changed(project: &Project, seg: &str, ann: &AnnIn, left: Option<&str>, report: &mut ImportReport) -> Result<Option<Change>, String> {
    let p = &project.proj;
    if p.is_tombstoned(seg)? {
        return Ok(None);
    }
    let content = p.nfc(&ann.content);
    let (start, end, mine) = (p.field_num(seg, "start")?, p.field_num(seg, "end")?, p.field_str(seg, "content")?.unwrap_or_default());
    // An annotation tied to another has no times in the file, whatever its segment
    // keeps, and a boundary ELAN leaves open says nothing about ours.
    let (new_start, new_end) = (ann.start().or(start), ann.end().or(end));
    let (now, then) = (state(start, end, &mine), state(new_start, new_end, &content));
    if now == then || left == Some(then.as_str()) {
        return Ok(None);
    }
    if left != Some(now.as_str()) && p.field_str(seg, F_RETURNED)?.as_deref() != Some(now.as_str()) {
        report.segments_differ.push(mine);
        return Ok(None);
    }
    let moved = |a: Option<f64>, b: Option<f64>| b.filter(|_| a.map(f64::round) != b.map(f64::round));
    Ok(Some(Change { seg: seg.to_string(), start: moved(start, new_start), end: moved(end, new_end), content: (mine.trim() != content.trim()).then_some(content), now: then }))
}

/// A file from before exports named their segments, or one whose properties
/// a tool dropped: annotations are matched to segments with the same times on
/// the tier of the same name, or the same text under the same parent.
fn match_unnamed(project: &Project, text: &str, doc: &EafDoc, seg_ids: &mut HashMap<String, String>) -> Result<(), String> {
    let p = &project.proj;
    if doc.tiers.iter().flat_map(|t| &t.anns).all(|a| seg_ids.contains_key(&a.id)) {
        return Ok(());
    }
    let mut taken: HashSet<String> = seg_ids.values().cloned().collect();
    let mut tiers: HashMap<String, Vec<String>> = HashMap::new();
    let mut timed: HashMap<(String, String, String), Vec<String>> = HashMap::new();
    let mut under: HashMap<(String, String, String), Vec<String>> = HashMap::new();
    let ms = |t: Option<f64>| t.map(|t| format!("{}", t.round())).unwrap_or_default();
    for seg in p.ordered_children("text", text, "segment")? {
        if taken.contains(&seg) {
            continue;
        }
        let tier = p.field_str(&seg, "tier")?.unwrap_or_default();
        if !tiers.contains_key(&tier) {
            tiers.insert(tier.clone(), [p.field_str(&tier, "name")?, p.field_str(&tier, F_ORIGIN)?].into_iter().flatten().collect());
        }
        for name in &tiers[&tier] {
            match p.field_str(&seg, "parent")?.filter(|x| !x.is_empty()) {
                Some(parent) => under.entry((name.clone(), parent, p.field_str(&seg, "content")?.unwrap_or_default().trim().to_string())).or_default().push(seg.clone()),
                None => timed.entry((name.clone(), ms(p.field_num(&seg, "start")?), ms(p.field_num(&seg, "end")?))).or_default().push(seg.clone()),
            }
        }
    }
    for tier in &doc.tiers {
        for a in &tier.anns {
            if seg_ids.contains_key(&a.id) || doc.which.contains_key(&a.id) {
                continue;
            }
            let found = match &a.shape {
                Shape::Aligned { start: Some(s), end: Some(e) } => timed.get(&(tier.id.clone(), ms(Some(*s)), ms(Some(*e)))),
                Shape::Aligned { .. } => None,
                Shape::Ref { parent } => seg_ids.get(parent).and_then(|x| under.get(&(tier.id.clone(), x.clone(), p.nfc(&a.content).trim().to_string()))),
            };
            if let Some(seg) = found.and_then(|l| l.iter().find(|s| !taken.contains(*s))).cloned() {
                taken.insert(seg.clone());
                seg_ids.insert(a.id.clone(), seg);
            }
        }
    }
    Ok(())
}

fn find_text(project: &Project, key: &str) -> Result<Option<String>, String> {
    let db = &project.proj.db;
    // A deleted text takes nothing back: its file makes a new one.
    if project.proj.entity_kind(key)?.as_deref() == Some("text") && !project.proj.is_tombstoned(key)? {
        return Ok(Some(key.to_string()));
    }
    let mut s = db.prepare(
        "SELECT f.target FROM fields f JOIN entities e ON e.id=f.target
         WHERE f.field=?1 AND f.value=?2 AND e.kind='text' AND e.tombstone=0 LIMIT 1",
    )?;
    s.bind_text(1, F_ORIGIN)?;
    s.bind_text(2, &Value::str(key).to_json())?;
    Ok(if s.step()? { Some(s.col_text(0)) } else { None })
}

fn origin_map(
    project: &Project,
    ref_field: &str,
    text: &str,
    kind: &str,
) -> Result<HashMap<String, String>, String> {
    let mut out = HashMap::new();
    for id in project.proj.children_by_ref_with_deleted(ref_field, text, kind)? {
        if let Some(origin) = project.proj.field_str(&id, F_ORIGIN)? {
            out.insert(origin, id);
        }
    }
    Ok(out)
}

fn parse_eaf(input: &str) -> Result<EafDoc, ImportError> {
    let root = xml::parse(input)?;
    if root.name != "ANNOTATION_DOCUMENT" {
        return Err(ImportError::Eaf(format!("root element is <{}>", root.name)));
    }
    let prop = |name: &str| {
        root.child("HEADER")?
            .children_named("PROPERTY")
            .find(|p| p.attr("NAME") == Some(name))
            .map(|p| p.text.clone())
    };
    let exported = prop(PROP_TEXT);
    let which = prop(PROP_SEGMENTS)
        .unwrap_or_default()
        .split(';')
        .filter_map(|e| {
            let mut w = e.split_whitespace();
            Some((w.next()?.to_string(), (w.next()?.to_string(), w.next()?.to_string())))
        })
        .collect();
    let key = exported.clone().unwrap_or_else(|| format!("eaf-fnv:{:016x}", fnv1a(input)));

    let mut slots: HashMap<&str, Option<f64>> = HashMap::new();
    if let Some(order) = root.child("TIME_ORDER") {
        for s in order.children_named("TIME_SLOT") {
            let id = req(s, "TIME_SLOT_ID")?;
            let value = match s.attr("TIME_VALUE") {
                Some(v) => Some(v.trim().parse::<f64>().map_err(|_| {
                    ImportError::Eaf(format!("slot {id} has non-numeric TIME_VALUE {v:?}"))
                })?),
                None => None,
            };
            slots.insert(id, value);
        }
    }

    let languages: HashMap<&str, (Option<&str>, Option<&str>)> = root.children_named("LANGUAGE").filter_map(|l| Some((l.attr("LANG_ID")?, (l.attr("LANG_LABEL"), l.attr("LANG_DEF"))))).collect();
    let mut types: HashMap<&str, (bool, Option<&str>)> = HashMap::new();
    for lt in root.children_named("LINGUISTIC_TYPE") {
        types.insert(
            req(lt, "LINGUISTIC_TYPE_ID")?,
            (lt.attr("TIME_ALIGNABLE") == Some("true"), lt.attr("CONSTRAINTS")),
        );
    }

    let slot = |ann: &XmlNode, attr: &str| -> Result<Option<f64>, ImportError> {
        let id = req(ann, attr)?;
        slots
            .get(id)
            .copied()
            .ok_or_else(|| ImportError::Eaf(format!("unknown time slot {id}")))
    };

    let mut tiers = Vec::new();
    let mut analysis_tiers = 0;
    for (order, t) in root.children_named("TIER").enumerate() {
        let id = req(t, "TIER_ID")?.to_string();
        let lt_ref = t.attr("LINGUISTIC_TYPE_REF");
        if lt_ref.is_some_and(|r| ANALYSIS_TYPES.contains(&r)) {
            analysis_tiers += 1;
            continue;
        }
        let (alignable, constraints) = lt_ref
            .and_then(|r| types.get(r).copied())
            .unwrap_or((true, None));
        let mut anns = Vec::new();
        for a in t.children_named("ANNOTATION") {
            let inner = a
                .children
                .first()
                .ok_or_else(|| ImportError::Eaf(format!("empty ANNOTATION in tier {id}")))?;
            let content = inner
                .child("ANNOTATION_VALUE")
                .map(|v| v.text.clone())
                .unwrap_or_default();
            let (ann_id, shape) = match inner.name.as_str() {
                "ALIGNABLE_ANNOTATION" => (
                    req(inner, "ANNOTATION_ID")?,
                    Shape::Aligned {
                        start: slot(inner, "TIME_SLOT_REF1")?,
                        end: slot(inner, "TIME_SLOT_REF2")?,
                    },
                ),
                "REF_ANNOTATION" => (
                    req(inner, "ANNOTATION_ID")?,
                    Shape::Ref {
                        parent: req(inner, "ANNOTATION_REF")?.to_string(),
                    },
                ),
                other => return Err(ImportError::Eaf(format!("unexpected <{other}> in tier {id}"))),
            };
            anns.push(AnnIn {
                id: ann_id.to_string(),
                content,
                shape,
            });
        }
        tiers.push(TierIn {
            id,
            order,
            lt_ref: lt_ref.map(str::to_string),
            constraints: constraints.map(str::to_string),
            kind: kind_for(alignable, constraints),
            parent: t.attr("PARENT_REF").map(str::to_string),
            participant: t.attr("PARTICIPANT").map(str::to_string),
            lang: t.attr("LANG_REF").filter(|l| !l.trim().is_empty()).map(|l| {
                let (label, def) = languages.get(l).copied().unwrap_or((None, None));
                (l.to_string(), label.map(str::to_string), def.map(str::to_string))
            }),
            anns,
        });
    }

    let mut seen = HashSet::new();
    for t in &tiers {
        if !seen.insert(t.id.as_str()) {
            return Err(ImportError::Eaf(format!("duplicate TIER_ID {}", t.id)));
        }
    }
    let mut ann_seen = HashSet::new();
    for a in tiers.iter().flat_map(|t| &t.anns) {
        if !ann_seen.insert(a.id.as_str()) {
            return Err(ImportError::Eaf(format!("duplicate ANNOTATION_ID {}", a.id)));
        }
    }
    for t in &tiers {
        if let Some(p) = &t.parent {
            if !seen.contains(p.as_str()) {
                return Err(ImportError::Eaf(format!("tier {} has unknown PARENT_REF {p}", t.id)));
            }
        }
    }

    Ok(EafDoc {
        key,
        exported: exported.is_some(),
        which,
        title: prop(PROP_TITLE),
        tiers: parents_first(tiers)?,
        analysis_tiers,
    })
}

/// Parent tiers must exist before children so that PARENT_REF and
/// ANNOTATION_REF resolve to entity ids; document order otherwise.
fn parents_first(mut pending: Vec<TierIn>) -> Result<Vec<TierIn>, ImportError> {
    let mut done: HashSet<String> = HashSet::new();
    let mut out = Vec::with_capacity(pending.len());
    while !pending.is_empty() {
        let before = pending.len();
        let mut rest = Vec::new();
        for t in pending {
            if t.parent.as_ref().is_none_or(|p| done.contains(p)) {
                done.insert(t.id.clone());
                out.push(t);
            } else {
                rest.push(t);
            }
        }
        if rest.len() == before {
            return Err(ImportError::Eaf("PARENT_REF cycle between tiers".into()));
        }
        pending = rest;
    }
    Ok(out)
}

fn req<'a>(node: &'a XmlNode, attr: &str) -> Result<&'a str, ImportError> {
    node.attr(attr)
        .ok_or_else(|| ImportError::Eaf(format!("<{}> missing {attr}", node.name)))
}
