//! Import -> export -> diff harness for LIFT and FlexText (PRD-TONGUES.md §5).

use std::fs;
use std::path::PathBuf;

use wugs_core::Project;
use wugs_flex::{export_flextext, export_lift, import_flextext, import_lift};
use wugs_xml::{self as xml, XmlNode};

const LIFT: &str = include_str!("fixtures/sample.lift");
const FLEXTEXT: &str = include_str!("fixtures/sample.flextext");

fn temp_project() -> (PathBuf, Project) {
    let root = std::env::temp_dir().join(format!("wugs-flex-test-{}", wugs_model::ulid()));
    let p = Project::open(&root, "prs_Tester").unwrap();
    (root, p)
}

fn counts(p: &Project) -> (i64, i64, i64) {
    (
        p.proj.count("entities").unwrap(),
        p.proj.count("fields").unwrap(),
        p.proj.count("ops_applied").unwrap(),
    )
}

type Multi = Vec<(String, String)>;

fn attr(n: &XmlNode, k: &str) -> Option<String> {
    n.attr(k).map(str::to_string)
}

/// A GUID wugs derived on export for an entity that had none (version
/// nibble 8, variant a). Real FLEx guids are random (version 4).
fn is_derived_guid(g: &str) -> bool {
    g.len() == 36 && &g[14..15] == "8" && &g[19..20] == "a"
}

/// All attributes, sorted, minus derived guids, so "no guid in the source"
/// and "guid derived on export" compare equal.
fn attrs(n: &XmlNode) -> Vec<(String, String)> {
    let mut a: Vec<(String, String)> = n
        .attrs
        .iter()
        .filter(|(k, v)| !(k == "guid" && is_derived_guid(v)))
        .cloned()
        .collect();
    a.sort();
    a
}

fn forms(n: Option<&XmlNode>) -> Multi {
    n.map(|n| {
        n.children_named("form")
            .map(|f| (attr(f, "lang").unwrap(), f.child("text").unwrap().deep_text()))
            .collect()
    })
    .unwrap_or_default()
}

/// The LIFT content wugs carries, read straight from the XML.
#[derive(Debug, PartialEq)]
struct CanonEntry {
    id: String,
    attrs: Vec<(String, String)>,
    lexical_unit: Multi,
    citation: Multi,
    senses: Vec<(Vec<(String, String)>, Option<String>, Multi, Multi, Vec<CanonExample>)>,
    variants: Vec<(Vec<(String, String)>, Multi)>,
    pronunciations: Vec<(Vec<(String, String)>, Multi, Vec<Vec<(String, String)>>)>,
    /// Each `<relation>`'s attributes, the entry's then each sense's (sense id, attributes).
    relations: Vec<(String, Vec<(String, String)>)>,
}

/// An example: attributes, its forms, and each translation's type and forms.
#[derive(Debug, PartialEq)]
struct CanonExample(Vec<(String, String)>, Multi, Vec<(Option<String>, Multi)>);

fn canon_lift(s: &str) -> Vec<CanonEntry> {
    let root = xml::parse(s).unwrap();
    let mut v: Vec<CanonEntry> = root
        .children_named("entry")
        .map(|e| CanonEntry {
            id: attr(e, "id").unwrap(),
            attrs: attrs(e),
            lexical_unit: forms(e.child("lexical-unit")),
            citation: forms(e.child("citation")),
            senses: e
                .children_named("sense")
                .map(|s| {
                    (
                        attrs(s),
                        s.child("grammatical-info").and_then(|g| attr(g, "value")),
                        s.children_named("gloss")
                            .map(|g| (attr(g, "lang").unwrap(), g.child("text").unwrap().deep_text()))
                            .collect(),
                        forms(s.child("definition")),
                        s.children_named("example")
                            .map(|x| CanonExample(attrs(x), forms(Some(x)), x.children_named("translation").map(|t| (attr(t, "type"), forms(Some(t)))).collect()))
                            .collect(),
                    )
                })
                .collect(),
            variants: e.children_named("variant").map(|v| (attrs(v), forms(Some(v)))).collect(),
            pronunciations: e.children_named("pronunciation").map(|x| (attrs(x), forms(Some(x)), x.children_named("media").map(attrs).collect())).collect(),
            relations: {
                let mut r: Vec<(String, Vec<(String, String)>)> = e.children_named("relation").map(|x| (String::new(), attrs(x))).collect();
                for s in e.children_named("sense") {
                    r.extend(s.children_named("relation").map(|x| (attr(s, "id").unwrap_or_default(), attrs(x))));
                }
                r.sort();
                r
            },
        })
        .collect();
    v.sort_by(|a, b| a.id.cmp(&b.id));
    v
}

type Items = Vec<(String, String, String)>;

fn items(n: &XmlNode) -> Items {
    n.children_named("item")
        .map(|i| (attr(i, "type").unwrap(), attr(i, "lang").unwrap_or_default(), i.deep_text()))
        .collect()
}

#[derive(Debug, PartialEq)]
struct CanonMorph(Vec<(String, String)>, Items);
#[derive(Debug, PartialEq)]
struct CanonWord(Vec<(String, String)>, Items, Vec<CanonMorph>);
#[derive(Debug, PartialEq)]
struct CanonPhrase(Vec<(String, String)>, Items, Vec<CanonWord>);
#[derive(Debug, PartialEq)]
struct CanonText {
    attrs: Vec<(String, String)>,
    items: Items,
    media: Option<String>,
    paragraphs: Vec<(Vec<(String, String)>, Vec<CanonPhrase>)>,
    languages: Vec<Vec<(String, String)>>,
}

fn canon_flextext(s: &str) -> Vec<CanonText> {
    let root = xml::parse(s).unwrap();
    root.children_named("interlinear-text")
        .map(|it| {
            let mut languages: Vec<Vec<(String, String)>> = it
                .child("languages")
                .map(|l| {
                    l.children_named("language")
                        .map(|x| {
                            let mut a = x.attrs.clone();
                            a.sort();
                            a
                        })
                        .collect()
                })
                .unwrap_or_default();
            languages.sort();
            CanonText {
                attrs: attrs(it),
                items: items(it),
                media: it.child("media-files").map(|m| xml::XmlNode { tail: String::new(), ..m.clone() }.to_xml()),
                languages,
                paragraphs: it
                    .child("paragraphs")
                    .unwrap()
                    .children_named("paragraph")
                    .map(|p| {
                        (
                            attrs(p),
                            p.child("phrases")
                                .unwrap()
                                .children_named("phrase")
                                .map(|ph| {
                                    CanonPhrase(
                                        attrs(ph),
                                        items(ph),
                                        ph.child("words")
                                            .map(|ws| {
                                                ws.children_named("word")
                                                    .map(|w| {
                                                        CanonWord(
                                                            attrs(w),
                                                            items(w),
                                                            w.child("morphemes")
                                                                .map(|ms| {
                                                                    ms.children_named("morph")
                                                                        .map(|m| CanonMorph(attrs(m), items(m)))
                                                                        .collect()
                                                                })
                                                                .unwrap_or_default(),
                                                        )
                                                    })
                                                    .collect()
                                            })
                                            .unwrap_or_default(),
                                    )
                                })
                                .collect(),
                        )
                    })
                    .collect(),
            }
        })
        .collect()
}

