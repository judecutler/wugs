//! The Notebook panel's commands: every one returns the whole notebook.

use serde::{Deserialize, Serialize};
use wugs_core::notebook::Entry;

use crate::session::{self, Session};

const TITLE: &str = "notebook-title";
const BY: &str = "notebook-by";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EntryView {
    pub id: String,
    pub heading: String,
    pub note: String,
    pub holds: String,
    pub kept: String,
    pub from: String,
    pub said: String,
    pub made: String,
    pub version: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookView {
    pub title: String,
    pub by: String,
    pub entries: Vec<EntryView>,
}

pub fn view(s: &mut Session) -> Result<NotebookView, String> {
    let p = session::project(s)?;
    let entries = p.notebook()?.into_iter().map(|e| EntryView { id: e.id, heading: e.heading, note: e.note, holds: e.holds, kept: e.kept, from: e.from, said: e.said, made: e.made, version: e.version }).collect();
    Ok(NotebookView { title: p.setting(TITLE)?.unwrap_or_default(), by: p.setting(BY)?.unwrap_or_default(), entries })
}

/// Keep an entry; the version is this program's own, whatever was sent.
pub fn add(s: &mut Session, e: EntryView) -> Result<NotebookView, String> {
    session::project(s)?.add_to_notebook(&Entry { id: String::new(), heading: e.heading, note: e.note, holds: e.holds, kept: e.kept, from: e.from, said: e.said, made: e.made, version: env!("CARGO_PKG_VERSION").into() })?;
    view(s)
}

pub fn set_words(s: &mut Session, id: &str, heading: Option<&str>, note: Option<&str>) -> Result<NotebookView, String> {
    session::project(s)?.set_notebook_words(id, heading, note)?;
    view(s)
}

pub fn set_front(s: &mut Session, title: &str, by: &str) -> Result<NotebookView, String> {
    let p = session::project(s)?;
    for (key, v) in [(TITLE, title), (BY, by)] {
        let v = p.proj.nfc(&v.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect::<String>());
        if p.setting(key)?.unwrap_or_default() != v {
            p.set_setting(key, &v)?;
        }
    }
    view(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_result_is_kept_with_its_words_and_survives_a_reopen() {
        let dir = std::env::temp_dir().join(format!("wugs-notebook-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut session: Session = None;
        crate::sample::open_sample(&mut session, &dir, "tester").unwrap();
        assert!(view(&mut session).unwrap().entries.is_empty());
        let kept = "word\tcount\nwʌn\t1";
        // The program names its own version, whatever a caller says.
        let v = add(&mut session, EntryView { holds: "table".into(), kept: kept.into(), from: "Frequencies".into(), version: "9.9".into(), ..EntryView::default() }).unwrap();
        assert_eq!(v.entries.len(), 1);
        assert_eq!(v.entries[0].version, env!("CARGO_PKG_VERSION"));
        let id = v.entries[0].id.clone();
        set_words(&mut session, &id, None, Some("One of each.")).unwrap();
        set_front(&mut session, "  Counting\n to six ", "J. C.").unwrap();
        // The same words again write nothing.
        let before = session::project(&mut session).unwrap().proj.max_hlc().unwrap();
        set_front(&mut session, "Counting to six", "J. C.").unwrap();
        assert_eq!(session::project(&mut session).unwrap().proj.max_hlc().unwrap(), before);

        session = None;
        crate::sample::open_sample(&mut session, &dir, "tester").unwrap();
        let v = view(&mut session).unwrap();
        assert_eq!((v.title.as_str(), v.by.as_str()), ("Counting to six", "J. C."));
        assert_eq!((v.entries[0].kept.as_str(), v.entries[0].note.as_str()), (kept, "One of each."));
        drop(session);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
