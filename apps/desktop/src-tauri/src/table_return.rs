//! A spreadsheet of a text goes out, is filled in or corrected in Excel, and
//! comes back into the text it came from. Each row names its segment and how
//! its sentence and its translation read when they left, in a last column
//! `wugs id`, so a cell changed only in the file is written here, one changed
//! on both sides stays as it is here and is reported, and nothing is deleted.

use std::collections::HashMap;

use wugs_core::Project;
use wugs_model::Value;

use crate::session;

pub const ID_COLUMN: &str = "wugs id";
/// How the two cells read after a file last came back.
const RETURNED: &str = "x.table.returned";
/// Columns the export writes from other parts of the text: changes to them are not read.
const OWN: [&str; 7] = ["sentence", "translation", "morphemes", "glosses", "start", "end", ID_COLUMN];

/// A cell as the table reader sees it, hashed.
fn state(p: &Project, s: &str) -> String {
    let line = p.proj.nfc(&s.split_whitespace().collect::<Vec<_>>().join(" "));
    let h = line.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{:08x}", (h ^ (h >> 32)) as u32)
}

/// The `wugs id` cell of a segment that reads like this.
pub fn id_cell(p: &Project, segment: &str, sentence: &str, translation: &str) -> String {
    format!("{segment} {} {}", state(p, sentence), state(p, translation))
}

#[derive(Debug, Default)]
pub struct Returned {
    pub text: String,
    /// Rows naming a segment here.
    pub rows: usize,
    pub sentences: usize,
    pub translations: usize,
    pub notes: usize,
    pub added: usize,
    /// Sentences whose row and segment both changed since the file left.
    pub differ: Vec<String>,
    /// Rows whose segment was deleted here, or is in no text of this project.
    pub gone: usize,
}

struct Change {
    segment: String,
    sentence: Option<String>,
    /// The translation's segment when there is one, and what it should say.
    translation: Option<(Option<String>, String)>,
    cells: Vec<(String, String)>,
    returned: String,
}