#[test]
fn fixtures_read_as_intended() {
    let lift = canon_lift(LIFT);
    assert_eq!(lift.len(), 6, "six entries");
    let kopek = lift.iter().find(|e| e.id == "köpek_6f1a").unwrap();
    assert_eq!(kopek.lexical_unit.len(), 2, "two writing systems on the lemma");
    assert_eq!(kopek.senses[0].3[0].1, "a domesticated Canis animal", "span text read in order");
    let ft = canon_flextext(FLEXTEXT);
    assert_eq!(ft[0].paragraphs.len(), 2, "two paragraphs");
    assert_eq!(ft[0].paragraphs[0].1[0].2.len(), 3, "first phrase has two words and punctuation");
    assert!(ft[0].media.is_some(), "media-files present");
}

#[test]
fn lift_round_trip_is_semantically_identical() {
    let (root, mut p) = temp_project();
    let r = import_lift(&mut p, LIFT).unwrap();
    assert_eq!((r.entries_created, r.senses_created, r.variants_created, r.examples_created, r.pronunciations_created), (6, 7, 1, 2, 2), "everything imported once");
    assert_eq!(r.relations_created, 2, "the Compare pair FLEx lists on both ends is one relation, plus Calendar");
    assert_eq!(canon_lift(&export_lift(&p).unwrap()), canon_lift(LIFT), "exported LIFT matches the original");
    // Examples arrive as the sense's examples, editable like any.
    let exm = p.proj.entities_of_kind("example").unwrap();
    let sense = p.proj.field_str(&exm[0], "sense").unwrap().unwrap();
    let ex = p.examples(&sense).unwrap();
    assert_eq!((ex[0].sentence.as_str(), ex[0].translation.as_str(), ex[0].reference.as_deref()), ("Köpek havladı.", "The dog barked.", Some("Notebook 2, p. 14")));
    p.set_example_text(&ex[0].id, "translation", "The dog was barking.").unwrap();
    p.add_example(&sense, "Köpek koştu.", "The dog ran.", None, None).unwrap();
    let out = canon_lift(&export_lift(&p).unwrap());
    let kopek = &out.iter().find(|e| e.id == "köpek_6f1a").unwrap().senses[0].4;
    assert_eq!(kopek[0].2, vec![(Some("Free translation".to_string()), vec![("en".to_string(), "The dog was barking.".to_string()), ("de".to_string(), "Der Hund bellte.".to_string())])], "the edit replaces the first translation, the others stay");
    assert_eq!(kopek[2].1, vec![("tr".to_string(), "Köpek koştu.".to_string())], "a new example is written in the entry's language");
    assert_eq!(kopek[2].2, vec![(None, vec![("en".to_string(), "The dog ran.".to_string())])]);
    // Pronunciations arrive as the entry's, their media file names kept for the way back.
    let lex = p.proj.field_str(&sense, "lexeme").unwrap().unwrap();
    let said = p.pronunciations(&lex).unwrap();
    assert_eq!(said.iter().map(|x| x.form.as_str()).collect::<Vec<_>>(), ["cœˈpec", ""]);
    p.set_pronunciation_form(&said[1].id, "cœˈpek").unwrap();
    let gel_id = p.proj.entities_of_kind("lexeme").unwrap().into_iter().find(|l| p.proj.field_str(l, "lemma").unwrap().as_deref() == Some("gel")).unwrap();
    p.add_pronunciation(&gel_id, "ɟel", None).unwrap();
    let out = canon_lift(&export_lift(&p).unwrap());
    let kopek = &out.iter().find(|e| e.id == "köpek_6f1a").unwrap().pronunciations;
    assert_eq!(kopek[1].1, vec![("tr-fonipa".to_string(), "cœˈpek".to_string())], "a form typed into a media-only pronunciation");
    assert_eq!(kopek[1].2, vec![vec![("href".to_string(), "köpek-2.wav".to_string())]], "its media kept");
    let gel = &out.iter().find(|e| e.id == "gel_8c3d").unwrap().pronunciations;
    assert_eq!(gel[0].1, vec![("tr-fonipa".to_string(), "ɟel".to_string())]);
    // Relations read from both ends, and one added in wugs goes out under its entry.
    let yuz1 = p.proj.entities_of_kind("lexeme").unwrap().into_iter().find(|l| p.proj.field_str(l, "x.lift.id").unwrap().as_deref() == Some("yüz_1")).unwrap();
    let yuz2 = p.relations(&yuz1).unwrap()[0].other.clone();
    assert_eq!(p.relations(&yuz2).unwrap()[0].relation, "compare");
    p.add_relation(&yuz1, "antonym", &gel_id).unwrap();
    let out = canon_lift(&export_lift(&p).unwrap());
    let y = &out.iter().find(|e| e.id == "yüz_1").unwrap().relations;
    assert!(y.iter().any(|(_, a)| a.contains(&("type".to_string(), "Antonym".to_string())) && a.contains(&("ref".to_string(), "gel_8c3d".to_string()))), "{y:?}");
    let g = &out.iter().find(|e| e.id == "gel_8c3d").unwrap().relations;
    assert!(g.iter().any(|(_, a)| a.contains(&("ref".to_string(), "yüz_1".to_string()))), "the antonym is written on its other end too: {g:?}");
    fs::remove_dir_all(root).ok();
}

#[test]
fn lift_report_names_what_is_not_carried() {
    let (root, mut p) = temp_project();
    let r = import_lift(&mut p, LIFT).unwrap();
    assert_eq!(r.spans_flattened, 1, "one span flattened");
    let nc = &r.not_carried.0;
    assert_eq!(nc.get("example/note"), None, "an example's note is kept: {nc:?}");
    assert_eq!(r.kept.0.get("example/note"), Some(&1), "{:?}", r.kept.0);
    assert_eq!(nc.get("entry/note"), None, "an entry's note is carried: {nc:?}");
    assert_eq!(r.notes, 1);
    assert_eq!(nc.get("header"), Some(&1), "header counted: {nc:?}");
    assert_eq!(nc.get("form/annotation"), Some(&1), "form annotation counted: {nc:?}");
    assert_eq!(r.not_carried.total(), 2, "nothing else dropped: {nc:?}");
    fs::remove_dir_all(root).ok();
}

#[test]
fn lift_notes_come_in_and_go_back_out_with_edits() {
    let (root, mut p) = temp_project();
    import_lift(&mut p, LIFT).unwrap();
    let lexemes = p.proj.entities_of_kind("lexeme").unwrap();
    let yuz2 = lexemes.iter().find(|l| p.proj.field_str(l, "x.lift.id").unwrap().as_deref() == Some("yüz_2")).unwrap().clone();
    assert_eq!(p.proj.field_str(&yuz2, "notes").unwrap().as_deref(), Some("homograph of yüz 'face'"));
    let flat = |x: &str| x.lines().map(str::trim).collect::<String>();
    let out = flat(&export_lift(&p).unwrap());
    assert!(out.contains("<note><form lang=\"en\"><text>homograph of yüz 'face'</text></form></note>") || out.contains("<note><form lang=\"en\"><text>homograph of yüz &apos;face&apos;</text></form></note>"), "{out}");

    // Edited in wugs, the note goes out as it reads now; a sense note typed in wugs goes out too.
    p.set_lexeme_notes(&yuz2, "not the same word as yüz 'face'").unwrap();
    let sense = p.proj.ordered_children("lexeme", &yuz2, "sense").unwrap()[0].clone();
    p.set_sense_text(&sense, "notes", "ask about the causative").unwrap();
    let out = flat(&export_lift(&p).unwrap());
    assert!(!out.contains("homograph of"), "{out}");
    assert!(out.contains("not the same word as yüz"), "{out}");
    assert!(out.contains("<note><form lang=\"en\"><text>ask about the causative</text></form></note>"), "{out}");

    // Cleared, it is left out; and the export reads back unchanged.
    p.set_lexeme_notes(&yuz2, "").unwrap();
    let out = export_lift(&p).unwrap();
    assert!(!out.contains("not the same word"), "{out}");
    let (root2, mut q) = temp_project();
    let r = import_lift(&mut q, &out).unwrap();
    assert_eq!(r.notes, 1, "the sense's note");
    assert_eq!(export_lift(&q).unwrap(), out);
    fs::remove_dir_all(root).ok();
    fs::remove_dir_all(root2).ok();
}

