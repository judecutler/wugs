//! A recording split into texts (`split.rs`), driven through the facade.

use wugs_core::{assist::MachineTranscript, split::Span, MorphSpec, Project};
use wugs_model::Value;

fn project() -> Project {
    Project::open(&std::env::temp_dir().join(format!("wugs-split-test-{}", wugs_model::ulid())), "prs_T").unwrap()
}

fn morph(surface: &str, kind: &str, gloss: &str) -> MorphSpec {
    MorphSpec { surface: surface.into(), morph_type: kind.into(), gloss: Some(gloss.into()), ..Default::default() }
}

/// What a segment holds, ids left out: its fields, its translation, words, glosses and notes.
fn reads(p: &Project, seg: &str) -> Vec<String> {
    let f = |id: &str, k: &str| p.proj.field_str(id, k).unwrap().unwrap_or_default();
    let n = |k: &str| p.proj.field_num(seg, k).unwrap();
    let mut out = vec![format!("{} {:?} {:?} {}", f(seg, "content"), n("start"), n("end"), f(seg, "tier"))];
    for t in p.proj.members(seg).unwrap() {
        out.push(f(&t, "form"));
        out.extend(p.proj.members(&t).unwrap().iter().map(|m| format!("{}:{}:{}", f(m, "surface"), f(m, "gloss"), f(m, "sense"))));
    }
    out.extend(p.segment_notes(seg).unwrap().into_iter().map(|n| format!("note {}", n.1)));
    out.extend(p.segment_topics(seg).unwrap().into_iter().map(|t| format!("topic {}", t.1)));
    out.extend(p.machine_mark(seg).unwrap().map(|m| format!("unchecked {}", m.model)));
    out.extend(p.proj.children_by_ref("parent", seg, "segment").unwrap().iter().map(|t| format!("translation {}", f(t, "content"))));
    out
}