/// Bring a table wugs wrote back into its text. None when no row names a
/// segment of this project, so the table is an ordinary import.
pub fn bring_back(p: &mut Project, input: &str, tabs: bool) -> Result<Option<Returned>, String> {
    let (header, rows, _) = crate::table_text::records(input, tabs)?;
    let at = |name: &str| header.iter().position(|h| h.eq_ignore_ascii_case(name));
    let (Some(id_at), Some(sentence_at)) = (at(ID_COLUMN), at("sentence")) else { return Ok(None) };
    let translation_at = at("translation");
    let others: Vec<(usize, String)> = header
        .iter()
        .enumerate()
        .filter(|(_, h)| !h.is_empty() && !OWN.iter().any(|o| h.eq_ignore_ascii_case(o)))
        .map(|(i, h)| (i, crate::table_text::field_name(h)))
        .collect();

    let mut out = Returned::default();
    let mut changes: HashMap<String, Vec<Change>> = HashMap::new();
    let mut fresh: Vec<(String, String)> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for r in &rows {
        let mut parts = r[id_at].split_whitespace();
        let (segment, left) = (parts.next().unwrap_or(""), (parts.next().unwrap_or(""), parts.next().unwrap_or("")));
        let sentence = p.proj.nfc(&r[sentence_at]);
        let translation = translation_at.map(|i| p.proj.nfc(&r[i])).unwrap_or_default();
        if segment.is_empty() {
            if !sentence.is_empty() {
                fresh.push((sentence, translation));
            }
            continue;
        }
        let text = if p.proj.entity_kind(segment)?.as_deref() == Some("segment") && !p.proj.is_tombstoned(segment)? { p.proj.field_str(segment, "text")? } else { None };
        let Some(text) = text.filter(|t| matches!(p.proj.is_tombstoned(t), Ok(false))) else {
            out.gone += 1;
            continue;
        };
        // A row pasted twice in the file: its first copy counts.
        if !seen.insert(segment.to_string()) {
            continue;
        }
        out.rows += 1;
        if out.text.is_empty() {
            out.text.clone_from(&text);
        }
        let back = p.proj.field_str(segment, RETURNED)?.unwrap_or_default();
        let back = back.split_once(' ').unwrap_or(("", ""));
        let line = |s: String| s.split_whitespace().collect::<Vec<_>>().join(" ");
        let here = line(p.proj.field_str(segment, "content")?.unwrap_or_default());
        let paired = wugs_flex::languages::translation_segments(p, segment)?.into_iter().next();
        let here_tr = line(paired.as_ref().map(|t| t.2.clone()).unwrap_or_default());
        let (now, now_tr) = (state(p, &here), state(p, &here_tr));
        // An emptied cell is not a request to empty the segment.
        let edited = |theirs: &str, mine: &str, left: &str| !theirs.is_empty() && theirs != mine && state(p, theirs) != left;
        let ours = |now: &str, left: &str, back: &str| now == left || now == back;
        let mut c = Change { segment: segment.to_string(), sentence: None, translation: None, cells: Vec::new(), returned: String::new() };
        let mut both = false;
        if edited(&sentence, &here, left.0) {
            if ours(&now, left.0, back.0) {
                c.sentence = Some(sentence.clone());
            } else {
                both = true;
            }
        }
        if edited(&translation, &here_tr, left.1) {
            if ours(&now_tr, left.1, back.1) {
                c.translation = Some((paired.map(|t| t.0), translation.clone()));
            } else {
                both = true;
            }
        }
        for (i, field) in &others {
            let v = p.proj.nfc(&r[*i]);
            if !v.is_empty() && p.proj.field_text(segment, field)?.as_deref() != Some(&v) {
                c.cells.push((field.clone(), v));
            }
        }
        if both {
            out.differ.push(here.clone());
        }
        if c.sentence.is_some() || c.translation.is_some() || !c.cells.is_empty() {
            let (s, t) = (c.sentence.as_ref().unwrap_or(&here), c.translation.as_ref().map_or(&here_tr, |t| &t.1));
            c.returned = format!("{} {}", state(p, s), state(p, t));
            out.sentences += usize::from(c.sentence.is_some());
            out.translations += usize::from(c.translation.is_some());
            out.notes += c.cells.len();
            changes.entry(text).or_default().push(c);
        }
    }
    if out.rows == 0 {
        return Ok(None);
    }

    for (text, list) in changes {
        // The track a missing translation goes on, found or made once a sentence track.
        let mut tracks: HashMap<String, String> = HashMap::new();
        for c in list.iter().filter(|c| matches!(c.translation, Some((None, _)))) {
            let own = p.proj.field_str(&c.segment, "tier")?.unwrap_or_default();
            if !tracks.contains_key(&own) {
                let t = session::translation_track(p, &own, None)?;
                tracks.insert(own, t);
            }
        }
        let mut places = Vec::new();
        for c in &list {
            places.push((p.proj.field_str(&c.segment, "tier")?.unwrap_or_default(), p.proj.field_str(&c.segment, "pos")?.unwrap_or_default()));
        }
        let mut t = p.intent("table-return").resolving();
        for (c, (own, pos)) in list.iter().zip(&places) {
            if let Some(s) = &c.sentence {
                t.text_edit("segment", &c.segment, &text, "content", s)?;
            }
            match &c.translation {
                Some((Some(id), s)) => t.text_edit("segment", id, &text, "content", s)?,
                Some((None, s)) => {
                    let fields = vec![("text", Value::str(&text)), ("tier", Value::str(&tracks[own])), ("pos", Value::str(pos)), ("parent", Value::str(&c.segment)), ("content", Value::str(s))];
                    t.create("segment", "seg", &text, fields);
                }
                None => {}
            }
            for (field, v) in &c.cells {
                t.set("segment", &c.segment, &text, field, Value::str(v))?;
            }
            t.set("segment", &c.segment, &text, RETURNED, Value::str(&c.returned))?;
        }
        t.commit()?;
    }

    if !fresh.is_empty() {
        let text = out.text.clone();
        let first = seen.iter().find(|s| p.proj.field_str(s, "text").ok().flatten().as_ref() == Some(&text)).cloned().unwrap_or_default();
        let tier = p.proj.field_str(&first, "tier")?.unwrap_or_default();
        let mut known = std::collections::HashSet::new();
        let mut last = 0;
        for s in p.proj.children_by_ref("text", &text, "segment")? {
            last += 1;
            if p.proj.field_str(&s, "tier")?.as_ref() == Some(&tier) {
                known.insert(p.proj.field_str(&s, "content")?.unwrap_or_default());
            }
        }
        for (sentence, translation) in fresh {
            // The same file brought back again adds nothing.
            if !known.insert(sentence.clone()) {
                continue;
            }
            let id = p.add_segment(&text, &tier, last, None, None, &sentence)?.0;
            if !translation.is_empty() {
                let track = session::translation_track(p, &tier, None)?;
                p.add_translation(&text, &track, &id, last, &translation)?;
            }
            last += 1;
            out.added += 1;
        }
    }
    Ok(Some(out))
}

