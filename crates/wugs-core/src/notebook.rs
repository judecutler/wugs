//! The notebook: results worth keeping, in the person's order and words
//! (DATA-MODEL §3, `notebook-entry`). An entry is a note, or a table, text or
//! picture some tool made, kept as it was then, with where it came from. A
//! result is kept, never recomputed: what a paper or a post said must still
//! be there after the corpus grew.
//!
//! Entries live in a scope of their own, `notebook`. A table can quote a
//! restricted text, so they are not in the project's shared settings, and
//! the default sync policy, which shares only what it knows to be open,
//! leaves the scope out.

use wugs_model::{pos_between, Value};

use crate::Project;

pub const SCOPE_NOTEBOOK: &str = "notebook";
const KIND: &str = "notebook-entry";
/// What an entry holds: nothing but its note, a tab-separated table, text
/// laid out in lines, an SVG picture, or a PNG as base64.
pub const HOLDS: [&str; 5] = ["note", "table", "text", "svg", "png"];
/// Bytes of one kept result. A bigger table belongs in a file.
pub const MAX_KEPT: usize = 600_000;
pub const MAX_ENTRIES: usize = 1000;
const MAX_HEADING: usize = 300;
const MAX_NOTE: usize = 20_000;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Entry {
    pub id: String,
    pub heading: String,
    pub note: String,
    pub holds: String,
    pub kept: String,
    /// The tool it came from, as its panel is called.
    pub from: String,
    /// What the tool said about it: how it was counted, over what.
    pub said: String,
    /// The day, `YYYY-MM-DD`, in the person's time zone.
    pub made: String,
    /// The wugs that made it.
    pub version: String,
}

fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

impl Project {
    /// The live entries in order.
    pub fn notebook(&self) -> Result<Vec<Entry>, String> {
        let mut rows = Vec::new();
        for id in self.proj.entities_of_kind(KIND)? {
            let f = |k: &str| self.proj.field_str(&id, k).map(Option::unwrap_or_default);
            rows.push((f("pos")?, Entry { heading: f("heading")?, note: f("note")?, holds: f("holds")?, kept: f("kept")?, from: f("from")?, said: f("said")?, made: f("made")?, version: f("version")?, id: id.clone() }));
        }
        rows.sort_by(|a, b| (&a.0, &a.1.id).cmp(&(&b.0, &b.1.id)));
        Ok(rows.into_iter().map(|r| r.1).collect())
    }

    fn entry_pos(&self, id: &str) -> Result<String, String> {
        Ok(self.proj.field_str(id, "pos")?.unwrap_or_default())
    }

    /// Keep an entry after the others; its id is made here.
    pub fn add_to_notebook(&mut self, e: &Entry) -> Result<String, String> {
        if !HOLDS.contains(&e.holds.as_str()) {
            return Err(format!("an entry cannot hold {:?}", e.holds));
        }
        if e.kept.len() > MAX_KEPT {
            return Err(format!("This is too large for the notebook ({} KB, at most {} KB). Save it as a file, or keep a smaller part.", e.kept.len() / 1000, MAX_KEPT / 1000));
        }
        if e.holds != "note" && e.kept.trim().is_empty() {
            return Err("There is nothing to keep.".into());
        }
        let all = self.notebook()?;
        if all.len() >= MAX_ENTRIES {
            return Err(format!("The notebook holds {MAX_ENTRIES} entries, the most it can. Delete some first."));
        }
        let pos = match all.last() {
            Some(last) => pos_between(&self.entry_pos(&last.id)?, None),
            None => wugs_model::pos_seq(0),
        };
        // A picture's bytes stay as they are; words are in NFC like the rest.
        let kept = if matches!(e.holds.as_str(), "svg" | "png") { e.kept.clone() } else { self.proj.nfc(&e.kept) };
        let mut fields = vec![("pos", Value::str(&pos)), ("holds", Value::str(&e.holds))];
        for (k, v) in [("heading", cut(e.heading.trim(), MAX_HEADING)), ("note", cut(&e.note, MAX_NOTE)), ("from", cut(&e.from, 100)), ("said", cut(&e.said, 1000)), ("made", cut(&e.made, 10)), ("version", cut(&e.version, 40))] {
            if !v.is_empty() {
                fields.push((k, Value::str(&self.proj.nfc(&v))));
            }
        }
        if e.holds != "note" {
            fields.push(("kept", Value::str(&kept)));
        }
        let mut t = self.intent("keep-in-notebook");
        let id = t.create(KIND, "nbk", SCOPE_NOTEBOOK, fields);
        t.commit()?;
        Ok(id)
    }