#[test]
fn lift_reimport_is_idempotent() {
    let (root, mut p) = temp_project();
    import_lift(&mut p, LIFT).unwrap();
    let before = counts(&p);
    let again = import_lift(&mut p, LIFT).unwrap();
    assert_eq!((again.entries_created, again.entries_skipped), (0, 6), "original re-import creates nothing");
    let exported = export_lift(&p).unwrap();
    let own = import_lift(&mut p, &exported).unwrap();
    assert_eq!(own.entries_created, 0, "own export re-import creates nothing");
    assert_eq!(counts(&p), before, "entity, field and op counts unchanged");
    fs::remove_dir_all(root).ok();
}

#[test]
fn flextext_round_trip_is_semantically_identical() {
    let (root, mut p) = temp_project();
    import_lift(&mut p, LIFT).unwrap();
    let r = import_flextext(&mut p, FLEXTEXT, "fallback").unwrap();
    assert_eq!(
        (r.texts_created, r.phrases_created, r.tokens_created, r.morphs_created),
        (1, 3, 7, 7),
        "everything imported once"
    );
    let txt = &r.texts[0];
    assert_eq!(p.proj.field_str(txt, "title").unwrap().unwrap(), "Dogs came", "title from the title item");
    assert_eq!(
        canon_flextext(&export_flextext(&p, txt).unwrap()),
        canon_flextext(FLEXTEXT),
        "exported FlexText matches the original"
    );
    assert_eq!(r.findings, 0, "imported glossing passes the validators");
    fs::remove_dir_all(root).ok();
}

#[test]
fn morphs_link_to_the_unique_matching_sense() {
    let (root, mut p) = temp_project();
    import_lift(&mut p, LIFT).unwrap();
    let r = import_flextext(&mut p, FLEXTEXT, "T").unwrap();
    assert_eq!((r.senses_linked, r.links_ambiguous, r.links_unmatched), (7, 0, 0), "all seven glossed morphs link");
    let yuz = p
        .proj
        .children_by_ref("text", &r.texts[0], "segment")
        .unwrap()
        .into_iter()
        .flat_map(|s| p.proj.children_by_ref("segment", &s, "token").unwrap())
        .flat_map(|t| p.proj.children_by_ref("token", &t, "morph").unwrap())
        .find(|m| p.proj.field_str(m, "surface").unwrap().as_deref() == Some("yüz"))
        .unwrap();
    let sense = p.proj.field_str(&yuz, "sense").unwrap().unwrap();
    assert_eq!(
        p.proj.field_str(&sense, "origin").unwrap().as_deref(),
        Some("yüz2_s1"),
        "homograph resolved by gloss: yüz 'hundred', not yüz 'face'"
    );

    let (root2, mut bare) = temp_project();
    let r2 = import_flextext(&mut bare, FLEXTEXT, "T").unwrap();
    assert_eq!((r2.senses_linked, r2.links_unmatched), (0, 7), "no lexicon, no links, nothing invented");
    fs::remove_dir_all(root).ok();
    fs::remove_dir_all(root2).ok();
}

#[test]
fn flextext_reimport_and_replay() {
    let (root, mut p) = temp_project();
    let first = import_flextext(&mut p, FLEXTEXT, "T").unwrap();
    let before = counts(&p);
    let again = import_flextext(&mut p, FLEXTEXT, "T").unwrap();
    assert_eq!(again.texts, first.texts, "same file resolves to the same text");
    assert_eq!((again.phrases_created, again.phrases_skipped), (0, 3), "no duplicate phrases");
    let exported = export_flextext(&p, &first.texts[0]).unwrap();
    let own = import_flextext(&mut p, &exported, "T").unwrap();
    assert_eq!(own.texts, first.texts, "own export resolves to the same text");
    assert_eq!(counts(&p), before, "counts unchanged after both re-imports");

    drop(p);
    fs::remove_dir_all(root.join("cache")).unwrap();
    let p2 = Project::open(&root, "prs_Tester").unwrap();
    assert_eq!(
        canon_flextext(&export_flextext(&p2, &first.texts[0]).unwrap()),
        canon_flextext(FLEXTEXT),
        "export from the replayed projection matches"
    );
    fs::remove_dir_all(root).ok();
}

#[test]
fn edits_made_in_wugs_reach_the_export() {
    let (root, mut p) = temp_project();
    let r = import_flextext(&mut p, FLEXTEXT, "T").unwrap();
    let txt = r.texts[0].clone();
    let morph = p
        .proj
        .children_by_ref("text", &txt, "segment")
        .unwrap()
        .into_iter()
        .flat_map(|s| p.proj.children_by_ref("segment", &s, "token").unwrap())
        .flat_map(|t| p.proj.children_by_ref("token", &t, "morph").unwrap())
        .find(|m| p.proj.field_str(m, "gloss").unwrap().as_deref() == Some("PST"))
        .unwrap();
    p.set_gloss(&txt, &morph, "PFV", None).unwrap();
    let out = export_flextext(&p, &txt).unwrap();
    assert!(out.contains(">PFV</item>") && !out.contains(">PST</item>"), "edited gloss replaces the imported one");
    fs::remove_dir_all(root).ok();
}

#[test]
fn invalid_input_is_rejected_without_writes() {
    let (root, mut p) = temp_project();
    let before = counts(&p);
    for bad in [
        "<lift>",
        "<notlift/>",
        "<lift><entry/></lift>",
        "<lift><entry id=\"a\"><lexical-unit/></entry></lift>",
        "<lift><entry id=\"a\" order=\"x\"><lexical-unit><form lang=\"tr\"><text>a</text></form></lexical-unit></entry></lift>",
        "<lift><entry id=\"a\"><lexical-unit><form lang=\"tr\"><text>a</text></form></lexical-unit></entry><entry id=\"a\"><lexical-unit><form lang=\"tr\"><text>a</text></form></lexical-unit></entry></lift>",
    ] {
        assert!(import_lift(&mut p, bad).is_err(), "must reject LIFT {bad}");
    }
    for bad in [
        "<document>",
        "<interlinear-text/>",
        "<document><interlinear-text><paragraphs><paragraph><phrases><phrase begin-time-offset=\"soon\"/></phrases></paragraph></paragraphs></interlinear-text></document>",
        "<document><interlinear-text><item lang=\"en\">no type</item></interlinear-text></document>",
        "<document><interlinear-text guid=\"g\"><paragraphs><paragraph><phrases><phrase guid=\"g\"/></phrases></paragraph></paragraphs></interlinear-text></document>",
    ] {
        assert!(import_flextext(&mut p, bad, "T").is_err(), "must reject FlexText {bad}");
    }
    assert_eq!(counts(&p), before, "rejected input leaves the project untouched");
    fs::remove_dir_all(root).ok();
}

