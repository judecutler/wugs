//! Import -> export -> diff harness (PRD-TONGUES.md §5).

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

use wugs_core::{Project, SCOPE_CONFIG};
use wugs_elan::xml::{self, XmlNode};
use wugs_elan::{export_eaf, import_eaf};
use wugs_model::Value;

const SAMPLE: &str = include_str!("fixtures/sample.eaf");

fn temp_project() -> (PathBuf, Project) {
    let root = std::env::temp_dir().join(format!("wugs-elan-test-{}", wugs_model::ulid()));
    let p = Project::open(&root, "prs_Tester").unwrap();
    (root, p)
}

#[derive(Debug, PartialEq)]
struct CanonTier {
    name: String,
    kind: String,
    parent: Option<String>,
    anns: Vec<CanonAnn>,
}

#[derive(Debug, PartialEq)]
struct CanonAnn {
    content: String,
    start: Option<i64>,
    end: Option<i64>,
    parent_content: Option<String>,
}

/// Reads an EAF straight from the XML, independent of the importer, so a
/// shared misreading cannot make the round trip pass.
fn canon(eaf: &str) -> Vec<CanonTier> {
    let root = xml::parse(eaf).unwrap();
    let slots: HashMap<&str, Option<i64>> = root
        .child("TIME_ORDER")
        .unwrap()
        .children_named("TIME_SLOT")
        .map(|s| {
            (
                s.attr("TIME_SLOT_ID").unwrap(),
                s.attr("TIME_VALUE").map(|v| v.parse().unwrap()),
            )
        })
        .collect();
    let types: HashMap<&str, &XmlNode> = root
        .children_named("LINGUISTIC_TYPE")
        .map(|t| (t.attr("LINGUISTIC_TYPE_ID").unwrap(), t))
        .collect();
    let mut content_of: HashMap<&str, &str> = HashMap::new();
    for a in root.children_named("TIER").flat_map(|t| t.children_named("ANNOTATION")) {
        let inner = &a.children[0];
        content_of.insert(
            inner.attr("ANNOTATION_ID").unwrap(),
            &inner.child("ANNOTATION_VALUE").unwrap().text,
        );
    }

    let mut tiers: Vec<CanonTier> = root
        .children_named("TIER")
        .map(|t| {
            let lt = types[t.attr("LINGUISTIC_TYPE_REF").unwrap()];
            let kind = match lt.attr("CONSTRAINTS") {
                Some("Symbolic_Subdivision") => "symbolic-subdivision",
                Some("Symbolic_Association") => "symbolic-association",
                _ => "time-aligned",
            };
            let anns = t
                .children_named("ANNOTATION")
                .map(|a| {
                    let inner = &a.children[0];
                    let content = inner.child("ANNOTATION_VALUE").unwrap().text.clone();
                    match inner.attr("ANNOTATION_REF") {
                        Some(r) => CanonAnn {
                            content,
                            start: None,
                            end: None,
                            parent_content: Some(content_of[r].to_string()),
                        },
                        None => CanonAnn {
                            content,
                            start: slots[inner.attr("TIME_SLOT_REF1").unwrap()],
                            end: slots[inner.attr("TIME_SLOT_REF2").unwrap()],
                            parent_content: None,
                        },
                    }
                })
                .collect();
            CanonTier {
                name: t.attr("TIER_ID").unwrap().to_string(),
                kind: kind.to_string(),
                parent: t.attr("PARENT_REF").map(str::to_string),
                anns,
            }
        })
        .collect();
    tiers.sort_by(|a, b| a.name.cmp(&b.name));
    tiers
}

fn entity_counts(p: &Project) -> (i64, i64, i64) {
    (
        p.proj.count("entities").unwrap(),
        p.proj.count("fields").unwrap(),
        p.proj.count("ops_applied").unwrap(),
    )
}

/// Scope-filtered sync delivers a txn only partly when its ops span scopes.
fn assert_one_scope_per_txn(p: &Project) {
    let mut scopes: HashMap<String, std::collections::HashSet<String>> = HashMap::new();
    for op in p.log.read_all().unwrap().ops {
        scopes.entry(op.txn).or_default().insert(op.scope);
    }
    assert!(scopes.len() > 3, "several txns written");
    for (txn, s) in &scopes {
        assert_eq!(s.len(), 1, "txn {txn} spans scopes {s:?}, which scope-filtered sync would split");
    }
}