/// What happened, in words.
pub fn lines(r: &Returned) -> Vec<String> {
    let n = |n: usize, one: &str, many: &str| if n == 1 { format!("1 {one}") } else { format!("{n} {many}") };
    let mut parts = Vec::new();
    if r.sentences > 0 {
        parts.push(n(r.sentences, "sentence", "sentences"));
    }
    if r.translations > 0 {
        parts.push(n(r.translations, "translation", "translations"));
    }
    if r.notes > 0 {
        parts.push(n(r.notes, "other cell", "other cells"));
    }
    let mut out = vec![if parts.is_empty() { "The table came back to the text it was exported from; nothing in it was changed.".to_string() } else { format!("The table came back to the text it was exported from: {} brought up to date.", parts.join(", ")) }];
    if r.added > 0 {
        out.push(format!("{} added at the end of the text.", n(r.added, "new row was", "new rows were")));
    }
    if let Some(first) = r.differ.first() {
        out.push(format!("{} changed both here and in the table, and {} as here (the first: «{}»).", n(r.differ.len(), "sentence was", "sentences were"), if r.differ.len() == 1 { "stays" } else { "stay" }, first.chars().take(60).collect::<String>()));
    }
    if r.gone > 0 {
        out.push(format!("{} no sentence here any more, so nothing was done with {}.", n(r.gone, "row matches", "rows match"), if r.gone == 1 { "it" } else { "them" }));
    }
    out
}

/// What a lexicon table brought back, and the rows left for the ordinary import.
#[derive(Debug, Default)]
pub struct LexiconReturned {
    pub known: usize,
    pub updated: usize,
    /// Headwords of entries with a cell changed both here and in the table.
    pub differ: Vec<String>,
    /// Rows whose sense was deleted here.
    pub gone: usize,
}

/// The `wugs id` cell of a lexicon row: its sense (or entry, when it has none)
/// and how each of its cells read when it left.
pub fn lexicon_id_cell(p: &Project, id: &str, cells: &[(String, String)]) -> String {
    let states: Vec<String> = cells.iter().map(|(name, v)| format!("{name}:{}", state(p, v))).collect();
    format!("{id} {}", states.join(" "))
}