#[test]
fn every_import_txn_stays_in_one_scope() {
    let (root, mut p) = temp_project();
    import_lift(&mut p, LIFT).unwrap();
    import_flextext(&mut p, FLEXTEXT, "T").unwrap();
    let mut scopes: std::collections::HashMap<String, std::collections::HashSet<String>> = Default::default();
    for op in p.log.read_all().unwrap().ops {
        scopes.entry(op.txn).or_default().insert(op.scope);
    }
    assert!(scopes.len() > 3, "several txns written");
    for (txn, s) in &scopes {
        assert_eq!(s.len(), 1, "txn {txn} spans scopes {s:?}, which scope-filtered sync would split");
    }
    fs::remove_dir_all(root).ok();
}

fn morphs_of(p: &Project, text: &str) -> Vec<String> {
    p.proj
        .children_by_ref("text", text, "segment")
        .unwrap()
        .into_iter()
        .flat_map(|s| p.proj.children_by_ref("segment", &s, "token").unwrap())
        .flat_map(|t| p.proj.children_by_ref("token", &t, "morph").unwrap())
        .collect()
}

#[test]
fn repeated_analysis_guids_import() {
    let (root, mut p) = temp_project();
    let r = import_flextext(&mut p, FLEXTEXT, "T").unwrap();
    let kopek = morphs_of(&p, &r.texts[0])
        .into_iter()
        .filter(|m| p.proj.field_str(m, "surface").unwrap().as_deref() == Some("köpek"))
        .count();
    assert_eq!(kopek, 2, "the same analysis guid used twice gives two morph occurrences");
    fs::remove_dir_all(root).ok();
}

#[test]
fn guidless_file_and_born_digital_text_reimport_onto_themselves() {
    let (root, mut p) = temp_project();
    let stripped: String = FLEXTEXT
        .lines()
        .map(|l| match l.find(" guid=\"") {
            Some(i) => {
                let end = l[i + 7..].find('"').unwrap() + i + 8;
                format!("{}{}", &l[..i], &l[end..])
            }
            None => l.to_string(),
        })
        .collect::<Vec<_>>()
        .join("\n");
    assert!(!stripped.contains("guid=\"c0de"), "fixture stripped of guids");
    let first = import_flextext(&mut p, &stripped, "T").unwrap();
    let before = counts(&p);
    let exported = export_flextext(&p, &first.texts[0]).unwrap();
    let again = import_flextext(&mut p, &exported, "T").unwrap();
    assert_eq!(again.texts, first.texts, "export of a guid-less import resolves to the same text");
    assert_eq!(again.phrases_created, 0, "no duplicate phrases");
    assert_eq!(counts(&p), before, "counts unchanged");

    let mut t = p.intent("create-tier");
    let tier = t.create("tier", "tir", wugs_core::SCOPE_CONFIG, vec![("name", wugs_model::Value::str("utt"))]);
    t.commit().unwrap();
    let txt = p.create_text("Born digital").unwrap();
    p.add_segment(&txt, &tier, 0, Some(0.0), Some(900.0), "köpekler geldi").unwrap();
    let before = counts(&p);
    let born = export_flextext(&p, &txt).unwrap();
    let r = import_flextext(&mut p, &born, "T").unwrap();
    assert_eq!((r.texts.clone(), r.phrases_created), (vec![txt], 0), "born-digital export resolves to itself");
    assert_eq!(counts(&p), before, "counts unchanged");
    fs::remove_dir_all(root).ok();
}

#[test]
fn type_changes_and_cleared_values_reach_the_export() {
    let (root, mut p) = temp_project();
    let r = import_flextext(&mut p, FLEXTEXT, "T").unwrap();
    let txt = r.texts[0].clone();
    let di = morphs_of(&p, &txt)
        .into_iter()
        .find(|m| p.proj.field_str(m, "surface").unwrap().as_deref() == Some("-di"))
        .unwrap();
    let mut t = p.intent("edit-morph");
    t.set("morph", &di, &txt, "type", wugs_model::Value::str("clitic")).unwrap();
    t.commit().unwrap();
    p.set_gloss(&txt, &di, "", None).unwrap();
    let free = p
        .proj
        .children_by_ref("text", &txt, "segment")
        .unwrap()
        .into_iter()
        .find(|s| p.proj.field_str(s, "content").unwrap().as_deref() == Some("a hundred; Ali & Ayşe"))
        .unwrap();
    let mut t = p.intent("delete-translation");
    t.delete("segment", &free, &txt);
    t.commit().unwrap();

    let out = export_flextext(&p, &txt).unwrap();
    assert!(out.contains("type=\"clitic\""), "edited morph type exported");
    assert!(!out.contains(">PST</item>"), "cleared gloss not resurrected from stored items");
    assert!(!out.contains("a hundred; Ali"), "deleted free translation not resurrected");
    assert!(out.contains("Die Hunde kamen."), "untouched items stay");
    fs::remove_dir_all(root).ok();
}

#[test]
fn reanalysing_an_imported_word_keeps_its_flex_identity() {
    let (root, mut p) = temp_project();
    import_lift(&mut p, LIFT).unwrap();
    let txt = import_flextext(&mut p, FLEXTEXT, "T").unwrap().texts[0].clone();
    let word = p
        .proj
        .children_by_ref("text", &txt, "segment")
        .unwrap()
        .into_iter()
        .flat_map(|s| p.proj.members(&s).unwrap())
        .find(|t| p.proj.field_str(t, "x.flex.guid").unwrap().as_deref() == Some("c0de0001-0000-4000-8000-0000000000w1"))
        .unwrap();
    let morphs = p.proj.members(&word).unwrap();
    let before: Vec<_> = morphs.iter().map(|m| p.proj.fields_of(m).unwrap()).collect();
    let mut specs: Vec<wugs_core::MorphSpec> = morphs.iter().map(|m| p.morph_spec(m).unwrap()).collect();
    specs[1].gloss = Some("PL.NOM".into());

    let (ids, _) = p.apply_analysis(&txt, &word, &specs).unwrap();
    assert_eq!(ids, morphs, "the same morphs, re-glossed in place");
    for (m, had) in morphs.iter().zip(&before) {
        for (field, value) in had.iter().filter(|(f, _)| f.starts_with("x.flex.") || f == "form" || f == "sense") {
            assert_eq!(p.proj.field(m, field).unwrap().map(|(v, _)| v).as_ref(), Some(value), "{m}.{field} kept");
        }
    }
    let out = export_flextext(&p, &txt).unwrap();
    assert!(out.contains("guid=\"c0de0001-0000-4000-8000-0000000000m1\"") && out.contains("guid=\"c0de0001-0000-4000-8000-0000000000m2\""), "morph guids survive to the export");
    assert!(out.contains(">PL.NOM</item>"), "the new gloss is exported");
    fs::remove_dir_all(root).ok();
}

