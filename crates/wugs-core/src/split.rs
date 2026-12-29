//! One recording, several texts (docs/design/EDITOR.md): the part of a text
//! after a moment becomes a text of its own. The recording is not touched:
//! both texts point at it, and each remembers its `span` of it.
//!
//! A text's parts live in the text's own scope, so they cannot simply be
//! moved: what goes to the new text is written there again, whole (its
//! words, glosses, translations, notes and topics, and what a machine wrote
//! that nobody has checked), and the old copies are deleted. The new text is
//! written first, so a crash between the two leaves everything twice rather
//! than losing any of it.

use std::collections::{BTreeMap, BTreeSet};

use wugs_model::{new_id, Value};

use crate::{Project, SCOPE_LEXICON};

/// A text's part of its recording, in ms; an open end is the recording's.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Span {
    pub start: f64,
    pub end: Option<f64>,
}

/// What a split wrote, and all its undo needs.
#[derive(Clone, Debug, PartialEq)]
pub struct Split {
    pub text: String,
    pub new_text: String,
    /// The segments that went, as (old id, new id).
    pub moved: Vec<(String, String)>,
    /// The first text's span before.
    pub before: Option<Span>,
    /// Ops in the new text's scope once it was written: more means it was edited.
    pub ops: i64,
}

fn span_value(s: Option<Span>) -> Value {
    match s {
        None => Value::Null,
        Some(s) => Value::obj(vec![("start", Value::Num(s.start)), ("end", s.end.map_or(Value::Null, Value::Num))]),
    }
}

/// `v` with every id in `to` replaced, however deep.
fn renamed(v: &Value, to: &BTreeMap<String, String>) -> Value {
    match v {
        Value::Str(s) => to.get(s).map_or_else(|| v.clone(), |n| Value::str(n)),
        Value::Arr(items) => Value::Arr(items.iter().map(|i| renamed(i, to)).collect()),
        Value::Obj(fields) => Value::Obj(fields.iter().map(|(k, i)| (k.clone(), renamed(i, to))).collect()),
        _ => v.clone(),
    }
}

impl Project {
    /// The part of its recording a text is about; None for all of it.
    pub fn text_span(&self, text: &str) -> Result<Option<Span>, String> {
        Ok(self.proj.field(text, "span")?.and_then(|(v, _)| {
            let start = v.get("start").and_then(Value::as_f64)?;
            Some(Span { start, end: v.get("end").and_then(Value::as_f64) })
        }))
    }

    /// The segments of `text` that go when it is split at `at` ms: the timed
    /// ones that start there or later, and whatever hangs from one of them
    /// (its translation goes with a sentence, timed or not). A segment
    /// across the moment stays.
    fn going(&self, text: &str, at: f64) -> Result<Vec<String>, String> {
        let all = self.proj.ordered_children("text", text, "segment")?;
        let mut parent = BTreeMap::new();
        let mut late = BTreeSet::new();
        for s in &all {
            match self.proj.field_str(s, "parent")?.filter(|p| all.contains(p)) {
                Some(p) => {
                    parent.insert(s.clone(), p);
                }
                None if self.proj.field_num(s, "start")?.is_some_and(|b| b >= at) => {
                    late.insert(s.clone());
                }
                None => {}
            }
        }
        let goes = |s: &String| {
            // At most as many steps as there are segments: a loop of parents ends.
            let mut at = s;
            for _ in 0..all.len() {
                match parent.get(at) {
                    Some(p) => at = p,
                    None => return late.contains(at),
                }
            }
            false
        };
        Ok(all.iter().filter(|s| goes(s)).cloned().collect())
    }

    /// How many segments a split at `at` ms would move.
    pub fn split_moves(&self, text: &str, at: f64) -> Result<usize, String> {
        self.require(text, "text")?;
        let going = self.going(text, at)?;
        let mut n = 0;
        for s in &going {
            n += usize::from(self.proj.field_str(s, "parent")?.filter(|p| !p.is_empty()).is_none());
        }
        Ok(n)
    }