/// Bring back the rows that name a sense or an entry here: `cells` gives a row's
/// `(field, value)` pairs, fields as `lexicon_id_cell` was given them. Those rows
/// are taken out of `rows`.
pub fn bring_lexicon_back(p: &mut Project, rows: &mut Vec<Vec<String>>, id_at: usize, cells: impl Fn(&[String]) -> Vec<(String, String)>) -> Result<LexiconReturned, String> {
    let mut out = LexiconReturned::default();
    let mut writes: Vec<(String, String, String)> = Vec::new();
    let mut rest = Vec::new();
    let mut seen = std::collections::HashSet::new();
    let marks = |s: &str| -> HashMap<String, String> { s.split_whitespace().filter_map(|m| m.rsplit_once(':')).map(|(n, h)| (n.to_string(), h.to_string())).collect() };
    for r in std::mem::take(rows) {
        let (id, left) = r[id_at].split_once(' ').unwrap_or((&r[id_at], ""));
        let kind = p.proj.entity_kind(id)?;
        let (sense, lexeme) = match kind.as_deref() {
            Some("sense") => (Some(id.to_string()), p.proj.field_str(id, "lexeme")?.unwrap_or_default()),
            Some("lexeme") => (None, id.to_string()),
            _ => {
                rest.push(r);
                continue;
            }
        };
        if p.proj.is_tombstoned(id)? || p.proj.is_tombstoned(&lexeme)? {
            out.gone += 1;
            continue;
        }
        if !seen.insert(id.to_string()) {
            continue;
        }
        out.known += 1;
        let left = marks(left);
        let mut both = false;
        for (field, theirs) in cells(&r) {
            let of_entry = matches!(field.as_str(), "lemma" | "pos-of-speech" | "citation");
            let Some(target) = (if of_entry { Some(&lexeme) } else { sense.as_ref() }) else { continue };
            let theirs = p.proj.nfc(theirs.trim());
            let here = p.proj.field_text(target, &field)?.unwrap_or_default();
            let was = left.get(&field).cloned().unwrap_or_else(|| state(p, ""));
            // An emptied cell is not a request to empty the entry.
            if theirs.is_empty() || state(p, &theirs) == was || state(p, &theirs) == state(p, &here) {
                continue;
            }
            let back = marks(&p.proj.field_str(target, RETURNED)?.unwrap_or_default());
            let now = state(p, &here);
            if now != was && back.get(&field) != Some(&now) {
                both = true;
            } else if !writes.iter().any(|(t, f, _)| t == target && *f == field) {
                writes.push((target.clone(), field, theirs));
            }
        }
        if both {
            out.differ.push(p.proj.field_str(&lexeme, "lemma")?.unwrap_or_default());
        }
    }
    *rows = rest;
    let mut returned: std::collections::BTreeMap<String, HashMap<String, String>> = std::collections::BTreeMap::new();
    for (target, field, v) in &writes {
        match field.as_str() {
            "lemma" | "pos-of-speech" | "citation" => p.set_lexeme_field(target, field, v)?,
            "definition" | "usage" => p.set_sense_text(target, field, v)?,
            "gloss" => p.set_sense_gloss(target, v, None)?,
            _ => p.set_sense_gloss(target, v, Some(field.trim_start_matches("gloss:")))?,
        };
        if !returned.contains_key(target) {
            returned.insert(target.clone(), marks(&p.proj.field_str(target, RETURNED)?.unwrap_or_default()));
        }
        let now = state(p, v);
        returned.entry(target.clone()).or_default().insert(field.clone(), now);
    }
    if !returned.is_empty() {
        let mut t = p.intent("table-return");
        for (target, marks) in &returned {
            let mut m: Vec<String> = marks.iter().map(|(n, h)| format!("{n}:{h}")).collect();
            m.sort();
            let kind = if writes.iter().any(|(t, f, _)| t == target && matches!(f.as_str(), "lemma" | "pos-of-speech" | "citation")) { "lexeme" } else { "sense" };
            t.set(kind, target, wugs_core::SCOPE_LEXICON, RETURNED, Value::str(&m.join(" ")))?;
        }
        t.commit()?;
    }
    out.updated = writes.len();
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_filled_in_elsewhere_comes_back_to_its_text() {
        let dir = std::env::temp_dir().join(format!("wugs-table-return-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        let mut p = Project::open(&dir, "prs_T").unwrap();
        let tier = p.add_tier("utterance", "time-aligned", Some("transcription"), None).unwrap().0;
        let text = p.create_text("Story").unwrap();
        let mut segs = Vec::new();
        for (i, s) in ["Kesi mopa,  toru.", "Ani wela.", "Tala.", "Mo."].iter().enumerate() {
            segs.push(p.add_segment(&text, &tier, i, Some(i as f64 * 1000.0), Some(i as f64 * 1000.0 + 900.0), s).unwrap().0);
        }
        let track = session::translation_track(&mut p, &tier, None).unwrap();
        p.add_translation(&text, &track, &segs[1], 1, "She sang.").unwrap();
        let out = crate::table_text::export(&p, &segs).unwrap();
        assert!(out.lines().next().unwrap().ends_with(ID_COLUMN));
        let ops = |p: &Project| p.proj.count("ops_applied").unwrap();
        let before = ops(&p);
        let r = bring_back(&mut p, &out, false).unwrap().unwrap();
        assert_eq!((r.rows, r.sentences, r.translations, r.notes, r.differ.len()), (4, 0, 0, 0, 0));
        assert_eq!(ops(&p), before, "nothing changed, nothing written");

        // Elsewhere: a translation filled in, one reworded, a sentence corrected, a
        // column and a row added. Here: the last sentence and the same one corrected.
        let id = |i: usize| out.lines().nth(i + 1).unwrap().rsplit(',').next().unwrap().to_string();
        let file = format!(
            "sentence;translation;comment;wugs id\n\"Kesi mopa, toru.\";They came.;check vowel;{}\nAni wela.;She was singing.;;{}\nTalla.;;;{}\nMo!;;;{}\nNe.;No.;;\nX;;;seg_NOPE 0 0\n",
            id(0), id(1), id(2), id(3)
        );
        p.edit_content(&text, &segs[3], "Moo.").unwrap();
        let r = bring_back(&mut p, &file, false).unwrap().unwrap();
        assert_eq!((r.rows, r.sentences, r.translations, r.notes, r.added, r.gone), (4, 1, 2, 1, 1, 1));
        assert_eq!(r.differ, ["Moo."]);
        let say = |p: &Project, s: &str| (p.proj.field_str(s, "content").unwrap().unwrap(), crate::interchange::translations_of(p, s).unwrap().first().map(|t| t.1.clone()).unwrap_or_default());
        let now: Vec<_> = segs.iter().map(|s| say(&p, s)).collect();
        assert_eq!(now, [("Kesi mopa,  toru.".into(), "They came.".into()), ("Ani wela.".into(), "She was singing.".into()), ("Talla.".into(), String::new()), ("Moo.".into(), String::new())]);
        assert_eq!(p.proj.field_str(&segs[0], "x.csv.comment").unwrap().as_deref(), Some("check vowel"));

        let before = ops(&p);
        let r = bring_back(&mut p, &file, false).unwrap().unwrap();
        assert_eq!((r.sentences, r.translations, r.notes, r.added), (0, 0, 0, 0));
        assert_eq!(ops(&p), before, "the same file again writes nothing");
        // Worked on further: the ids still say how it first left.
        let r = bring_back(&mut p, &file.replace("They came.", "They all came."), false).unwrap().unwrap();
        assert_eq!((r.translations, r.differ.len()), (1, 1));
        assert_eq!(say(&p, &segs[0]).1, "They all came.");

        // Another project's table is an ordinary import, and its ids are not kept as a column.
        assert!(bring_back(&mut p, "sentence,wugs id\nHello.,seg_ELSE 1 2\n", false).unwrap().is_none());
        assert!(crate::table_text::parse("sentence,wugs id\nHello.,seg_ELSE 1 2\n", false).unwrap().kept.is_empty());
        std::fs::remove_dir_all(dir).ok();
    }
}