#[test]
fn an_allomorph_added_in_wugs_goes_out_as_a_variant() {
    let (root, mut p) = temp_project();
    let ((lex, _), _) = p.add_lexeme("-ler", "PL").unwrap();
    p.add_allomorph(&lex, "-lar").unwrap();
    let out = export_lift(&p).unwrap();
    let doc = xml::parse(&out).unwrap();
    let entry = doc.children_named("entry").next().unwrap();
    let variants: Vec<Multi> = entry.children_named("variant").map(|v| forms(Some(v))).collect();
    assert_eq!(variants.len(), 1, "{out}");
    assert!(format!("{variants:?}").contains("-lar"), "{out}");
    // Read back, it is an other form of the same entry.
    let (root2, mut q) = temp_project();
    import_lift(&mut q, &out).unwrap();
    let lex2 = q.proj.entities_of_kind("lexeme").unwrap()[0].clone();
    assert_eq!(q.allomorphs(&lex2).unwrap().iter().map(|(_, f)| f.as_str()).collect::<Vec<_>>(), ["-lar"]);
    fs::remove_dir_all(root).ok();
    fs::remove_dir_all(root2).ok();
}

#[test]
fn flextext_notes_become_notes_and_go_back_out() {
    let (root, mut p) = temp_project();
    let r = import_flextext(&mut p, FLEXTEXT, "T").unwrap();
    let txt = r.texts[0].clone();
    let seg = p.proj.ordered_children("text", &txt, "segment").unwrap().into_iter().find(|s| !p.segment_notes(s).unwrap().is_empty()).expect("the note became a note");
    let notes = p.segment_notes(&seg).unwrap();
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].1, "Said quickly; check the vowel of \"came\".");
    // Unchanged, it goes out as it came (the round trip test checks the rest).
    let out = export_flextext(&p, &txt).unwrap();
    assert_eq!(out.matches("type=\"note\"").count(), 1, "{out}");
    assert!(out.contains("check the vowel of"));
    // Edited and added in wugs, the export follows.
    p.set_note(&txt, &notes[0].0, "Said quickly.").unwrap();
    p.add_segment_note(&txt, &seg, "Second take is clearer.").unwrap();
    let out = export_flextext(&p, &txt).unwrap();
    assert!(out.contains("<item type=\"note\" lang=\"en\">Said quickly.</item>") && out.contains("<item type=\"note\" lang=\"en\">Second take is clearer.</item>"), "{out}");
    assert!(!out.contains("check the vowel"));
    for (id, _) in p.segment_notes(&seg).unwrap() {
        p.delete_note(&txt, &id).unwrap();
    }
    assert!(!export_flextext(&p, &txt).unwrap().contains("type=\"note\""), "deleted notes leave");
    std::fs::remove_dir_all(root).ok();
}