#[test]
fn the_later_part_becomes_a_text_with_everything_it_had() {
    let mut p = project();
    let (_, sense) = p.create_lexeme("köpek", "dog").unwrap();
    let source = p.add_source("Session", None, "audio", None).unwrap();
    let text = p.create_text("Session").unwrap();
    p.set_text_source(&text, Some(&source)).unwrap();
    p.set_access(&text, "restricted").unwrap();
    p.set_text_metadata(&text, "place", "Kelani").unwrap();
    let tier = p.add_tier("utterance", "time-aligned", Some("transcription"), None).unwrap().0;
    let free = p.add_translation_tier("translation", &tier).unwrap().0;
    let mut seg = |i: usize, a: f64, b: f64, c: &str| p.add_segment(&text, &tier, i, Some(a), Some(b), c).unwrap().0;
    let first = seg(0, 0.0, 900.0, "bir");
    let across = seg(1, 950.0, 1100.0, "iki");
    let glossed = seg(2, 1200.0, 2000.0, "köpekler geldi");
    let heard = seg(3, 2100.0, 2500.0, "");
    let untimed = p.add_segment(&text, &tier, 4, None, None, "loose").unwrap().0;
    p.add_translation(&text, &free, &first, 0, "one").unwrap();
    p.add_translation(&text, &free, &glossed, 1, "The dogs came").unwrap();
    let toks = p.tokenize(&text, &glossed, &["köpekler", "geldi"]).unwrap().0;
    let mut root = morph("köpek", "root", "dog");
    root.sense = Some(sense.clone());
    p.apply_analysis(&text, &toks[0], &[root, morph("ler", "suffix", "PL")]).unwrap();
    // Analysed again: the first try stays hidden here and is not what the new text shows.
    p.apply_analysis(&text, &toks[1], &[morph("gel", "root", "come")]).unwrap();
    p.apply_analysis(&text, &toks[1], &[morph("gel", "root", "come"), morph("di", "suffix", "PST")]).unwrap();
    p.add_segment_note(&text, &glossed, "ask about -ler").unwrap();
    p.add_segment_topic(&text, &glossed, "Plural").unwrap();
    p.machine_transcribe(&text, &heard, &MachineTranscript { model: "m1".into(), text: "ytʃ".into(), confidence: 0.4, phones: vec![], source: None }).unwrap();
    let (example, _) = p.add_example(&sense, "köpekler geldi", "", Some(&glossed), None).unwrap();

    let was: Vec<Vec<String>> = [&first, &across, &glossed, &heard, &untimed].iter().map(|s| reads(&p, s)).collect();
    assert!(was[3].contains(&"unchecked m1".to_string()) && was[2].len() > 8, "{was:?}");
    assert_eq!(p.split_moves(&text, 1000.0).unwrap(), 2);
    let s = p.split_text(&text, 1000.0, " Second  story ").unwrap();

    // The sentence across the moment, the untimed one and the first part stay.
    let live = |p: &Project, t: &str| p.proj.ordered_children("text", t, "segment").unwrap().into_iter().filter(|s| p.proj.field_str(s, "parent").unwrap().is_none()).collect::<Vec<_>>();
    assert_eq!(live(&p, &text), [first.clone(), across.clone(), untimed.clone()]);
    let now = live(&p, &s.new_text);
    assert_eq!(now.iter().map(|x| reads(&p, x)).collect::<Vec<_>>(), was[2..4], "the same words, glosses, notes and marks");
    assert!(!now.contains(&glossed));
    let title = |t: &str| p.proj.field_str(t, "title").unwrap().unwrap();
    assert_eq!((title(&text), title(&s.new_text)), ("Session".into(), "Second story".into()));
    assert_eq!(p.text_access(&s.new_text).unwrap(), "restricted");
    assert_eq!(p.text_metadata(&s.new_text).unwrap(), [("place".to_string(), "Kelani".to_string())]);
    assert_eq!(p.proj.field_str(&s.new_text, "source").unwrap(), Some(source));
    assert_eq!((p.text_span(&text).unwrap(), p.text_span(&s.new_text).unwrap()), (Some(Span { start: 0.0, end: Some(1000.0) }), Some(Span { start: 1000.0, end: None })));
    assert_eq!(p.proj.field_str(&example, "source").unwrap().as_ref(), Some(&now[0]), "the example follows its sentence");
    // Every op of the new text is in its own scope, and nothing there names an old id.
    let old: Vec<&String> = s.moved.iter().map(|(o, _)| o).chain(&toks).collect();
    for op in p.log.read_all().unwrap().ops.iter().filter(|o| o.scope == s.new_text) {
        let json = op.to_json();
        assert!(old.iter().all(|o| !json.contains(o.as_str())), "{json}");
    }
    // Nothing of it is searchable twice.
    assert_eq!(p.proj.search("geldi", &["segment"], 10).unwrap().len(), 1);

    // Replayed from the log alone, it reads the same.
    p.replay().unwrap();
    assert_eq!(live(&p, &s.new_text).iter().map(|x| reads(&p, x)).collect::<Vec<_>>(), was[2..4]);

    // Put back: all as it was.
    p.unsplit_text(&s).unwrap();
    assert_eq!([&first, &across, &glossed, &heard, &untimed].iter().map(|x| reads(&p, x)).collect::<Vec<_>>(), was);
    assert_eq!(p.text_span(&text).unwrap(), None);
    assert_eq!(p.proj.field_str(&example, "source").unwrap().as_ref(), Some(&glossed));
    assert!(p.proj.is_tombstoned(&s.new_text).unwrap());
    // And again, then again inside the second part.
    let s = p.split_text(&text, 1000.0, "Second").unwrap();
    let third = p.split_text(&s.new_text, 2050.0, "Third").unwrap();
    assert_eq!(p.text_span(&s.new_text).unwrap(), Some(Span { start: 1000.0, end: Some(2050.0) }));
    assert_eq!(p.text_span(&third.new_text).unwrap(), Some(Span { start: 2050.0, end: None }));
}

#[test]
fn a_split_is_refused_where_it_would_lose_something() {
    let mut p = project();
    let text = p.create_text("Session").unwrap();
    let tier = p.add_tier("utterance", "time-aligned", None, None).unwrap().0;
    let seg = p.add_segment(&text, &tier, 0, Some(1200.0), Some(2000.0), "bir").unwrap().0;
    assert!(p.split_text(&text, 0.0, "x").is_err());
    assert!(p.split_text(&text, 1000.0, "  ").is_err());
    let s = p.split_text(&text, 1000.0, "Second").unwrap();
    assert!(p.split_text(&text, 1000.0, "x").is_err(), "outside what is left of it");
    // Edited since: the undo keeps that work.
    let new = s.moved[0].1.clone();
    p.edit_content(&s.new_text, &new, "iki").unwrap();
    assert!(p.unsplit_text(&s).unwrap_err().contains("edited since"));
    assert!(p.proj.is_tombstoned(&seg).unwrap());
    // Nothing after the moment yet: an empty text on the rest of the recording.
    let empty = p.split_text(&s.new_text, 5000.0, "Later").unwrap();
    assert!(empty.moved.is_empty());
    assert_eq!(p.proj.field(&s.new_text, "span").unwrap().unwrap().0.get("end").and_then(Value::as_f64), Some(5000.0));
}