#[test]
fn every_import_txn_stays_in_one_scope() {
    let (root, mut p) = temp_project();
    let r = import_eaf(&mut p, SAMPLE, "T").unwrap();
    let exported = export_eaf(&p, &r.text).unwrap();
    import_eaf(&mut p, &exported, "T").unwrap();
    assert_one_scope_per_txn(&p);

    let text_ops: Vec<_> = p.log.read_all().unwrap().ops.into_iter().filter(|o| o.target == r.text).collect();
    assert_eq!(text_ops.len(), 1, "text is born in one create op, no follow-up sets");
    assert!(text_ops[0].value.get_str("origin").is_some(), "origin rides on the text's create op");
    fs::remove_dir_all(root).ok();
}

#[test]
fn fixture_reads_as_intended() {
    let tiers = canon(SAMPLE);
    assert_eq!(tiers.len(), 3, "fixture has three tiers");
    assert_eq!(tiers.iter().map(|t| t.anns.len()).sum::<usize>(), 10, "fixture has ten annotations");
    let utt = tiers.iter().find(|t| t.name == "utterance").unwrap();
    assert_eq!(utt.anns[0].content, "köpekler geldi", "Turkish content is read intact");
    assert_eq!(utt.anns[1].content, "Ali & Ayşe eve gitti", "&amp; is decoded");
    assert_eq!(utt.anns[2].start, None, "ts4 has no TIME_VALUE");
    assert_eq!(utt.anns[2].end, Some(5000), "ts5 keeps its value");
}

#[test]
fn round_trip_is_semantically_identical() {
    let (root, mut p) = temp_project();
    let report = import_eaf(&mut p, SAMPLE, "Elicitation 01").unwrap();
    assert_eq!((report.tiers_created, report.segments_created), (3, 10), "everything imported once");

    let exported = export_eaf(&p, &report.text).unwrap();
    assert_eq!(canon(&exported), canon(SAMPLE), "exported EAF matches the original per tier");

    let txt = &report.text;
    assert_eq!(p.proj.field_str(txt, "title").unwrap().unwrap(), "Elicitation 01", "title kept");
    let utt_seg = p
        .proj
        .children_by_ref("text", txt, "segment")
        .unwrap()
        .into_iter()
        .find(|s| p.proj.field_str(s, "origin").unwrap().as_deref() == Some("a3"))
        .unwrap();
    assert_eq!(p.proj.field_num(&utt_seg, "start").unwrap(), None, "unaligned slot stays absent, no interpolation");
    assert_eq!(p.proj.field_num(&utt_seg, "end").unwrap(), Some(5000.0), "aligned side kept");
    fs::remove_dir_all(root).ok();
}

#[test]
fn reimport_is_idempotent() {
    let (root, mut p) = temp_project();
    let first = import_eaf(&mut p, SAMPLE, "T").unwrap();
    let exported = export_eaf(&p, &first.text).unwrap();
    let before = entity_counts(&p);

    let again = import_eaf(&mut p, &exported, "T").unwrap();
    assert_eq!(again.text, first.text, "export of a project text resolves to that text");
    assert_eq!((again.tiers_created, again.segments_created), (0, 0), "nothing created from our own export");
    assert_eq!(entity_counts(&p), before, "entity, field and op counts unchanged after re-import of export");

    let twice = import_eaf(&mut p, SAMPLE, "T").unwrap();
    assert_eq!(twice.text, first.text, "same original file resolves to same text");
    assert_eq!(twice.segments_created, 0, "no duplicate segments from the original");
    assert_eq!(entity_counts(&p), before, "counts unchanged after re-import of the original");
    fs::remove_dir_all(root).ok();
}

#[test]
fn import_survives_replay_from_the_log() {
    let (root, mut p) = temp_project();
    let r = import_eaf(&mut p, SAMPLE, "T").unwrap();
    drop(p);
    fs::remove_dir_all(root.join("cache")).unwrap();
    let p2 = Project::open(&root, "prs_Tester").unwrap();
    assert_eq!(canon(&export_eaf(&p2, &r.text).unwrap()), canon(SAMPLE), "export from replayed projection matches");
    fs::remove_dir_all(root).ok();
}