#[test]
fn illustrations_wait_for_their_picture_and_go_back_out() {
    let lift = r#"<?xml version="1.0" encoding="UTF-8"?>
<lift version="0.13">
  <entry id="kesi_1" guid="11111111-1111-1111-1111-111111111111">
    <lexical-unit><form lang="kan"><text>kesi</text></form></lexical-unit>
    <sense id="kesi_s1">
      <gloss lang="en"><text>fox</text></gloss>
      <illustration href="fox.jpg"><label><form lang="en"><text>a red fox</text></form></label></illustration>
      <illustration href="den.png"/>
    </sense>
  </entry>
</lift>"#;
    let (root, mut p) = temp_project();
    let r = import_lift(&mut p, lift).unwrap();
    assert_eq!(r.not_carried.total(), 0, "{:?}", r.not_carried);
    assert_eq!(r.illustrations.len(), 2);
    let (sense, href) = r.illustrations[0].clone();
    assert_eq!(href, "fox.jpg");
    // Not found yet: both go back out as they came.
    let out = export_lift(&p).unwrap();
    assert!(out.contains(r#"<illustration href="fox.jpg">"#) && out.contains("a red fox") && out.contains(r#"<illustration href="den.png"/>"#), "{out}");
    // Found beside the file: it becomes the picture, its label kept, written once.
    let blob = format!("blake3:{}", "cd".repeat(32));
    wugs_flex::attach_illustration(&mut p, &sense, "fox.jpg", &blob, "fox.jpg").unwrap();
    assert_eq!(p.sense_picture(&sense).unwrap(), Some((blob, "fox.jpg".to_string())));
    let out = export_lift(&p).unwrap();
    assert_eq!(out.matches(r#"href="fox.jpg""#).count(), 1, "{out}");
    assert!(out.contains("a red fox") && out.contains(r#"href="den.png""#), "{out}");
    // Taken off the sense in wugs: it no longer goes out.
    p.set_sense_picture(&sense, None).unwrap();
    let out = export_lift(&p).unwrap();
    assert!(!out.contains("fox.jpg") && out.contains("den.png"), "{out}");
    fs::remove_dir_all(root).ok();
}

#[test]
fn lift_semantic_domain_traits_become_links_and_go_back_out() {
    let (root, mut p) = temp_project();
    let row = |code: &str, guid: &str, label: &str| wugs_core::DomainRow { code: code.into(), guid: guid.into(), label: label.into(), description: String::new() };
    p.import_semantic_domains(
        "semdom:v4",
        &[row("1", "63403699-07C1-43F3-A47C-069D6E4316E5", "Universe, creation"), row("1.1", "999581C4-1611-4ACB-AE1B-5E6C1DFE6F0C", "Sky")],
    )
    .unwrap();
    let lift = r#"<?xml version="1.0" encoding="UTF-8"?>
<lift version="0.13">
  <entry id="gok_1" guid="11110000-0000-4000-8000-000000000001">
    <lexical-unit><form lang="tr"><text>gök</text></form></lexical-unit>
    <trait name="morph-type" value="stem"/>
    <sense id="gok_s1">
      <gloss lang="en"><text>sky</text></gloss>
      <trait name="semantic-domain-ddp4" value="1.1 Sky"/>
      <trait name="semantic-domain-ddp4" value="9.9.9 Nowhere"/>
      <trait name="usage-type" value="archaic"/>
    </sense>
  </entry>
</lift>"#;
    let r = import_lift(&mut p, lift).unwrap();
    assert_eq!((r.domains_linked, r.domains_unmatched), (1, 1));
    assert_eq!(r.not_carried.total(), 0, "{:?}", r.not_carried.0);
    let lex = p.proj.entities_of_kind("lexeme").unwrap()[0].clone();
    let sense = p.proj.ordered_children("lexeme", &lex, "sense").unwrap()[0].clone();
    let doms = p.sense_domains(&sense).unwrap();
    assert_eq!(doms.len(), 1);
    assert_eq!(p.proj.field_str(&doms[0].1, "code").unwrap().as_deref(), Some("1.1"));

    let flat = |x: &str| x.lines().map(str::trim).collect::<String>();
    let out = flat(&export_lift(&p).unwrap());
    assert!(out.contains(r#"<trait name="morph-type" value="stem"/>"#), "{out}");
    assert!(out.contains(r#"<trait name="usage-type" value="archaic"/>"#), "{out}");
    assert!(out.contains(r#"<trait name="semantic-domain-ddp4" value="9.9.9 Nowhere"/>"#), "an unmatched one stays as written: {out}");
    assert!(out.contains(r#"<trait name="semantic-domain-ddp4" value="1.1 Sky"/>"#), "{out}");

    // A domain assigned in wugs goes out too; one taken off does not.
    let universe = p.proj.entities_of_kind("domain").unwrap().into_iter().find(|d| p.proj.field_str(d, "code").unwrap().as_deref() == Some("1")).unwrap();
    p.assign_domain(&sense, &universe).unwrap();
    p.unassign_domain(&sense, &doms[0].1).unwrap();
    let out = flat(&export_lift(&p).unwrap());
    assert!(out.contains(r#"value="1 Universe, creation""#), "{out}");
    assert!(!out.contains(r#"value="1.1 Sky""#), "{out}");
    fs::remove_dir_all(root).ok();
}

#[test]
fn lift_etymologies_fields_and_subsenses_are_kept_and_written_back() {
    let (root, mut p) = temp_project();
    let lift = r#"<?xml version="1.0" encoding="UTF-8"?>
<lift version="0.13">
  <entry id="gul_1" guid="22220000-0000-4000-8000-000000000002">
    <lexical-unit><form lang="tr"><text>gül</text></form></lexical-unit>
    <etymology type="borrowed" source="Persian"><form lang="fa"><text>گل</text></form><gloss lang="en"><text>rose</text></gloss></etymology>
    <field type="literal-meaning"><form lang="en"><text>the <span lang="fa">gol</span> flower</text></form></field>
    <sense id="gul_s1">
      <gloss lang="en"><text>rose</text></gloss>
      <subsense id="gul_s1a"><gloss lang="en"><text>wild rose</text></gloss></subsense>
      <example><form lang="tr"><text>Gül açtı.</text></form><note type="source"><form lang="en"><text>elicited, 2024</text></form></note></example>
    </sense>
  </entry>
</lift>"#;
    let r = import_lift(&mut p, lift).unwrap();
    assert_eq!(r.not_carried.total(), 0, "{:?}", r.not_carried.0);
    assert_eq!(r.kept.total(), 4, "{:?}", r.kept.0);
    let flat = |x: &str| x.lines().map(str::trim).collect::<String>();
    let out = flat(&export_lift(&p).unwrap());
    for want in [
        r#"<etymology type="borrowed" source="Persian"><form lang="fa"><text>گل</text></form><gloss lang="en"><text>rose</text></gloss></etymology>"#,
        r#"<field type="literal-meaning"><form lang="en"><text>the gol flower</text></form></field>"#,
        r#"<subsense id="gul_s1a"><gloss lang="en"><text>wild rose</text></gloss></subsense>"#,
        r#"<note type="source"><form lang="en"><text>elicited, 2024</text></form></note></example>"#,
    ] {
        assert!(out.contains(want), "{want}\nin\n{out}");
    }
    // Our own export reads back to the same file.
    let (root2, mut q) = temp_project();
    let raw = export_lift(&p).unwrap();
    import_lift(&mut q, &raw).unwrap();
    assert_eq!(export_lift(&q).unwrap(), raw);
    fs::remove_dir_all(root).ok();
    fs::remove_dir_all(root2).ok();
}

#[test]
fn lift_borrowed_etymology_is_the_entrys_loan_source() {
    let (root, mut p) = temp_project();
    let lift = r#"<?xml version="1.0" encoding="UTF-8"?>
<lift version="0.13">
<entry id="buku_1" guid="11111111-1111-4111-8111-111111111111"><lexical-unit><form lang="xyz"><text>buku</text></form></lexical-unit><etymology type="borrowed" source="Malay"><form lang="ms"><text>buku</text></form><gloss lang="en"><text>book</text></gloss></etymology><sense id="s1"><gloss lang="en"><text>book</text></gloss></sense></entry>
<entry id="ama_1" guid="22222222-2222-4222-8222-222222222222"><lexical-unit><form lang="xyz"><text>ama</text></form></lexical-unit><etymology type="proto" source="PMP"><form lang="pmp"><text>*ama</text></form></etymology><sense id="s2"><gloss lang="en"><text>father</text></gloss></sense></entry>
</lift>"#;
    let r = import_lift(&mut p, lift).unwrap();
    assert_eq!(r.loans, 1);
    let lex = |p: &Project, id: &str| p.proj.entities_of_kind("lexeme").unwrap().into_iter().find(|l| p.proj.field_str(l, "x.lift.id").unwrap().as_deref() == Some(id)).unwrap();
    let buku = lex(&p, "buku_1");
    let ama = lex(&p, "ama_1");
    assert_eq!(p.proj.field_str(&buku, "borrowed-from").unwrap().as_deref(), Some("Malay"));
    assert_eq!(p.proj.field_str(&ama, "borrowed-from").unwrap(), None, "a proto-form is not a loan");
    let flat = |x: &str| x.lines().map(str::trim).collect::<String>();
    // Unchanged, the etymology goes out as it came, form and gloss kept.
    let out = flat(&export_lift(&p).unwrap());
    assert!(out.contains("<etymology type=\"borrowed\" source=\"Malay\"><form lang=\"ms\"><text>buku</text></form><gloss lang=\"en\"><text>book</text></gloss></etymology>"), "{out}");
    // Edited, its source follows; a loan marked in wugs gets an etymology; cleared, it is left out.
    p.set_lexeme_field(&buku, "borrowed-from", "Dutch").unwrap();
    p.set_lexeme_field(&ama, "borrowed-from", "Arabic").unwrap();
    let out = flat(&export_lift(&p).unwrap());
    assert!(out.contains("<etymology type=\"borrowed\" source=\"Dutch\"><form lang=\"ms\">"), "{out}");
    assert!(out.contains("<etymology type=\"proto\" source=\"PMP\">") && out.contains("<etymology type=\"borrowed\" source=\"Arabic\"/>"), "{out}");
    p.set_lexeme_field(&buku, "borrowed-from", "").unwrap();
    let out = flat(&export_lift(&p).unwrap());
    assert!(!out.contains("source=\"Dutch\"") && !out.contains("source=\"Malay\""), "{out}");
    fs::remove_dir_all(root).ok();
}

/// A text made in wugs, as FLEx needs it: every language listed, the
/// translation, the punctuation and the lexicon links. Then glossed "in FLEx"
/// and brought back.
#[test]
fn a_text_from_wugs_goes_to_flex_and_comes_back_glossed() {
    use wugs_model::Value;
    let (root, mut p) = temp_project();
    p.set_project_language("Turkish", "nucl1301", "tur").unwrap();
    let utt = p.add_tier("utterance", "time-aligned", Some("transcription"), None).unwrap().0;
    let tr = p.add_translation_tier("translation", &utt).unwrap().0;
    p.set_tier_details(&tr, "translation", "deu").unwrap();
    let timed = p.add_tier("English", "time-aligned", Some("translation"), None).unwrap().0;
    let txt = p.create_text("Köpekler").unwrap();
    let a = p.add_segment(&txt, &utt, 0, Some(0.0), Some(1000.0), "Köpekler, geldi!").unwrap().0;
    let b = p.add_segment(&txt, &utt, 1, Some(1000.0), Some(2000.0), "Ali geldi.").unwrap().0;
    let c = p.add_segment(&txt, &utt, 2, Some(2000.0), Some(3000.0), "Evet.").unwrap().0;
    p.add_translation(&txt, &tr, &a, 0, "Die Hunde kamen!").unwrap();
    p.add_segment(&txt, &timed, 9, Some(1000.0), Some(1900.0), "Ali came.").unwrap();
    let toks = p.tokenize(&txt, &a, &["Köpekler", "geldi"]).unwrap().0;
    p.tokenize(&txt, &b, &["Ali", "geldi"]).unwrap();
    let sen = p.add_lexeme("köpek", "dog").unwrap().0 .1;
    let mut t = p.intent("test");
    t.create("morph", "mor", &txt, vec![("token", Value::str(&toks[0])), ("pos", Value::str("a0")), ("surface", Value::str("köpek")), ("type", Value::str("root")), ("gloss", Value::str("dog")), ("sense", Value::str(&sen))]);
    t.create("morph", "mor", &txt, vec![("token", Value::str(&toks[0])), ("pos", Value::str("a1")), ("surface", Value::str("ler")), ("type", Value::str("suffix"))]);
    t.commit().unwrap();

    let out = export_flextext(&p, &txt).unwrap();
    let doc = xml::parse(&out).unwrap();
    let it = &doc.children[0];
    let find = |n: &XmlNode, name: &str| n.children.iter().find(|c| c.name == name).unwrap().clone();
    let langs: Vec<_> = find(it, "languages").children.iter().map(|l| (attr(l, "lang").unwrap(), attr(l, "vernacular"))).collect();
    assert_eq!(langs, [("en".into(), None), ("tr".into(), Some("true".into())), ("de".into(), None)]);
    let phrases = find(&find(&find(it, "paragraphs"), "paragraph"), "phrases").children;
    assert_eq!(phrases.len(), 3, "the timed translation is not a sentence of its own");
    let words: Vec<_> = find(&phrases[0], "words").children.iter().map(|w| items(w)[0].clone()).collect();
    let w = |k: &str, t: &str| (k.to_string(), "tr".to_string(), t.to_string());
    assert_eq!(words, [w("txt", "Köpekler"), w("punct", ","), w("txt", "geldi"), w("punct", "!")]);
    assert!(items(&phrases[0]).contains(&("gls".into(), "de".into(), "Die Hunde kamen!".into())));
    assert!(items(&phrases[1]).contains(&("gls".into(), "en".into(), "Ali came.".into())));
    assert!(items(&phrases[2]).contains(&w("txt", "Evet.")));
    let morphs = find(&find(&phrases[0], "words").children[0], "morphemes").children;
    assert_eq!(items(&morphs[0]), [w("txt", "köpek"), w("cf", "köpek"), ("gls".into(), "en".into(), "dog".into())]);
    assert_eq!((attr(&morphs[1], "type"), items(&morphs[1])), (Some("suffix".into()), vec![w("txt", "-ler")]));

    // Nothing changed: nothing is written, not even FLEx's tracks.
    let ops = |p: &Project| (p.proj.entities_of_kind("tier").unwrap().len(), p.proj.entities_of_kind("segment").unwrap().len(), p.proj.entities_of_kind("morph").unwrap().len());
    let before = ops(&p);
    let r = import_flextext(&mut p, &out, "T").unwrap();
    assert_eq!((r.texts_created, r.phrases_created, r.phrases_skipped, r.phrases_filled, r.phrases_differ.len(), r.commits), (0, 0, 3, 0, 0, 0));
    assert_eq!(ops(&p), before);

    // In FLEx: the suffix glossed, "geldi" analysed in both sentences, the last one
    // broken into words and translated, one sentence reworded, one added.
    let gel = r#"<morphemes><morph type="stem"><item type="txt" lang="tr">gel</item><item type="gls" lang="en">come</item></morph><morph type="suffix"><item type="txt" lang="tr">-di</item><item type="gls" lang="en">PST</item></morph></morphemes>"#;
    let nodes = |s: &str| s.split('\n').map(str::trim).collect::<String>();
    let geldi = r#"<item type="txt" lang="tr">geldi</item>"#;
    let evet = r#"<item type="txt" lang="tr">Evet.</item>"#;
    let mut back = nodes(&out)
        .replace(geldi, &format!("{geldi}{gel}"))
        .replace(r#"<item type="txt" lang="tr">-ler</item>"#, r#"<item type="txt" lang="tr">-ler</item><item type="gls" lang="en">PL</item>"#)
        .replace(">Ali came.<", ">Ali has come.<");
    let at = back.find(evet).unwrap() + evet.len();
    let end = back[at..].find("</phrase>").unwrap() + at;
    back.replace_range(at..end, r#"<words><word><item type="txt" lang="tr">Evet</item><morphemes><morph type="stem"><item type="txt" lang="tr">evet</item><item type="gls" lang="en">yes</item></morph></morphemes></word><word><item type="punct" lang="tr">.</item></word></words><item type="gls" lang="en">Yes.</item>"#);
    back = back.replacen("</phrases>", r#"<phrase guid="11111111-0000-4000-8000-000000000001"><words><word><item type="txt" lang="tr">Hayır</item></word></words><item type="gls" lang="en">No.</item></phrase></phrases>"#, 1);
    let r = import_flextext(&mut p, &back, "T").unwrap();
    assert_eq!((r.texts_created, r.phrases_created, r.phrases_skipped, r.phrases_filled, r.phrases_differ.clone()), (0, 1, 3, 3, vec!["Ali geldi.".to_string()]));
    let igt = |p: &Project, seg: &str| -> String {
        p.proj.members(seg).unwrap().iter().map(|t| p.proj.members(t).unwrap().iter().map(|m| p.proj.field_str(m, "gloss").unwrap().unwrap_or_default()).collect::<Vec<_>>().join("-")).collect::<Vec<_>>().join(" ")
    };
    assert_eq!((igt(&p, &a), igt(&p, &b), igt(&p, &c)), ("dog-PL come-PST".into(), " come-PST".into(), "yes ".into()));
    assert_eq!(wugs_flex::languages::translations_of(&p, &c).unwrap()[0].1, "Yes.");
    assert_eq!(p.proj.entities_of_kind("tier").unwrap().len(), before.0, "the new sentence is on the text's own tracks");
    let again = import_flextext(&mut p, &back, "T").unwrap();
    assert_eq!((again.phrases_created, again.phrases_filled, again.commits), (0, 0, 0));

    // A file whose guids FLEx made anew is matched by what each sentence says.
    let fresh = {
        let mut s = back.clone();
        for (i, seg) in [&a, &b, &c].iter().enumerate() {
            let g = export_flextext(&p, &txt).unwrap();
            let doc = xml::parse(&g).unwrap();
            let ph = find(&find(&find(&doc.children[0], "paragraphs"), "paragraph"), "phrases").children[i].clone();
            assert!(p.proj.members(seg).is_ok());
            s = s.replace(&attr(&ph, "guid").unwrap(), &format!("22222222-0000-4000-8000-00000000000{i}"));
        }
        s
    };
    let r = import_flextext(&mut p, &fresh, "T").unwrap();
    assert_eq!((r.phrases_created, r.phrases_skipped), (0, 4));

    drop(p);
    fs::remove_dir_all(root.join("cache")).unwrap();
    let p = Project::open(&root, "prs_Tester").unwrap();
    assert_eq!(igt(&p, &a), "dog-PL come-PST");
    fs::remove_dir_all(root).ok();
}

/// A lexicon made in wugs goes to FLEx and comes back with what was added there.
#[test]
fn a_lexicon_from_wugs_goes_to_flex_and_comes_back_fuller() {
    let (root, mut p) = temp_project();
    p.set_project_language("Turkish", "nucl1301", "tur").unwrap();
    let (dog, dog1) = p.add_lexeme("köpek", "dog").unwrap().0;
    p.set_lexeme_field(&dog, "pos-of-speech", "n").unwrap();
    p.set_sense_gloss(&dog1, "Hund", Some("de")).unwrap();
    let (come, _) = p.add_lexeme("gel", "").unwrap().0;
    let gone = p.add_sense(&dog, "cur").unwrap().0;

    let out = export_lift(&p).unwrap();
    let doc = xml::parse(&out).unwrap();
    let entry = doc.children_named("entry").find(|e| e.deep_text().contains("köpek")).unwrap().clone();
    assert!(is_derived_guid(&attr(&entry, "guid").unwrap()), "FLEx keeps an entry's guid, so it needs one");
    let sense = entry.child("sense").unwrap();
    assert!(is_derived_guid(&attr(sense, "id").unwrap()), "FLEx reads a sense's guid from its id");
    assert_eq!(sense.child("grammatical-info").and_then(|g| attr(g, "value")).as_deref(), Some("n"));
    let glosses: Vec<_> = sense.children_named("gloss").map(|g| (attr(g, "lang").unwrap(), g.deep_text().trim().to_string())).collect();
    assert_eq!(glosses, [("en".to_string(), "dog".to_string()), ("de".to_string(), "Hund".to_string())]);
    assert_eq!(attr(&entry.child("lexical-unit").unwrap().children[0], "lang").as_deref(), Some("tr"));

    p.delete_sense(&gone).unwrap();
    let r = import_lift(&mut p, &out).unwrap();
    assert_eq!((r.entries_created, r.entries_skipped, r.entries_filled, r.senses_created, r.commits), (0, 2, 0, 0, 0), "a deleted sense stays deleted");

    // As FLEx writes them back: its ids, "gel" glossed with a category, a third sense
    // of "köpek", a definition, an example, and one gloss reworded.
    let g = |id: &str| attr(&doc.children_named("entry").find(|e| attr(e, "guid").as_deref() == Some(id)).unwrap().clone(), "guid").unwrap();
    let (gd, gc) = (g(&attr(&entry, "guid").unwrap()), doc.children_named("entry").find(|e| e.deep_text().contains("gel")).map(|e| attr(e, "guid").unwrap()).unwrap());
    let sd = attr(sense, "id").unwrap();
    let sc = doc.children_named("entry").find(|e| attr(e, "guid").as_deref() == Some(&gc)).and_then(|e| e.child("sense")).and_then(|s| attr(s, "id")).unwrap();
    let flex = |dog: &str| format!(r#"<?xml version="1.0" encoding="UTF-8"?><lift producer="SIL.FLEx" version="0.13">
      <entry id="köpek_{gd}" guid="{gd}"><lexical-unit><form lang="tr"><text>köpek</text></form></lexical-unit>
        <sense id="dog_{sd}"><grammatical-info value="n"/><gloss lang="en"><text>{dog}</text></gloss><gloss lang="de"><text>Hund</text></gloss><definition><form lang="en"><text>A tame canine.</text></form></definition><example><form lang="tr"><text>Köpek geldi.</text></form></example></sense>
        <sense id="hound_33333333-0000-4000-8000-000000000001"><gloss lang="en"><text>hound</text></gloss></sense></entry>
      <entry id="gel_{gc}" guid="{gc}"><lexical-unit><form lang="tr"><text>gel</text></form></lexical-unit>
        <sense id="come_{sc}"><grammatical-info value="v"/><gloss lang="en"><text>come</text></gloss><gloss lang="de"><text>kommen</text></gloss></sense></entry></lift>"#);
    let r = import_lift(&mut p, &flex("dog")).unwrap();
    assert_eq!((r.entries_created, r.entries_skipped, r.entries_filled, r.senses_created, r.examples_created), (0, 2, 2, 1, 1));
    assert!(r.entries_differ.is_empty());
    let f = |p: &Project, id: &str, field: &str| p.proj.field_str(id, field).unwrap().unwrap_or_default();
    assert_eq!((f(&p, &dog1, "definition"), f(&p, &come, "pos-of-speech")), ("A tame canine.".into(), "v".into()));
    let of = |p: &Project, lex: &str| p.proj.ordered_children("lexeme", lex, "sense").unwrap();
    assert_eq!(of(&p, &dog).iter().map(|s| f(&p, s, "gloss")).collect::<Vec<_>>(), ["dog", "hound"]);
    let c = of(&p, &come)[0].clone();
    assert_eq!((f(&p, &c, "gloss"), f(&p, &c, "gloss:de")), ("come".into(), "kommen".into()));
    let r = import_lift(&mut p, &flex("hound dog")).unwrap();
    assert_eq!((r.entries_filled, r.entries_differ.clone(), r.commits), (0, vec!["köpek".to_string()], 0), "what is here stays, and is said");
    let own = export_lift(&p).unwrap();
    let r = import_lift(&mut p, &own).unwrap();
    assert_eq!((r.entries_created, r.commits, r.entries_differ.len()), (0, 0, 0));
    fs::remove_dir_all(root).ok();
}

/// FLEx keeps a category on each sense, wugs one on the entry.
#[test]
fn categories_come_in_from_flex_and_go_back_out() {
    let (root, mut p) = temp_project();
    let sense = |id: &str, pos: &str| format!(r#"<sense id="{id}"><grammatical-info value="{pos}"/><gloss lang="en"><text>{id}</text></gloss></sense>"#);
    let lift = format!(r#"<lift version="0.13"><entry id="run"><lexical-unit><form lang="en"><text>run</text></form></lexical-unit>{}{}{}</entry></lift>"#, sense("a", "Verb"), sense("b", "Noun"), sense("c", "Verb"));
    import_lift(&mut p, &lift).unwrap();
    let lex = p.proj.entities_of_kind("lexeme").unwrap()[0].clone();
    assert_eq!(p.proj.field_str(&lex, "pos-of-speech").unwrap().as_deref(), Some("Verb"));
    let out = |p: &Project| -> Vec<Option<String>> {
        let doc = xml::parse(&export_lift(p).unwrap()).unwrap();
        doc.children[0].children_named("sense").map(|s| s.child("grammatical-info").and_then(|g| attr(g, "value"))).collect()
    };
    let some = |v: [&str; 3]| v.map(|s| Some(s.to_string())).to_vec();
    assert_eq!(out(&p), some(["Verb", "Noun", "Verb"]));
    p.set_lexeme_field(&lex, "pos-of-speech", "v").unwrap();
    assert_eq!(out(&p), some(["v", "Noun", "v"]), "the noun sense is still a noun");
    fs::remove_dir_all(root).ok();
}

/// A segment nobody had written down here, written and glossed in FLEx.
#[test]
fn an_empty_segment_takes_its_sentence_from_flex() {
    let (root, mut p) = temp_project();
    let utt = p.add_tier("utterance", "time-aligned", Some("transcription"), None).unwrap().0;
    let txt = p.create_text("One").unwrap();
    let a = p.add_segment(&txt, &utt, 0, Some(0.0), Some(1000.0), "").unwrap().0;
    let out = export_flextext(&p, &txt).unwrap();
    let words = r#"<words><word><item type="txt" lang="en">six</item><morphemes><morph type="stem"><item type="txt" lang="en">six</item><item type="gls" lang="en">6</item></morph></morphemes></word></words>"#;
    let i = out.find("<words").unwrap();
    let j = out.find("</phrase>").unwrap();
    let r = import_flextext(&mut p, &format!("{}{words}{}", &out[..i], &out[j..]), "T").unwrap();
    assert_eq!((r.phrases_filled, r.phrases_differ.len(), r.phrases_created), (1, 0, 0));
    assert_eq!(p.proj.field_str(&a, "content").unwrap().as_deref(), Some("six"));
    assert_eq!(p.proj.members(&p.proj.members(&a).unwrap()[0]).unwrap().len(), 1);
    fs::remove_dir_all(root).ok();
}
