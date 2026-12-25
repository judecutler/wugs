//! Readings (the Glyphs kit's Readings panel): hypotheses about what a
//! script's signs stand for, and the tests run on them. Each reading is its
//! own project setting `reading:<FNV-1a of the folded name>` and each test
//! `reading-test:<its id>`, holding JSON, so two people working on two
//! readings never overwrite each other and every test anyone ran is counted
//! once. A deleted reading's tests stay: trying and dropping a reading is a
//! try all the same. The reading and the statistics are in the webview
//! (`src/glyphs/readings.ts`); here they are only checked, bounded and kept.

use serde::{Deserialize, Serialize};

use crate::session::{project, Session};

const PREFIX: &str = "reading:";
const TEST_PREFIX: &str = "reading-test:";
/// The longest name kept (characters).
const MAX_NAME: usize = 80;
/// What one setting holds, less room for the JSON around it.
const MAX_BYTES: usize = 60 * 1024;

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    pub name: String,
    /// `letters` or `pieces`, as the Signs panel cuts words.
    pub mode: String,
    pub values: String,
    #[serde(default)]
    pub made_from: String,
    #[serde(default)]
    pub candidates: String,
    #[serde(default)]
    pub note: String,
    /// The track it reads; empty = every transcription track.
    #[serde(default)]
    pub track: String,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tried {
    /// 16 hex digits naming the words read, the values, the candidates and the comparison.
    pub id: String,
    pub reading: String,
    pub when: String,
    /// `exact`, `near` or `consonants`: words found among candidates; `grid`: tied signs that agree.
    pub how: String,
    pub found: u32,
    pub words: u32,
    pub expected: f64,
    pub p: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Readings {
    pub readings: Vec<Reading>,
    /// Newest first.
    pub tried: Vec<Tried>,
}

fn key_of(name: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in wugs_model::fold_key(name).bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{PREFIX}{h:016x}")
}

/// Every reading by name, and every test run.
pub fn list(session: &mut Session) -> Result<Readings, String> {
    let p = project(session)?;
    let mut readings: Vec<Reading> = p.settings_with_prefix(PREFIX)?.into_iter().filter_map(|(_, v)| serde_json::from_str(&v).ok()).collect();
    readings.sort_by_key(|r| wugs_model::fold_key(&r.name));
    let mut tried: Vec<Tried> = p.settings_with_prefix(TEST_PREFIX)?.into_iter().filter_map(|(_, v)| serde_json::from_str(&v).ok()).collect();
    tried.sort_by(|a, b| b.when.cmp(&a.when).then_with(|| a.id.cmp(&b.id)));
    Ok(Readings { readings, tried })
}

/// Keep a reading under its name. `was` is the name it had: a renamed reading
/// moves, and a name another reading has is refused, never overwritten.
pub fn save(session: &mut Session, reading: Reading, was: Option<&str>) -> Result<Readings, String> {
    let p = project(session)?;
    let name = p.proj.nfc(&reading.name.split_whitespace().collect::<Vec<_>>().join(" "));
    if name.is_empty() {
        return Err("Give the reading a name.".into());
    }
    if name.chars().count() > MAX_NAME {
        return Err(format!("A reading's name is at most {MAX_NAME} characters."));
    }
    if !["letters", "pieces"].contains(&reading.mode.as_str()) {
        return Err(format!("{:?} is not a way to cut words into signs", reading.mode));
    }
    let key = key_of(&name);
    let old = was.map(key_of);
    let there = p.setting(&key)?.unwrap_or_default();
    if old.as_deref() != Some(key.as_str()) && !there.is_empty() {
        return Err(format!("There is a reading named «{name}» already."));
    }
    let nfc = |s: &str| p.proj.nfc(s.trim_end()).replace("\r\n", "\n");
    let clean = Reading { name: name.clone(), mode: reading.mode.clone(), values: nfc(&reading.values), made_from: nfc(&reading.made_from), candidates: nfc(&reading.candidates), note: nfc(&reading.note), track: reading.track.clone() };
    let value = serde_json::to_string(&clean).map_err(|e| e.to_string())?;
    if value.len() > MAX_BYTES {
        return Err("The reading is too long to keep with the project (60 KB at most). A long list of candidate words can go in the lexicon instead.".into());
    }
    if there != value {
        p.set_setting(&key, &value)?;
    }
    if let Some(old) = old.filter(|o| *o != key) {
        if p.setting(&old)?.is_some_and(|v| !v.is_empty()) {
            p.set_setting(&old, "")?;
        }
    }
    list(session)
}

/// Forget a reading. The tests run on it stay counted.
pub fn delete(session: &mut Session, name: &str) -> Result<Readings, String> {
    let p = project(session)?;
    let key = key_of(name);
    if p.setting(&key)?.is_some_and(|v| !v.is_empty()) {
        p.set_setting(&key, "")?;
    }
    list(session)
}

/// Count a test; the same test run again is not a new try.
pub fn tried(session: &mut Session, test: Tried) -> Result<Readings, String> {
    let p = project(session)?;
    if test.id.len() != 16 || !test.id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("That is not a test's id.".into());
    }
    if !["exact", "near", "consonants", "grid"].contains(&test.how.as_str()) || !test.p.is_finite() || !test.expected.is_finite() || test.when.len() > 40 {
        return Err("The test's result does not read.".into());
    }
    let key = format!("{TEST_PREFIX}{}", test.id);
    if p.setting(&key)?.unwrap_or_default().is_empty() {
        let reading: String = p.proj.nfc(&test.reading).chars().take(MAX_NAME).collect();
        let value = serde_json::to_string(&Tried { reading, ..test }).map_err(|e| e.to_string())?;
        p.set_setting(&key, &value)?;
    }
    list(session)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(name: &str, values: &str) -> Reading {
        Reading { name: name.into(), mode: "pieces".into(), values: values.into(), made_from: String::new(), candidates: String::new(), note: String::new(), track: String::new() }
    }

    #[test]
    fn readings_are_kept_renamed_and_forgotten_and_tests_stay_counted() {
        let dir = std::env::temp_dir().join(format!("wugs-readings-{}", wugs_model::ulid()));
        let mut s: Session = None;
        crate::session::create_project(&mut s, dir.to_str().unwrap(), "prs_Ana").unwrap();
        assert!(save(&mut s, reading(" ", "ko = ko"), None).is_err());
        assert!(save(&mut s, Reading { mode: "runes".into(), ..reading("x", "") }, None).is_err());
        let r = save(&mut s, reading(" As  Greek ", "ko = ko\r\nno = e\u{301}\n\n"), None).unwrap();
        assert_eq!((r.readings[0].name.as_str(), r.readings[0].values.as_str()), ("As Greek", "ko = ko\nno = é"));
        // Another reading's name is refused; the same reading may keep its own, capitals aside.
        assert!(save(&mut s, reading("as greek", "ko = x"), None).is_err());
        assert_eq!(save(&mut s, reading("as greek", "ko = x"), Some("As Greek")).unwrap().readings.len(), 1);
        // A new name moves it.
        let r = save(&mut s, reading("As Luwian", "ko = x"), Some("as greek")).unwrap();
        assert_eq!(r.readings.iter().map(|x| x.name.as_str()).collect::<Vec<_>>(), ["As Luwian"]);
        assert!(save(&mut s, reading("Long", &"x".repeat(70_000)), None).is_err());

        let test = |id: &str, when: &str| Tried { id: id.into(), reading: "As Luwian".into(), when: when.into(), how: "exact".into(), found: 3, words: 40, expected: 2.5, p: 0.4 };
        assert!(tried(&mut s, test("nope", "2026-12-26 03:00")).is_err());
        assert!(tried(&mut s, Tried { p: f64::NAN, ..test("00000000000000ff", "2026-12-26 03:00") }).is_err());
        tried(&mut s, test("00000000000000ff", "2026-12-26 03:00")).unwrap();
        tried(&mut s, test("00000000000000ff", "2026-12-26 04:00")).unwrap();
        assert!(tried(&mut s, Tried { how: "stars".into(), ..test("00000000000000ee", "2026-12-26 04:30") }).is_err());
        let r = tried(&mut s, Tried { how: "grid".into(), ..test("00000000000000aa", "2026-12-26 05:00") }).unwrap();
        assert_eq!(r.tried.iter().map(|t| t.when.as_str()).collect::<Vec<_>>(), ["2026-12-26 05:00", "2026-12-26 03:00"]);
        // Dropping the reading does not uncount what was tried.
        let r = delete(&mut s, "AS LUWIAN").unwrap();
        assert_eq!((r.readings.len(), r.tried.len()), (0, 2));
        drop(s);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