#[test]
fn born_digital_text_exports_and_reimports() {
    let (root_a, mut a) = temp_project();
    let mut t = a.intent("create-tier");
    let utt = t.create(
        "tier",
        "tir",
        SCOPE_CONFIG,
        vec![("name", Value::str("utterance")), ("kind", Value::str("time-aligned"))],
    );
    t.commit().unwrap();
    let txt = a.create_text("Born digital").unwrap();
    a.add_segment(&txt, &utt, 0, Some(0.0), Some(1500.0), "köpekler geldi").unwrap();
    a.add_segment(&txt, &utt, 1, Some(1500.0), Some(2500.0), "Ali & Ayşe <geldi>").unwrap();
    a.add_segment(&txt, &utt, 2, None, None, "untimed").unwrap();

    let exported = export_eaf(&a, &txt).unwrap();
    let (root_b, mut b) = temp_project();
    let r = import_eaf(&mut b, &exported, "fallback").unwrap();
    assert_eq!((r.tiers_created, r.segments_created), (1, 3), "fresh project gets the tier and segments");
    assert_ne!(r.text, txt, "fresh project mints its own text id");

    let rows = |p: &Project, text: &str| {
        let mut v: Vec<(String, String, Option<f64>, Option<f64>)> = p
            .proj
            .children_by_ref("text", text, "segment")
            .unwrap()
            .iter()
            .map(|s| {
                (
                    p.proj.field_str(s, "pos").unwrap().unwrap(),
                    p.proj.field_str(s, "content").unwrap().unwrap(),
                    p.proj.field_num(s, "start").unwrap(),
                    p.proj.field_num(s, "end").unwrap(),
                )
            })
            .collect();
        v.sort_by(|x, y| x.0.cmp(&y.0));
        v
    };
    assert_eq!(rows(&b, &r.text), rows(&a, &txt), "pos, content and times survive");
    assert_eq!(rows(&b, &r.text)[2].2, None, "untimed segment stays untimed");
    assert_eq!(b.proj.field_str(&r.text, "title").unwrap().unwrap(), "Born digital", "title travels in the header");
    assert_eq!(canon(&export_eaf(&b, &r.text).unwrap()), canon(&exported), "second export equals first");
    fs::remove_dir_all(root_a).ok();
    fs::remove_dir_all(root_b).ok();
}

#[test]
fn invalid_eaf_is_rejected_without_writes() {
    let (root, mut p) = temp_project();
    let before = entity_counts(&p);
    for bad in [
        "<a>",
        "<NOT_EAF/>",
        "<ANNOTATION_DOCUMENT><TIER TIER_ID=\"t\" PARENT_REF=\"missing\"/></ANNOTATION_DOCUMENT>",
        "<ANNOTATION_DOCUMENT><TIER TIER_ID=\"t\"><ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID=\"a\" TIME_SLOT_REF1=\"x\" TIME_SLOT_REF2=\"y\"/></ANNOTATION></TIER></ANNOTATION_DOCUMENT>",
    ] {
        assert!(import_eaf(&mut p, bad, "T").is_err(), "must reject {bad}");
    }
    assert_eq!(entity_counts(&p), before, "rejected input leaves the project untouched");
    fs::remove_dir_all(root).ok();
}