    /// Change an entry's heading or note; the same words write nothing.
    pub fn set_notebook_words(&mut self, id: &str, heading: Option<&str>, note: Option<&str>) -> Result<(), String> {
        self.require(id, KIND)?;
        let now = |p: &Project, f: &str| p.proj.field_str(id, f).map(Option::unwrap_or_default);
        let heading = heading.map(|h| self.proj.nfc(&cut(h.trim(), MAX_HEADING))).filter(|h| now(self, "heading").as_ref() != Ok(h));
        let note = note.map(|n| self.proj.nfc(n)).filter(|n| now(self, "note").as_ref() != Ok(n));
        if note.as_ref().is_some_and(|n| n.chars().count() > MAX_NOTE) {
            return Err(format!("A note is at most {MAX_NOTE} characters."));
        }
        if heading.is_none() && note.is_none() {
            return Ok(());
        }
        let mut t = self.intent("edit-notebook").resolving();
        if let Some(h) = heading {
            t.set(KIND, id, SCOPE_NOTEBOOK, "heading", Value::str(&h))?;
        }
        if let Some(n) = note {
            t.text_edit(KIND, id, SCOPE_NOTEBOOK, "note", &n)?;
        }
        t.commit().map(|_| ())
    }

    /// Move an entry one place up or down; at the end it stays.
    pub fn move_notebook_entry(&mut self, id: &str, up: bool) -> Result<(), String> {
        self.require(id, KIND)?;
        let ids: Vec<String> = self.notebook()?.into_iter().map(|e| e.id).collect();
        let at = ids.iter().position(|x| x == id).ok_or("no such entry")?;
        let to = if up { at.checked_sub(1) } else { Some(at + 1).filter(|n| *n < ids.len()) };
        let Some(to) = to else { return Ok(()) };
        // The two trade places; entries two devices added at once can share
        // one, and then both are told apart again here.
        let (mut a, mut b) = (self.entry_pos(id)?, self.entry_pos(&ids[to])?);
        if a == b {
            let after = ids.get(at.max(to) + 1).map(|n| self.entry_pos(n)).transpose()?.filter(|n| *n > a);
            let second = pos_between(&a, after.as_deref());
            if up { a = second } else { b = second }
        }
        let mut t = self.intent("order-notebook").resolving();
        t.set(KIND, id, SCOPE_NOTEBOOK, "pos", Value::str(&b))?;
        t.set(KIND, &ids[to], SCOPE_NOTEBOOK, "pos", Value::str(&a))?;
        t.commit().map(|_| ())
    }

    pub fn delete_notebook_entry(&mut self, id: &str) -> Result<(), String> {
        self.require(id, KIND)?;
        let mut t = self.intent("delete-notebook-entry");
        t.delete(KIND, id, SCOPE_NOTEBOOK);
        t.commit().map(|_| ())
    }