    /// Make the part of `text` from `at` ms on a new text called `title`, on
    /// the same recording, with the same details and sharing level.
    pub fn split_text(&mut self, text: &str, at: f64, title: &str) -> Result<Split, String> {
        self.require(text, "text")?;
        let title = self.proj.nfc(&title.split_whitespace().collect::<Vec<_>>().join(" "));
        if title.is_empty() {
            return Err("The new text needs a title.".into());
        }
        let before = self.text_span(text)?;
        let whole = before.unwrap_or(Span { start: 0.0, end: None });
        if !at.is_finite() || at <= whole.start || whole.end.is_some_and(|e| at >= e) {
            return Err("Put the playhead inside this text's part of the recording first.".into());
        }
        let going = self.going(text, at)?;

        // Everything that goes, and its new id.
        let mut parts: Vec<(&str, String)> = Vec::new();
        for s in &going {
            parts.push(("segment", s.clone()));
            for t in self.proj.children_by_ref("segment", s, "token")? {
                for m in self.proj.children_by_ref("token", &t, "morph")? {
                    parts.push(("morph", m));
                }
                parts.push(("token", t));
            }
            for a in self.proj.children_by_ref("target", s, "annotation")? {
                parts.push(("annotation", a));
            }
        }
        let gone: BTreeSet<&str> = parts.iter().map(|(_, id)| id.as_str()).collect();
        if self.proj.open_conflicts()?.iter().any(|c| gone.contains(c.target.as_str())) {
            return Err("Something in the part to split off has a conflict to settle first (Conflicts panel).".into());
        }
        let new_text = new_id("txt");
        let mut ids: BTreeMap<String, String> = parts.iter().map(|(kind, id)| (id.clone(), new_id(match *kind { "segment" => "seg", "token" => "tok", "morph" => "mor", _ => "ann" }))).collect();
        ids.insert(text.to_string(), new_text.clone());

        let mut head: Vec<(String, Value)> = Vec::new();
        for (field, value) in self.proj.fields_of(text)? {
            // A sharing level has its own write; an import's own marks stay with the text it made.
            if !matches!(field.as_str(), "title" | "span" | "access") && !(field.starts_with("x.") && field != "x.sentence-list") {
                head.push((field, value));
            }
        }
        head.push(("title".into(), Value::str(&title)));
        head.push(("span".into(), span_value(Some(Span { start: at, end: whole.end }))));
        let access = self.proj.field_str(text, "access")?;
        let mut t = self.intent("split-text");
        t.create_with_id("text", &new_text, &new_text, head.iter().map(|(k, v)| (k.as_str(), v.clone())).collect());
        t.commit()?;
        // Before anything of its own is written, so it is never more open than it was.
        if let Some(level) = access {
            self.set_access(&new_text, &level)?;
        }

        // Each part's fields under their new names. A field named after the
        // op that wrote a value (`x.asr:<op>`: a machine wrote this and
        // nobody has checked it) is named after the op that writes it now.
        struct Part {
            kind: &'static str,
            id: String,
            fields: Vec<(String, Value)>,
            by_op: Vec<(String, Value)>,
        }
        let mut writes: Vec<Part> = Vec::new();
        for (kind, old) in &parts {
            let mut open = Vec::new();
            for f in ["content", "analysis"] {
                open.extend(self.proj.open_version_ops(old, f)?);
            }
            let (mut fields, mut by_op) = (Vec::new(), Vec::new());
            for (field, value) in self.proj.fields_of(old)? {
                let value = renamed(&value, &ids);
                match field.rsplit_once(':').filter(|(_, op)| open.iter().any(|o| o == op)) {
                    Some((name, _)) => by_op.push((name.to_string(), value)),
                    None => fields.push((field, value)),
                }
            }
            let kind = match *kind {
                "segment" => "segment",
                "token" => "token",
                "morph" => "morph",
                _ => "annotation",
            };
            writes.push(Part { kind, id: ids[old].clone(), fields, by_op });
        }
        if !writes.is_empty() {
            let mut t = self.intent("split-text");
            for p in &writes {
                t.create_with_id(p.kind, &p.id, &new_text, p.fields.iter().map(|(k, v)| (k.as_str(), v.clone())).collect());
                let op = t.last_op_id().unwrap_or_default().to_string();
                for (name, value) in &p.by_op {
                    t.set(p.kind, &p.id, &new_text, &format!("{name}:{op}"), value.clone())?;
                }
            }
            t.commit()?;
        }
        let ops = self.proj.ops_in_scope(&new_text)?;

        let mut t = self.intent("split-text").resolving();
        t.set("text", text, text, "span", span_value(Some(Span { start: whole.start, end: Some(at) })))?;
        for s in &going {
            t.delete("segment", s, text);
        }
        t.commit()?;
        let moved: Vec<(String, String)> = going.iter().map(|s| (s.clone(), ids[s].clone())).collect();
        self.repoint_examples(moved.iter().map(|(a, b)| (a.as_str(), b.as_str())))?;
        Ok(Split { text: text.into(), new_text, moved, before, ops })
    }

    /// Lexicon examples taken from a sentence follow it to its new id.
    fn repoint_examples<'a>(&mut self, moved: impl Iterator<Item = (&'a str, &'a str)>) -> Result<(), String> {
        let mut sets = Vec::new();
        for (from, to) in moved {
            for x in self.proj.children_by_ref("source", from, "example")? {
                sets.push((x, to));
            }
        }
        if sets.is_empty() {
            return Ok(());
        }
        let mut t = self.intent("split-text");
        for (x, to) in sets {
            t.set("example", &x, SCOPE_LEXICON, "source", Value::str(to))?;
        }
        t.commit().map(|_| ())
    }

    /// Put a split back: the new text is deleted and the segments that went
    /// return. Refused once the new text was edited, here or anywhere.
    pub fn unsplit_text(&mut self, s: &Split) -> Result<(), String> {
        self.require(&s.text, "text")?;
        self.require(&s.new_text, "text")?;
        if self.proj.ops_in_scope(&s.new_text)? != s.ops {
            return Err("The new text was edited since, so the split stays. To undo it by hand, delete one of the two texts.".into());
        }
        let mut t = self.intent("unsplit-text").resolving();
        for (old, _) in &s.moved {
            t.restore("segment", old, &s.text);
        }
        t.set("text", &s.text, &s.text, "span", span_value(s.before))?;
        t.commit()?;
        self.delete_texts(std::slice::from_ref(&s.new_text))?;
        self.repoint_examples(s.moved.iter().map(|(a, b)| (b.as_str(), a.as_str())))
    }
}