#[test]
fn glossing_goes_out_as_interlinear_tiers_and_is_not_read_back_as_segments() {
    use std::collections::BTreeMap;
    use wugs_core::MorphSpec;
    let (root, mut p) = temp_project();
    let r = import_eaf(&mut p, SAMPLE, "sample").unwrap();
    let text = r.text.clone();
    let seg = p
        .proj
        .children_by_ref("text", &text, "segment")
        .unwrap()
        .into_iter()
        .find(|s| p.proj.field_str(s, "content").unwrap().is_some_and(|c| c.split_whitespace().count() >= 2 && c.split_whitespace().next().unwrap().chars().count() > 2))
        .expect("a segment of two words or more");
    let content = p.proj.field_str(&seg, "content").unwrap().unwrap();
    let forms: Vec<&str> = content.split_whitespace().collect();
    let (tokens, _) = p.tokenize(&text, &seg, &forms).unwrap();
    let first: String = forms[0].chars().take(2).collect();
    let rest: String = forms[0].chars().skip(2).collect();
    let spec = |surface: &str, kind: &str, gloss: &str| MorphSpec { surface: surface.into(), morph_type: kind.into(), gloss: Some(gloss.into()), glosses_by_lang: BTreeMap::new(), sense: None };
    p.apply_analysis(&text, &tokens[0], &[spec(&first, "root", "stem"), spec(&rest, "suffix", "PL")]).unwrap();

    let eaf = export_eaf(&p, &text).unwrap();
    let doc = xml::parse(&eaf).unwrap();
    let tiers: Vec<&XmlNode> = doc.children_named("TIER").collect();
    let named = |suffix: &str| tiers.iter().find(|t| t.attr("TIER_ID").is_some_and(|id| id.ends_with(suffix))).copied().unwrap_or_else(|| panic!("no tier ending {suffix}: {eaf}"));
    let values = |t: &XmlNode| -> Vec<String> { t.children_named("ANNOTATION").map(|a| a.children[0].child("ANNOTATION_VALUE").map(|v| v.text.clone()).unwrap_or_default()).collect() };
    let words = named(" words");
    assert_eq!(words.attr("LINGUISTIC_TYPE_REF"), Some("wugs-words"));
    assert_eq!(values(words), forms.iter().map(|f| f.to_string()).collect::<Vec<_>>());
    assert_eq!(values(named(" morphs")), vec![first.clone(), format!("-{rest}")]);
    assert_eq!(values(named(" glosses")), vec!["stem".to_string(), "PL".to_string()]);
    assert!(eaf.contains(r#"LINGUISTIC_TYPE_ID="wugs-glosses""#) && eaf.contains(r#"CONSTRAINTS="Symbolic_Association""#), "{eaf}");

    // Read back, the analysis tiers make nothing: they are the glossing already here.
    let (root2, mut fresh) = temp_project();
    let again = import_eaf(&mut fresh, &eaf, "sample").unwrap();
    assert_eq!(again.analysis_tiers_skipped, 3);
    let plain = import_eaf(&mut temp_project().1, SAMPLE, "sample").unwrap();
    assert_eq!(again.tiers_created, plain.tiers_created, "no tier made from the analysis tiers");
    assert_eq!(again.segments_created, plain.segments_created);
    let into_own = import_eaf(&mut p, &eaf, "sample").unwrap();
    assert_eq!((into_own.tiers_created, into_own.segments_created), (0, 0));
    fs::remove_dir_all(root).ok();
    fs::remove_dir_all(root2).ok();
}

#[test]
fn a_recording_is_named_for_elan_and_the_file_reimports_onto_itself() {
    let (root, mut p) = temp_project();
    let first = import_eaf(&mut p, SAMPLE, "T").unwrap();
    let media = wugs_elan::Media { url: "file:///tmp/story.wav", relative: "./story.wav", mime: "audio/x-wav" };
    let exported = wugs_elan::export_eaf_with_media(&p, &first.text, Some(media)).unwrap();
    let doc = xml::parse(&exported).unwrap();
    let header = doc.child("HEADER").unwrap();
    // The schema wants media descriptors before the properties.
    assert_eq!(header.children.first().map(|c| c.name.as_str()), Some("MEDIA_DESCRIPTOR"));
    let m = header.child("MEDIA_DESCRIPTOR").unwrap();
    assert_eq!((m.attr("MEDIA_URL"), m.attr("RELATIVE_MEDIA_URL"), m.attr("MIME_TYPE")), (Some("file:///tmp/story.wav"), Some("./story.wav"), Some("audio/x-wav")));
    assert_eq!(canon(&exported), canon(&export_eaf(&p, &first.text).unwrap()));
    let before = entity_counts(&p);
    let again = import_eaf(&mut p, &exported, "T").unwrap();
    assert_eq!((again.text, again.segments_created), (first.text, 0));
    assert_eq!(entity_counts(&p), before);
    fs::remove_dir_all(root).ok();
}

#[test]
fn a_tiers_language_goes_in_and_out() {
    // ELAN 4+ writes the language of a tier as LANG_REF, declared once in the header.
    let eaf = SAMPLE.replacen("<TIER ", "<TIER LANG_REF=\"tpi\" ", 1).replacen(
        "<CONSTRAINT",
        "<LANGUAGE LANG_DEF=\"http://cdb.iso.org/lg/CDB-00131624-001\" LANG_ID=\"tpi\" LANG_LABEL=\"Tok Pisin (tpi)\"/>\n    <CONSTRAINT",
        1,
    );
    assert!(eaf.contains("LANG_REF=\"tpi\"") && eaf.contains("<LANGUAGE"), "the fixture took the language");
    let (root, mut p) = temp_project();
    let report = import_eaf(&mut p, &eaf, "T").unwrap();
    let tier = p.proj.entities_of_kind("tier").unwrap().into_iter().find(|t| p.proj.field_text(t, "language").unwrap().is_some()).expect("a tier with its language");
    assert_eq!(p.proj.field_text(&tier, "language").unwrap().as_deref(), Some("tpi"));
    let out = export_eaf(&p, &report.text).unwrap();
    let doc = xml::parse(&out).unwrap();
    assert_eq!(doc.children_named("TIER").filter(|t| t.attr("LANG_REF") == Some("tpi")).count(), 1);
    let lang = doc.children_named("LANGUAGE").next().expect("declared once");
    assert_eq!((lang.attr("LANG_LABEL"), lang.attr("LANG_DEF")), (Some("Tok Pisin (tpi)"), Some("http://cdb.iso.org/lg/CDB-00131624-001")));
    // LANGUAGE comes after the types and before the constraints, as the schema orders them.
    let names: Vec<&str> = doc.children.iter().map(|c| c.name.as_str()).collect();
    let at = |n: &str| names.iter().position(|x| *x == n).unwrap();
    assert!(names.iter().rposition(|x| *x == "LINGUISTIC_TYPE").unwrap() < at("LANGUAGE") && at("LANGUAGE") < at("CONSTRAINT"));
    assert_eq!(canon(&out), canon(&eaf), "and the rest is as before");
    fs::remove_dir_all(root).ok();
}

/// A text made in wugs goes to ELAN, is fixed there and comes back.
#[test]
fn an_export_fixed_in_elan_comes_back_into_its_own_text() {
    let (root, mut p) = temp_project();
    let mut t = p.intent("create-tier");
    // The app's own utterance tier carries a key of wugs's as its origin.
    let utt = t.create("tier", "tir", SCOPE_CONFIG, vec![("name", Value::str("utterance")), ("kind", Value::str("time-aligned")), ("origin", Value::str("wugs:utterance"))]);
    let free = t.create("tier", "tir", SCOPE_CONFIG, vec![("name", Value::str("free")), ("kind", Value::str("symbolic-association")), ("parent", Value::str(&utt))]);
    t.commit().unwrap();
    let txt = p.create_text("Mine").unwrap();
    let a = p.add_segment(&txt, &utt, 0, Some(0.0), Some(1500.0), "köpekler geldi").unwrap().0;
    let b = p.add_segment(&txt, &utt, 1, Some(1500.0), Some(2500.0), "Ali geldi").unwrap().0;
    let c = p.add_segment(&txt, &utt, 2, Some(2600.0), Some(3000.0), "evet").unwrap().0;
    let tr = p.add_translation(&txt, &free, &a, 3, "the dogs came").unwrap().0;

    let out = export_eaf(&p, &txt).unwrap();
    assert!(out.contains("TIER_ID=\"utterance\"") && !out.contains("wugs:utterance"), "{out}");
    let before = entity_counts(&p);
    let r = import_eaf(&mut p, &out, "T").unwrap();
    assert_eq!((r.text.as_str(), r.tiers_created, r.segments_created, r.segments_updated, r.segments_skipped), (txt.as_str(), 0, 0, 0, 4));
    assert_eq!(entity_counts(&p), before, "an unchanged file writes nothing");

    // In ELAN: a boundary moved, a translation reworded, one annotation deleted, one added.
    let edited = out
        .replace("TIME_VALUE=\"2500\"", "TIME_VALUE=\"2450\"")
        .replace(">the dogs came<", ">the dogs arrived<")
        .replace(">evet<", ">evet!<");
    let added = edited.replacen("</TIME_ORDER>", "<TIME_SLOT TIME_SLOT_ID=\"ts90\" TIME_VALUE=\"3100\"/><TIME_SLOT TIME_SLOT_ID=\"ts91\" TIME_VALUE=\"3300\"/></TIME_ORDER>", 1);
    let at = added.find("TIER_ID=\"utterance\"").and_then(|i| added[i..].find("</TIER>").map(|j| i + j)).unwrap();
    let added = format!("{}<ANNOTATION><ALIGNABLE_ANNOTATION ANNOTATION_ID=\"a90\" TIME_SLOT_REF1=\"ts90\" TIME_SLOT_REF2=\"ts91\"><ANNOTATION_VALUE>hayır</ANNOTATION_VALUE></ALIGNABLE_ANNOTATION></ANNOTATION>{}", &added[..at], &added[at..]);
    // Meanwhile here: the third one was changed too.
    p.edit_content(&txt, &c, "evet, evet").unwrap();
    let r = import_eaf(&mut p, &added, "T").unwrap();
    assert_eq!((r.segments_updated, r.segments_created, r.tiers_created, r.segments_differ.clone()), (2, 1, 0, vec!["evet, evet".to_string()]));
    let say = |p: &Project, s: &str| (p.proj.field_num(s, "end").unwrap(), p.proj.field_str(s, "content").unwrap().unwrap());
    assert_eq!((say(&p, &a), say(&p, &b), say(&p, &tr), say(&p, &c)), ((Some(1500.0), "köpekler geldi".into()), (Some(2450.0), "Ali geldi".into()), (None, "the dogs arrived".into()), (Some(3000.0), "evet, evet".into())));
    let r = import_eaf(&mut p, &added, "T").unwrap();
    assert_eq!((r.segments_updated, r.segments_created), (0, 0), "the same file again changes nothing");

    // The same file, worked on further in ELAN, comes back again and again.
    let more = added.replace("TIME_VALUE=\"2450\"", "TIME_VALUE=\"2400\"").replace(">hayır<", ">hayır hayır<");
    let r = import_eaf(&mut p, &more, "T").unwrap();
    assert_eq!((r.segments_updated, r.segments_created, r.segments_missing), (2, 0, 0));
    assert_eq!(say(&p, &b).0, Some(2400.0));

    // One gone from the file stays here and is counted.
    let i = more.find(">evet!<").and_then(|k| more[..k].rfind("<ANNOTATION>")).unwrap();
    let j = more[i..].find("</ANNOTATION>").unwrap() + i + "</ANNOTATION>".len();
    let fewer = format!("{}{}", &more[..i], &more[j..]);
    let r = import_eaf(&mut p, &fewer, "T").unwrap();
    assert_eq!((r.segments_missing, r.segments_updated), (1, 0));
    assert!(!p.proj.is_tombstoned(&c).unwrap());

    // The log alone says the same.
    drop(p);
    fs::remove_dir_all(root.join("cache")).unwrap();
    let p = Project::open(&root, "prs_Tester").unwrap();
    assert_eq!((say(&p, &b), say(&p, &tr).1), ((Some(2400.0), "Ali geldi".into()), "the dogs arrived".into()));
    fs::remove_dir_all(root).ok();
}

/// Exports made before they named their segments, and ones whose properties a tool dropped.
#[test]
fn an_older_export_is_matched_by_time_and_a_deleted_text_takes_nothing_back() {
    let (root, mut p) = temp_project();
    let mut t = p.intent("create-tier");
    let utt = t.create("tier", "tir", SCOPE_CONFIG, vec![("name", Value::str("utterance")), ("kind", Value::str("time-aligned")), ("origin", Value::str("wugs:utterance"))]);
    let free = t.create("tier", "tir", SCOPE_CONFIG, vec![("name", Value::str("free")), ("kind", Value::str("symbolic-association")), ("parent", Value::str(&utt))]);
    t.commit().unwrap();
    let txt = p.create_text("Mine").unwrap();
    let a = p.add_segment(&txt, &utt, 0, Some(0.0), Some(1500.0), "bir").unwrap().0;
    p.add_segment(&txt, &utt, 1, Some(1500.0), Some(2500.0), "iki").unwrap();
    p.add_translation(&txt, &free, &a, 3, "one").unwrap();
    let out = export_eaf(&p, &txt).unwrap();
    let i = out.find("<PROPERTY NAME=\"wugs.segments\">").unwrap();
    let j = out[i..].find("</PROPERTY>").unwrap() + i + "</PROPERTY>".len();
    let old = format!("{}{}", &out[..i], &out[j..]).replace("TIER_ID=\"utterance\"", "TIER_ID=\"wugs:utterance\"").replace("PARENT_REF=\"utterance\"", "PARENT_REF=\"wugs:utterance\"");
    let before = entity_counts(&p);
    // One reworded: there is no telling which side changed, so ours stays.
    let r = import_eaf(&mut p, &old.replace(">iki<", ">İki<"), "T").unwrap();
    assert_eq!((r.tiers_created, r.segments_created, r.segments_updated, r.segments_differ), (0, 0, 0, vec!["iki".to_string()]));
    assert_eq!(entity_counts(&p), before);

    p.delete_texts(&[txt.clone()]).unwrap();
    let r = import_eaf(&mut p, &out, "T").unwrap();
    assert!(r.text_created && r.text != txt);
    assert_eq!(r.segments_created, 3);
    let again = import_eaf(&mut p, &out, "T").unwrap();
    assert_eq!((again.text == r.text, again.segments_created), (true, 0));
    fs::remove_dir_all(root).ok();
}