    pub fn restore_notebook_entry(&mut self, id: &str) -> Result<(), String> {
        if self.proj.entity_kind(id)?.as_deref() != Some(KIND) {
            return Err("no such entry".into());
        }
        let mut t = self.intent("restore-notebook-entry");
        t.restore(KIND, id, SCOPE_NOTEBOOK);
        t.commit().map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn results_are_kept_in_order_as_they_were() {
        let root = std::env::temp_dir().join(format!("wugs-notebook-{}", wugs_model::ulid()));
        let mut p = Project::open(&root, "prs_T").unwrap();
        let entry = |heading: &str, holds: &str, kept: &str| Entry { heading: heading.into(), holds: holds.into(), kept: kept.into(), from: "Signs".into(), said: "38 signs".into(), made: "2026-12-30".into(), version: "0.1.0".into(), ..Entry::default() };
        let a = p.add_to_notebook(&entry(" Signs ", "table", "Sign\tUses\nka\t3")).unwrap();
        let b = p.add_to_notebook(&entry("Plot", "svg", "<svg/>")).unwrap();
        let c = p.add_to_notebook(&entry("", "note", "ignored")).unwrap();
        let heads = |p: &Project| p.notebook().unwrap().into_iter().map(|e| e.id).collect::<Vec<_>>();
        assert_eq!(heads(&p), [a.clone(), b.clone(), c.clone()]);
        let first = p.notebook().unwrap().remove(0);
        assert_eq!((first.heading.as_str(), first.kept.as_str(), first.from.as_str()), ("Signs", "Sign\tUses\nka\t3", "Signs"));
        assert_eq!(p.notebook().unwrap()[2].kept, "");
        for bad in [entry("x", "script", "y"), entry("x", "table", "  "), entry("x", "svg", &"x".repeat(MAX_KEPT + 1))] {
            assert!(p.add_to_notebook(&bad).is_err());
        }
        p.move_notebook_entry(&c, true).unwrap();
        p.move_notebook_entry(&c, true).unwrap();
        p.move_notebook_entry(&c, true).unwrap();
        assert_eq!(heads(&p), [c.clone(), a.clone(), b.clone()]);
        p.move_notebook_entry(&c, false).unwrap();
        assert_eq!(heads(&p), [a.clone(), c.clone(), b.clone()]);
        p.set_notebook_words(&a, Some("Signs of the text"), Some("Too many for an alphabet.")).unwrap();
        let ops = p.log.read_all().unwrap().ops.len();
        p.set_notebook_words(&a, Some("Signs of the text "), Some("Too many for an alphabet.")).unwrap();
        assert_eq!(p.log.read_all().unwrap().ops.len(), ops, "the same words write nothing");
        p.delete_notebook_entry(&b).unwrap();
        assert_eq!(heads(&p).len(), 2);
        p.restore_notebook_entry(&b).unwrap();
        // All of it in its own scope, and there after a replay.
        assert!(p.log.read_all().unwrap().ops.iter().filter(|o| o.entity == KIND).all(|o| o.scope == SCOPE_NOTEBOOK));
        let before = p.notebook().unwrap();
        p.replay().unwrap();
        assert_eq!(p.notebook().unwrap(), before);
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn two_entries_in_one_place_can_still_be_ordered() {
        let root = std::env::temp_dir().join(format!("wugs-notebook-{}", wugs_model::ulid()));
        let mut p = Project::open(&root, "prs_T").unwrap();
        let mut t = p.intent("keep-in-notebook");
        for h in ["one", "two"] {
            t.create(KIND, "nbk", SCOPE_NOTEBOOK, vec![("pos", Value::str("00000000")), ("holds", Value::str("note")), ("heading", Value::str(h))]);
        }
        t.commit().unwrap();
        for up in [true, false, false, true] {
            let ids: Vec<String> = p.notebook().unwrap().into_iter().map(|e| e.id).collect();
            let (at, to) = if up { (1, 0) } else { (0, 1) };
            p.move_notebook_entry(&ids[at], up).unwrap();
            assert_eq!(p.notebook().unwrap()[to].id, ids[at], "up: {up}");
        }
        std::fs::remove_dir_all(&root).ok();
    }
}
