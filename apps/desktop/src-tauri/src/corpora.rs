//! Ready-made corpora (roadmap 75): for many languages somebody has already
//! collected and cleaned text from the web, and bringing that in takes
//! minutes. Two shapes cover most of what is published:
//!
//! - the **Leipzig Corpora Collection**: a `.tar.gz` (or its unpacked
//!   `…-sentences.txt`) of up to a million sentences in random order, with
//!   lists saying which address each came from;
//! - **JSON Lines** (`.jsonl`, also `.gz` and `.zst`): a document a line, as
//!   MADLAD-400, HPLT, OSCAR and most Common Crawl sets are given out.
//!
//! The person downloads the file themselves, so its terms are theirs to
//! accept. It is read as a stream off the session thread and never whole
//! into memory; texts are written in small groups, so a stopped import
//! keeps what it finished, and the same import again adds only the rest.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use wugs_core::WrittenRow;

use crate::interchange::plural;
use crate::langid::{Model, Verdict};
use crate::session::{self, Session};

/// Each document is a text with a sync scope, and so a log folder, of its own.
pub const MAX_DOCUMENTS: usize = 5000;
/// A list of loose sentences is cut into texts of this many.
const SENTENCES_A_TEXT: usize = 500;
/// The largest Leipzig corpus on offer.
pub const MAX_SENTENCES: usize = 1_000_000;
/// Documents judged for the preview: enough for a share, quick on any file.
const JUDGED: usize = 1000;
/// A longer line is no document but a damaged or hostile file.
const MAX_LINE: usize = 16 << 20;
/// Sentences written before the session thread is let go for other work.
const GROUP: usize = 2000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Shape {
    Leipzig,
    JsonLines,
}

/// One document, or one sentence of a sentence list.
#[derive(Debug, Clone, Default, PartialEq)]
struct Item {
    title: String,
    text: String,
    url: String,
    date: String,
    licence: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub shape: Shape,
    pub name: String,
    /// Documents, or sentences for a sentence list.
    pub items: usize,
    pub words: usize,
    /// Lines that are no document: damaged, too long or with no text.
    pub unread: usize,
    /// What the file or its publisher says; empty when nothing does.
    pub licence: String,
    /// The start of the first few.
    pub first: Vec<String>,
    /// The most one import takes.
    pub most: usize,
    /// How the first documents read beside the project's own texts; none
    /// for loose sentences (too short to judge) or a project with little text.
    pub reads: Option<Reads>,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reads {
    pub judged: usize,
    pub like: usize,
    pub unsure: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asked {
    pub path: String,
    /// How many documents or sentences.
    pub take: usize,
    /// Spread over the whole file, not the first ones.
    pub random: bool,
    pub licence: String,
    /// Leave out what reads like another language than the project's texts.
    #[serde(default)]
    pub ours_only: bool,
    /// The person's own date, for "accessed".
    pub date: String,
}

fn file_name(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

/// The file's name without what says how it is packed.
fn corpus_name(path: &Path) -> String {
    let mut n = file_name(path);
    for end in [".gz", ".zst", ".tgz", ".tar", ".jsonl", ".ndjson", ".json", ".txt", "-sentences", "_sentences"] {
        if n.len() > end.len() && n.to_ascii_lowercase().ends_with(end) {
            n.truncate(n.len() - end.len());
        }
    }
    n
}

/// Leipzig names a corpus language, kind, year and size: `sun_wikipedia_2021_300K`.
fn leipzig_id(name: &str) -> String {
    match name.rsplit_once('_') {
        Some((id, size)) if size.len() > 1 && size.ends_with(['K', 'M']) && size[..size.len() - 1].bytes().all(|b| b.is_ascii_digit()) => id.to_string(),
        _ => name.to_string(),
    }
}

fn shape_of(path: &Path) -> Result<Shape, String> {
    let n = file_name(path).to_ascii_lowercase();
    let bare = n.strip_suffix(".gz").or_else(|| n.strip_suffix(".zst")).unwrap_or(&n);
    if n.ends_with(".tgz") || bare.ends_with(".tar") || member(bare) == Some(Member::Sentences) {
        Ok(Shape::Leipzig)
    } else if [".jsonl", ".ndjson", ".json"].iter().any(|e| bare.ends_with(e)) {
        Ok(Shape::JsonLines)
    } else if n.ends_with(".parquet") {
        Err(format!("«{}» is a Parquet file, which wugs cannot read. Many datasets offer the same text as .jsonl or .jsonl.gz.", file_name(path)))
    } else {
        Err(format!("«{}» is not a kind of corpus wugs knows: a Leipzig download (.tar.gz) or a file of JSON Lines (.jsonl, .jsonl.gz, .jsonl.zst). Other files go through Import a file…", file_name(path)))
    }
}

fn open(path: &Path) -> Result<Box<dyn Read>, String> {
    let say = |e: std::io::Error| format!("«{}» could not be opened: {e}", file_name(path));
    let f = BufReader::with_capacity(1 << 16, File::open(path).map_err(say)?);
    let n = file_name(path).to_ascii_lowercase();
    Ok(if n.ends_with(".gz") || n.ends_with(".tgz") {
        // Large sets are often several gzip files joined.
        Box::new(flate2::bufread::MultiGzDecoder::new(f))
    } else if n.ends_with(".zst") {
        Box::new(Zst(Some(f), None))
    } else {
        Box::new(f)
    })
}

/// A zstd file may be several frames one after another; the decoder reads one.
struct Zst<R: BufRead>(Option<R>, Option<Box<ruzstd::decoding::StreamingDecoder<R, ruzstd::decoding::FrameDecoder>>>);
impl<R: BufRead> Read for Zst<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        loop {
            if self.1.is_none() {
                let Some(mut r) = self.0.take() else { return Ok(0) };
                if r.fill_buf()?.is_empty() {
                    return Ok(0);
                }
                self.1 = Some(Box::new(ruzstd::decoding::StreamingDecoder::new(r).map_err(|e| std::io::Error::other(e.to_string()))?));
            }
            let n = self.1.as_mut().expect("just made").read(buf)?;
            if n > 0 || buf.is_empty() {
                return Ok(n);
            }
            self.0 = self.1.take().map(|d| d.into_inner());
        }
    }
}

/// Each line, without its end; one over the limit comes as None. `f` says whether to go on.
fn lines(r: impl Read, mut f: impl FnMut(Option<&str>) -> Result<bool, String>) -> Result<(), String> {
    let mut r = BufReader::with_capacity(1 << 16, r);
    let mut line: Vec<u8> = Vec::new();
    let mut long = false;
    loop {
        let (used, ended, over) = {
            let b = r.fill_buf().map_err(|e| format!("The file is damaged or cut short: {e}"))?;
            if b.is_empty() {
                (0, true, true)
            } else {
                let (n, end) = b.iter().position(|c| *c == b'\n').map_or((b.len(), false), |i| (i + 1, true));
                if !long && line.len() + n <= MAX_LINE {
                    line.extend_from_slice(&b[..n]);
                } else {
                    long = true;
                }
                (n, end, false)
            }
        };
        r.consume(used);
        if ended {
            if long {
                if !f(None)? {
                    return Ok(());
                }
            } else {
                let text = String::from_utf8_lossy(&line);
                let text = text.trim_start_matches('\u{feff}').trim_end_matches(['\n', '\r']);
                if !text.trim().is_empty() && !f(Some(text))? {
                    return Ok(());
                }
            }
            line.clear();
            long = false;
        }
        if over {
            return Ok(());
        }
    }
}

// ---------------------------------------------------------------- JSON Lines

/// The first of these names that holds text, at the top or one level down
/// (OSCAR keeps the address under `warc_headers`, others under `metadata`).
fn named(v: &serde_json::Value, names: &[&str]) -> String {
    let say = |v: &serde_json::Value| match v {
        serde_json::Value::String(s) => s.trim().to_string(),
        _ => String::new(),
    };
    for n in names {
        if let Some(s) = v.get(n).map(say).filter(|s| !s.is_empty()) {
            return s;
        }
    }
    for inner in ["warc_headers", "metadata", "meta"] {
        if let Some(m) = v.get(inner) {
            for n in names {
                if let Some(s) = m.get(n).map(say).filter(|s| !s.is_empty()) {
                    return s;
                }
            }
        }
    }
    String::new()
}

fn document(line: &str) -> Option<Item> {
    let v: serde_json::Value = serde_json::from_str(line).ok().filter(serde_json::Value::is_object)?;
    let mut text = named(&v, &["text", "content", "raw_content", "document", "sentence"]);
    // MADLAD-400 writes a line break as a backslash and an n.
    if !text.contains('\n') && text.contains("\\n") {
        text = text.replace("\\n", "\n");
    }
    if text.is_empty() {
        return None;
    }
    let url = named(&v, &["url", "u", "uri", "warc-target-uri", "source_url", "link"]);
    let mut date = named(&v, &["date", "timestamp", "ts", "warc-date", "published", "created"]);
    // The day is enough, when it is written as one.
    if date.len() > 10 && date.is_char_boundary(10) && wugs_core::field_sessions::valid_date(&date[..10]) {
        date.truncate(10);
    }
    Some(Item { title: named(&v, &["title", "headline"]), text, url, date, licence: named(&v, &["license", "licence", "license_abbr"]) })
}

// ---------------------------------------------------------------- Leipzig

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Member {
    Sentences,
    Sources,
    Which,
}

fn member(name: &str) -> Option<Member> {
    let n = name.rsplit(['/', '\\']).next().unwrap_or(name).to_ascii_lowercase();
    // macOS adds a shadow of each file to an archive it packs.
    if n.starts_with("._") {
        return None;
    }
    let ends = |w: &str| n.ends_with(&format!("-{w}.txt")) || n.ends_with(&format!("_{w}.txt")) || n == format!("{w}.txt");
    if ends("sentences") {
        Some(Member::Sentences)
    } else if ends("sources") {
        Some(Member::Sources)
    } else if ends("inv_so") {
        Some(Member::Which)
    } else {
        None
    }
}

/// Hand each list the corpus has to `f`, from the archive or the unpacked folder.
fn members(path: &Path, f: &mut dyn FnMut(Member, &mut dyn Read) -> Result<(), String>) -> Result<(), String> {
    if file_name(path).to_ascii_lowercase().ends_with(".txt") {
        let base = corpus_name(path);
        let dir = path.parent().unwrap_or(Path::new("."));
        let mut beside: Vec<PathBuf> = std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten().map(|e| e.path()).filter(|p| p != path && file_name(p).starts_with(&base)).collect();
        beside.sort();
        f(Member::Sentences, &mut open(path)?)?;
        for p in beside {
            if let Some(m) = member(&file_name(&p)).filter(|m| *m != Member::Sentences) {
                f(m, &mut open(&p)?)?;
            }
        }
        return Ok(());
    }
    let bad = |e: std::io::Error| format!("«{}» is damaged or is no archive: {e}", file_name(path));
    let mut archive = tar::Archive::new(open(path)?);
    for entry in archive.entries().map_err(bad)? {
        let mut entry = entry.map_err(bad)?;
        // Read in place; nothing of the archive is ever written to disk.
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let name = entry.path().map_err(bad)?.to_string_lossy().into_owned();
        if let Some(m) = member(&name) {
            f(m, &mut entry)?;
        }
    }
    Ok(())
}

/// Where each sentence came from: address and date by sentence number.
fn origins(path: &Path) -> Result<(HashMap<u32, (String, String)>, HashMap<u32, u32>), String> {
    let (mut sources, mut which) = (HashMap::new(), HashMap::new());
    members(path, &mut |m, r| match m {
        Member::Sentences => Ok(()),
        Member::Sources => lines(r, |l| {
            let mut c = l.unwrap_or("").split('\t');
            if let (Some(id), Some(url)) = (c.next().and_then(|i| i.trim().parse().ok()), c.next()) {
                sources.insert(id, (url.trim().to_string(), c.next().unwrap_or("").trim().to_string()));
            }
            Ok(sources.len() < MAX_SENTENCES * 2)
        }),
        Member::Which => lines(r, |l| {
            let mut c = l.unwrap_or("").split('\t').map(|x| x.trim().parse::<u32>());
            if let (Some(Ok(source)), Some(Ok(sentence))) = (c.next(), c.next()) {
                which.entry(sentence).or_insert(source);
            }
            Ok(which.len() < MAX_SENTENCES * 2)
        }),
    })?;
    Ok((sources, which))
}

/// Every item in the file's own order; None for a line that is none.
fn each(path: &Path, shape: Shape, with_origins: bool, mut f: impl FnMut(Option<Item>) -> Result<bool, String>) -> Result<(), String> {
    match shape {
        Shape::JsonLines => lines(open(path)?, |l| f(l.and_then(document))),
        Shape::Leipzig => {
            let (sources, which) = if with_origins { origins(path)? } else { Default::default() };
            let mut found = false;
            members(path, &mut |m, r| {
                if m != Member::Sentences || found {
                    return Ok(());
                }
                found = true;
                lines(r, |l| {
                    let item = l.and_then(|l| l.split_once('\t')).and_then(|(id, s)| Some((id.trim().parse::<u32>().ok()?, s.trim()))).filter(|(_, s)| !s.is_empty()).map(|(id, s)| {
                        let (url, date) = which.get(&id).and_then(|s| sources.get(s)).cloned().unwrap_or_default();
                        Item { text: s.to_string(), url, date, ..Item::default() }
                    });
                    f(item)
                })
            })?;
            if found { Ok(()) } else { Err(format!("«{}» holds no list of sentences (…-sentences.txt), so it is not a Leipzig corpus.", file_name(path))) }
        }
    }
}

pub fn preview(path: &Path, model: Option<&Model>) -> Result<Preview, String> {
    let shape = shape_of(path)?;
    let model = model.filter(|_| shape == Shape::JsonLines);
    let mut reads = model.map(|_| Reads::default());
    let (mut items, mut words, mut unread, mut first, mut licences) = (0, 0, 0, Vec::new(), BTreeSet::new());
    each(path, shape, false, |item| {
        let Some(i) = item else {
            unread += 1;
            return Ok(true);
        };
        items += 1;
        words += i.text.lines().map(|l| wugs_model::words_of(l).len()).sum::<usize>();
        if let (Some(m), Some(r)) = (model, reads.as_mut().filter(|r| r.judged < JUDGED)) {
            r.judged += 1;
            match m.read(&i.text.lines().collect::<Vec<_>>()).verdict {
                Verdict::Yes => r.like += 1,
                Verdict::Unsure => r.unsure += 1,
                Verdict::No | Verdict::Unknown => {}
            }
        }
        if first.len() < 3 {
            first.push(i.text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect());
        }
        if licences.len() < 2 {
            licences.insert(i.licence);
        }
        Ok(true)
    })?;
    if items == 0 {
        return Err(format!("«{}» holds no text wugs can find{}.", file_name(path), if unread > 0 { ": its lines are not JSON objects with a \"text\" or \"content\"" } else { "" }));
    }
    let licence = match shape {
        // Their terms of usage, read 2026-12-30.
        Shape::Leipzig => "CC BY".to_string(),
        // Only when every document says the same.
        Shape::JsonLines if licences.len() == 1 => licences.pop_first().unwrap_or_default(),
        Shape::JsonLines => String::new(),
    };
    let most = if shape == Shape::Leipzig { MAX_SENTENCES } else { MAX_DOCUMENTS };
    Ok(Preview { shape, name: corpus_name(path), items, words, unread, licence, first, most, reads })
}

/// Which of `items` to take: `take` of them spread at random, the same ones
/// each time the same file is asked for the same number.
fn sample(name: &str, items: usize, take: usize) -> HashSet<usize> {
    let mut h = std::hash::DefaultHasher::new();
    (name, take).hash(&mut h);
    let mut x = h.finish() | 1;
    let mut next = |below: usize| {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        (x % below as u64) as usize
    };
    // Floyd's algorithm: distinct picks without a list of everything.
    let mut out = HashSet::new();
    for j in items.saturating_sub(take)..items {
        let t = next(j + 1);
        if !out.insert(t) {
            out.insert(j);
        }
    }
    out
}

/// A document's first line as its title: on a web page that is most often
/// the headline. Cut between words at about 80 letters.
fn first_words(text: &str) -> String {
    let line = text.lines().map(str::trim).find(|l| l.chars().any(char::is_alphanumeric)).unwrap_or("");
    let words = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if words.chars().count() <= 80 {
        return words;
    }
    let cut: String = words.chars().take(80).collect();
    format!("{}…", cut.rsplit_once(' ').map_or(cut.as_str(), |(a, _)| a))
}

/// A text ready to be written.
#[derive(Debug, Clone, PartialEq)]
pub struct Ready {
    title: String,
    /// Each segment and the address it came from, when they differ within the text.
    units: Vec<(String, String)>,
    details: Vec<(&'static str, String)>,
    restricted: bool,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Added {
    pub text: Option<String>,
    pub lines: Vec<String>,
}

#[derive(Default)]
pub struct Tally {
    first: Option<String>,
    texts: usize,
    sentences: usize,
    again: usize,
    restricted: usize,
    left: Left,
    stopped: bool,
    /// Texts of the project by title, read once.
    titles: Option<HashMap<String, Vec<String>>>,
}

/// What was read but not brought in.
#[derive(Debug, Default, Clone, Copy, PartialEq)]
pub struct Left {
    twice: usize,
    foreign: usize,
}

/// Read what was asked for and hand it on as texts, a group at a time.
/// `write` gets the group and how many are taken so far, and says whether to
/// go on; it is asked with no texts now and then, so a long search can be stopped.
pub fn read(asked: &Asked, model: Option<&Model>, mut write: impl FnMut(Vec<Ready>, usize) -> Result<bool, String>) -> Result<Left, String> {
    let path = PathBuf::from(&asked.path);
    let shape = shape_of(&path)?;
    let most = if shape == Shape::Leipzig { MAX_SENTENCES } else { MAX_DOCUMENTS };
    let take = asked.take.min(most);
    if take == 0 {
        return Err("Say how many to bring in.".into());
    }
    let name = corpus_name(&path);
    let licence = asked.licence.split_whitespace().collect::<Vec<_>>().join(" ");
    let picked = if asked.random {
        let (mut n, mut go) = (0, true);
        each(&path, shape, false, |i| {
            n += usize::from(i.is_some());
            go = n % 5000 != 0 || write(Vec::new(), 0)?;
            Ok(go)
        })?;
        if !go {
            return Ok(Left::default());
        }
        (n > take).then(|| sample(&name, n, take))
    } else {
        None
    };
    let id = leipzig_id(&name);
    let sentences_text = |units: Vec<(String, String)>, part: usize| {
        let mut details = vec![("source", format!("https://corpora.uni-leipzig.de?corpusId={id}")), ("publisher", "Leipzig Corpora Collection, Universität Leipzig".to_string())];
        let mut parts = id.split('_').skip(1);
        if let Some(kind) = parts.next().filter(|k| k.bytes().all(|b| b.is_ascii_lowercase())) {
            details.push(("genre", kind.to_string()));
        }
        if let Some(year) = parts.find(|y| y.len() >= 4 && y.starts_with(|c: char| c.is_ascii_digit())) {
            details.push(("date", year.to_string()));
        }
        finish(format!("{name} {part:04}"), units, details, "", &licence, &asked.date)
    };
    let (mut at, mut taken, mut waiting, mut held, mut loose, mut part, mut left) = (0, 0, Vec::new(), 0, Vec::new(), 1, Left::default());
    let mut seen: HashSet<u64> = HashSet::new();
    let mut go = true;
    each(&path, shape, true, |item| {
        let Some(mut i) = item else { return Ok(true) };
        let here = at;
        at += 1;
        if at % 5000 == 0 && !write(Vec::new(), taken)? {
            go = false;
            return Ok(false);
        }
        if picked.as_ref().is_some_and(|p| !p.contains(&here)) {
            return Ok(true);
        }
        if let Some(m) = model.filter(|_| asked.ours_only && shape == Shape::JsonLines) {
            let paragraphs: Vec<&str> = i.text.lines().collect();
            let r = m.read(&paragraphs);
            if r.verdict == Verdict::No {
                left.foreign += 1;
                return Ok(true);
            }
            if !r.foreign.is_empty() {
                i.text = paragraphs.iter().enumerate().filter(|(n, _)| !r.foreign.contains(n)).map(|(_, p)| *p).collect::<Vec<_>>().join("\n");
            }
        }
        taken += 1;
        match shape {
            Shape::Leipzig => {
                loose.push((i.text, i.url));
                held += 1;
                if loose.len() == SENTENCES_A_TEXT {
                    waiting.push(sentences_text(std::mem::take(&mut loose), part));
                    part += 1;
                }
            }
            Shape::JsonLines => {
                let mut h = std::hash::DefaultHasher::new();
                i.text.hash(&mut h);
                if seen.insert(h.finish()) {
                    let units: Vec<(String, String)> = crate::plaintext::segments(&i.text).0.into_iter().map(|u| (u, String::new())).collect();
                    if !units.is_empty() {
                        held += units.len();
                        let title = if i.title.is_empty() { first_words(&i.text) } else { i.title.chars().take(200).collect() };
                        let title = if title.is_empty() { format!("{name} {:05}", here + 1) } else { title };
                        let site = url::Url::parse(&i.url).ok().and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string())).unwrap_or_default();
                        let details = vec![("source", if i.url.is_empty() { name.clone() } else { i.url }), ("publisher", site), ("date", i.date), ("collection", name.clone()), ("genre", "web".into())];
                        waiting.push(finish(title, units, details, &i.licence, &licence, &asked.date));
                    }
                } else {
                    left.twice += 1;
                }
            }
        }
        if held >= GROUP {
            held = loose.len();
            go = write(std::mem::take(&mut waiting), taken)?;
        }
        Ok(go && taken < take)
    })?;
    if go {
        if !loose.is_empty() {
            waiting.push(sentences_text(loose, part));
        }
        if !waiting.is_empty() {
            write(waiting, taken)?;
        }
    }
    Ok(left)
}

fn finish(title: String, units: Vec<(String, String)>, mut details: Vec<(&'static str, String)>, own: &str, asked: &str, date: &str) -> Ready {
    // A document's own licence is closer to the truth than one typed for all.
    let licence = if own.is_empty() { asked } else { own };
    details.push(("licence", if licence.is_empty() { "unknown".into() } else { licence.to_string() }));
    details.push(("accessed", date.to_string()));
    details.retain(|(_, v)| !v.is_empty());
    Ready { title, units, details, restricted: licence.is_empty() }
}

pub fn write(s: &mut Session, group: &[Ready], tally: &mut Tally) -> Result<(), String> {
    let p = session::project(s)?;
    let tier = session::utterance_tier(p)?;
    if tally.titles.is_none() {
        let mut titles: HashMap<String, Vec<String>> = HashMap::new();
        for t in p.proj.entities_of_kind("text")? {
            titles.entry(p.proj.field_str(&t, "title")?.unwrap_or_default()).or_default().push(t);
        }
        tally.titles = Some(titles);
    }
    let titles = tally.titles.as_mut().expect("just read");
    let mut meta = Vec::new();
    for r in group {
        let title = p.proj.nfc(&r.title);
        let units: Vec<String> = r.units.iter().map(|(u, _)| p.proj.nfc(u)).collect();
        if let Some(same) = titles.get(&title) {
            if crate::interchange::same_text_among(p, same, &units)?.is_some() {
                tally.again += 1;
                continue;
            }
        }
        let rows: Vec<WrittenRow> = units
            .iter()
            .zip(&r.units)
            .map(|(u, (_, from))| WrittenRow { text: u, translation: "", extras: if from.is_empty() { Vec::new() } else { vec![("x.csv.source".into(), from.clone())] }, span: None, tier: None })
            .collect();
        let (text, _) = p.import_written_rows(&title, &tier, None, &rows)?;
        if r.restricted {
            p.set_access(&text, "restricted")?;
            tally.restricted += 1;
        }
        meta.extend(r.details.iter().map(|(k, v)| (text.clone(), k.to_string(), v.clone())));
        titles.entry(title).or_default().push(text.clone());
        tally.first.get_or_insert(text);
        tally.texts += 1;
        tally.sentences += units.len();
    }
    p.import_text_metadata(&meta)?;
    Ok(())
}

pub fn report(t: Tally) -> Added {
    let mut lines = Vec::new();
    if t.texts > 0 {
        lines.push(format!("{}, {}. Each keeps where it came from in its details.", plural(t.texts, "new text", "new texts"), plural(t.sentences, "sentence", "sentences")));
    }
    if t.restricted > 0 {
        lines.push(format!("{} no licence, so {} marked restricted: find out what is allowed before you publish from {}.", if t.restricted == 1 { "One has".to_string() } else { format!("{} have", t.restricted) }, if t.restricted == 1 { "it is" } else { "they are" }, if t.restricted == 1 { "it" } else { "them" }));
    }
    if t.again > 0 {
        lines.push(format!("{} already here, so not added again.", plural(t.again, "text was", "texts were")));
    }
    if t.left.twice > 0 {
        lines.push(format!("{} twice in the file and came in once.", plural(t.left.twice, "document was", "documents were")));
    }
    if t.left.foreign > 0 {
        lines.push(format!("{} left out: they do not read like your texts.", plural(t.left.foreign, "document", "documents")));
    }
    if t.stopped {
        lines.push("Stopped. Run the same import again to add the rest.".into());
    }
    if lines.is_empty() {
        lines.push("Nothing was added.".into());
    }
    Added { text: t.first, lines }
}

/// One import at a time, and a way to stop it.
#[derive(Default)]
pub struct Importing {
    busy: AtomicBool,
    stop: AtomicBool,
}

struct Free<'a>(&'a AtomicBool);
impl Drop for Free<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

impl Importing {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }

    /// `on` runs a group on the session thread and gives the tally back.
    pub fn run(&self, asked: &Asked, model: Option<&Model>, progress: impl Fn(usize), on: impl Fn(Vec<Ready>, Tally) -> Result<Tally, String>) -> Result<Added, String> {
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err("Another corpus is still coming in. Wait for it, or stop it first.".into());
        }
        let _free = Free(&self.busy);
        self.stop.store(false, Ordering::SeqCst);
        let mut tally = Tally::default();
        let left = read(asked, model, |group, at| {
            tally.stopped = self.stop.load(Ordering::SeqCst);
            if group.is_empty() {
                progress(at);
                return Ok(!tally.stopped);
            }
            // Should this group fail, the count of what is in stays right.
            let before = Tally { titles: None, first: tally.first.clone(), ..tally };
            tally = match on(group, std::mem::take(&mut tally)) {
                Ok(t) => t,
                Err(e) => {
                    tally = before;
                    return Err(e);
                }
            };
            progress(at);
            tally.stopped = self.stop.load(Ordering::SeqCst);
            Ok(!tally.stopped)
        });
        match left {
            Ok(n) => tally.left = n,
            // What came in before the trouble stays, and the person is told both.
            Err(e) if tally.texts + tally.again > 0 => {
                let mut r = report(tally);
                r.lines.push(format!("Then it stopped: {e}"));
                return Ok(r);
            }
            Err(e) => return Err(e),
        }
        Ok(report(tally))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("wugs-corpora-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn gz(path: &Path, parts: &[&[u8]]) {
        let mut f = File::create(path).unwrap();
        for p in parts {
            let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
            e.write_all(p).unwrap();
            f.write_all(&e.finish().unwrap()).unwrap();
        }
    }

    fn leipzig(d: &Path, sentences: usize) -> PathBuf {
        let mut b = tar::Builder::new(Vec::new());
        let list: String = (1..=sentences).map(|i| format!("{i}\tKesi mopa {i}.\n")).collect();
        let which: String = (1..=sentences).map(|i| format!("{}\t{i}\n", if i % 2 == 0 { 2 } else { 1 })).collect();
        // The lists that say where come after the sentences, as they may.
        for (name, body) in [("sentences", list), ("words", "1\tkesi\t5\n".into()), ("sources", "1\thttps://a.example/x\t2021-03-01\n2\thttps://b.example/y\t2021-04-01\n".into()), ("inv_so", which)] {
            let mut h = tar::Header::new_gnu();
            h.set_size(body.len() as u64);
            h.set_mode(0o644);
            h.set_cksum();
            b.append_data(&mut h, format!("kan_news_2021_10K/kan_news_2021_10K-{name}.txt"), body.as_bytes()).unwrap();
        }
        let p = d.join("kan_news_2021_10K.tar.gz");
        gz(&p, &[&b.into_inner().unwrap()]);
        p
    }

    fn ask(p: &Path, take: usize, random: bool, licence: &str) -> Asked {
        Asked { path: p.to_string_lossy().into_owned(), take, random, licence: licence.into(), ours_only: false, date: "2026-12-30".into() }
    }

    fn import(s: &std::cell::RefCell<Session>, asked: &Asked) -> Added {
        Importing::default()
            .run(asked, None, |_| {}, |g, mut t| {
                write(&mut s.borrow_mut(), &g, &mut t)?;
                Ok(t)
            })
            .unwrap()
    }

    fn details(s: &mut Session, title: &str) -> HashMap<String, String> {
        let p = session::project(s).unwrap();
        let t = p.proj.entities_of_kind("text").unwrap().into_iter().find(|t| p.proj.field_str(t, "title").unwrap().as_deref() == Some(title)).unwrap_or_else(|| panic!("no text «{title}»"));
        let mut m: HashMap<String, String> = p.text_metadata(&t).unwrap().into_iter().collect();
        m.insert("access".into(), p.text_access(&t).unwrap());
        m
    }

    #[test]
    fn a_leipzig_archive_comes_in_as_texts_that_say_where_from() {
        let d = dir("leipzig");
        let file = leipzig(&d, 1203);
        let v = preview(&file, None).unwrap();
        assert_eq!((v.shape, v.items, v.words, v.unread, v.licence.as_str(), v.name.as_str()), (Shape::Leipzig, 1203, 3609, 0, "CC BY", "kan_news_2021_10K"));
        let mut session: Session = None;
        crate::sample::open_sample(&mut session, &d.join("p"), "tester").unwrap();
        let session = std::cell::RefCell::new(session);
        let r = import(&session, &ask(&file, 1_000_000, false, "CC BY"));
        assert_eq!(r.lines, ["3 new texts, 1203 sentences. Each keeps where it came from in its details."]);
        let m = details(&mut session.borrow_mut(), "kan_news_2021_10K 0003");
        assert_eq!((m["source"].as_str(), m["genre"].as_str(), m["date"].as_str(), m["licence"].as_str(), m["access"].as_str()), ("https://corpora.uni-leipzig.de?corpusId=kan_news_2021", "news", "2021", "CC BY", "open"));
        // Each sentence keeps its own address.
        {
            let mut s = session.borrow_mut();
            let p = session::project(&mut s).unwrap();
            let segs = p.proj.ordered_children("text", r.text.as_ref().unwrap(), "segment").unwrap();
            assert_eq!(segs.len(), 500);
            assert_eq!(p.proj.field_str(&segs[1], "content").unwrap().unwrap(), "Kesi mopa 2.");
            assert_eq!(p.proj.field_str(&segs[1], "x.csv.source").unwrap().unwrap(), "https://b.example/y");
        }
        // The same again adds nothing.
        assert_eq!(import(&session, &ask(&file, 1_000_000, false, "CC BY")).lines, ["3 texts were already here, so not added again."]);
        // Unpacked, the same lists are found beside it.
        std::fs::write(d.join("x-sentences.txt"), "7\tTela nani.\n").unwrap();
        std::fs::write(d.join("x-sources.txt"), "4\thttps://c.example/\t2020\n").unwrap();
        std::fs::write(d.join("x-inv_so.txt"), "4\t7\n").unwrap();
        let mut got = Vec::new();
        each(&d.join("x-sentences.txt"), Shape::Leipzig, true, |i| {
            got.push(i.unwrap());
            Ok(true)
        })
        .unwrap();
        assert_eq!((got[0].text.as_str(), got[0].url.as_str()), ("Tela nani.", "https://c.example/"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn json_lines_come_in_a_text_each_and_restricted_without_a_licence() {
        let d = dir("jsonl");
        let file = d.join("kan_clean.jsonl.gz");
        let a = concat!(r#"{"text":"Kesi mopa.\\nWiripa nani tela.","url":"https://www.a.example/1","timestamp":"2023-05-02T10:00:00Z"}"#, "\n", "not json\n");
        let b = concat!(
            r#"{"content":"Tela mopa kesi.","warc_headers":{"warc-target-uri":"https://b.example/2","warc-date":"2022-01-01T00:00:00Z"},"metadata":{"license":"CC BY 4.0"}}"#, "\n",
            r#"{"text":"Kesi mopa.\\nWiripa nani tela.","url":"https://a.example/again"}"#, "\n",
            r#"{"id":5}"#, "\n",
            r#"{"text":"Nikani."}"#
        );
        // Two gzip files joined, and no line end at the last line.
        gz(&file, &[a.as_bytes(), b.as_bytes()]);
        let v = preview(&file, None).unwrap();
        assert_eq!((v.shape, v.items, v.unread, v.licence.as_str()), (Shape::JsonLines, 4, 2, ""));
        let mut session: Session = None;
        crate::sample::open_sample(&mut session, &d.join("p"), "tester").unwrap();
        let session = std::cell::RefCell::new(session);
        let r = import(&session, &ask(&file, 100, false, ""));
        assert_eq!(r.lines, ["3 new texts, 4 sentences. Each keeps where it came from in its details.", "2 have no licence, so they are marked restricted: find out what is allowed before you publish from them.", "1 document was twice in the file and came in once."]);
        let m = details(&mut session.borrow_mut(), "Kesi mopa.");
        assert_eq!((m["publisher"].as_str(), m["date"].as_str(), m["licence"].as_str(), m["access"].as_str(), m["collection"].as_str()), ("a.example", "2023-05-02", "unknown", "restricted", "kan_clean"));
        let m = details(&mut session.borrow_mut(), "Tela mopa kesi.");
        assert_eq!((m["licence"].as_str(), m["access"].as_str()), ("CC BY 4.0", "open"));
        assert_eq!(m["source"], "https://b.example/2");
        assert_eq!(first_words("\n --- \n Kesi  mopa\nTela"), "Kesi mopa");
        assert_eq!(first_words(&"mopa ".repeat(40)), format!("{}…", ["mopa"; 16].join(" ")));
        assert_eq!(first_words("…"), "");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn documents_in_another_language_can_be_left_out() {
        let d = dir("ours");
        let talk = |syllables: [&str; 6], seed: u64| {
            let mut x = seed;
            let mut next = || {
                x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                (x >> 33) as usize % 6
            };
            (0..70).map(|_| (0..3).map(|_| syllables[next()]).collect::<String>()).collect::<Vec<_>>().join(" ")
        };
        let ours = |seed| talk(["ke", "si", "tu", "na", "lo", "mi"], seed);
        let theirs = |seed| talk(["stra", "vik", "zhu", "dno", "gor", "chek"], seed);
        let model = Model::learn(&(0..20).map(ours).collect::<Vec<_>>()).unwrap();
        let file = d.join("m.jsonl");
        let body: String = (100..110).map(|n| serde_json::json!({ "text": if n % 2 == 0 { ours(n) } else { theirs(n) }, "url": format!("https://a.example/{n}") }).to_string() + "\n").collect::<String>()
            + &(serde_json::json!({ "text": format!("{}\n{}\n{}", ours(200), theirs(200), ours(201)), "url": "https://a.example/mixed" }).to_string() + "\n");
        std::fs::write(&file, body).unwrap();
        assert_eq!(preview(&file, Some(&model)).unwrap().reads, Some(Reads { judged: 11, like: 6, unsure: 0 }));
        let got = |ours_only, take| {
            let mut out: Vec<Ready> = Vec::new();
            let left = read(&Asked { ours_only, ..ask(&file, take, false, "") }, Some(&model), |g, _| {
                out.extend(g);
                Ok(true)
            })
            .unwrap();
            (out, left)
        };
        let (all, left) = got(false, 100);
        assert_eq!((all.len(), left), (11, Left::default()));
        let (kept, left) = got(true, 100);
        assert_eq!((kept.len(), left.foreign), (6, 5));
        // A foreign paragraph goes and its document stays.
        assert!(kept[5].units.iter().all(|(u, _)| !u.contains("vik")) && kept[5].units.len() == 2);
        // As many as asked for, not as many as looked at.
        assert_eq!(got(true, 3).0.len(), 3);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_sample_is_spread_and_the_same_each_time() {
        let s = sample("x", 1000, 50);
        assert_eq!((s.len(), s.clone()), (50, sample("x", 1000, 50)));
        assert!(s.iter().any(|i| *i > 700) && s.iter().any(|i| *i < 300));
        assert_eq!(sample("x", 3, 50).len(), 3);
        let d = dir("sample");
        let file = d.join("s.ndjson");
        std::fs::write(&file, (0..100).map(|i| format!("{{\"text\":\"Kesi {i}.\"}}\n")).collect::<String>()).unwrap();
        let titles = |random| {
            let mut out = Vec::new();
            read(&ask(&file, 10, random, "x"), None, |g, _| {
                out.extend(g.into_iter().map(|r| r.title));
                Ok(true)
            })
            .unwrap();
            out
        };
        assert_eq!(titles(false).last().unwrap(), "Kesi 9.");
        assert_eq!((titles(true).len(), titles(true)), (10, titles(true)));
        assert_ne!(titles(true), titles(false));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_stopped_or_broken_import_keeps_what_it_finished() {
        let d = dir("stop");
        let file = leipzig(&d, 5000);
        let mut session: Session = None;
        crate::sample::open_sample(&mut session, &d.join("p"), "tester").unwrap();
        let session = std::cell::RefCell::new(session);
        let on = |g: Vec<Ready>, mut t: Tally| {
            write(&mut session.borrow_mut(), &g, &mut t)?;
            Ok(t)
        };
        let i = Importing::default();
        let r = i.run(&ask(&file, 5000, false, "CC BY"), None, |_| i.stop(), on).unwrap();
        assert_eq!(r.lines[0], "4 new texts, 2000 sentences. Each keeps where it came from in its details.");
        assert_eq!(r.lines.last().unwrap(), "Stopped. Run the same import again to add the rest.");
        let r = i.run(&ask(&file, 5000, false, "CC BY"), None, |_| {}, on).unwrap();
        assert_eq!(r.lines, ["6 new texts, 3000 sentences. Each keeps where it came from in its details.", "4 texts were already here, so not added again."]);
        // A group that cannot be written leaves the count of the ones before it.
        let calls = std::cell::Cell::new(0);
        let r = i
            .run(&ask(&file, 5000, true, ""), None, |_| {}, |g, t| {
                calls.set(calls.get() + 1);
                if calls.get() == 2 { Err("the disk is full".into()) } else { on(g, t) }
            })
            .unwrap();
        assert_eq!(r.lines, ["4 texts were already here, so not added again."].map(String::from).to_vec().into_iter().chain(["Then it stopped: the disk is full".to_string()]).collect::<Vec<_>>());
        // Cut short on the way down.
        let whole = std::fs::read(&file).unwrap();
        let cut = d.join("cut.tar.gz");
        std::fs::write(&cut, &whole[..whole.len() / 2]).unwrap();
        assert!(preview(&cut, None).unwrap_err().contains("damaged"));
        assert!(preview(&d.join("a.parquet"), None).unwrap_err().contains("Parquet"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// `cargo test --release --lib full_size -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn full_size() {
        let d = dir("full");
        let mut session: Session = None;
        crate::sample::open_sample(&mut session, &d.join("p"), "tester").unwrap();
        let session = std::cell::RefCell::new(session);
        let words = |i: usize| (0..14).map(|w| format!("w{}", (i * 31 + w * 7919) % (50 + 40 * w * w))).collect::<Vec<_>>().join(" ");
        let docs = d.join("docs.jsonl");
        std::fs::write(&docs, (0..MAX_DOCUMENTS).map(|i| format!("{{\"text\":\"{}\",\"url\":\"https://s{}.example/{i}\"}}\n", (0..20).map(|k| format!("K{}.", words(i * 20 + k))).collect::<Vec<_>>().join(" "), i % 40)).collect::<String>()).unwrap();
        let t = std::time::Instant::now();
        println!("{} in {:?}", import(&session, &ask(&docs, MAX_DOCUMENTS, false, "")).lines[0], t.elapsed());
        let many: usize = std::env::var("WUGS_SENTENCES").ok().and_then(|n| n.parse().ok()).unwrap_or(MAX_SENTENCES);
        let list = d.join("kan_web_2020_1M-sentences.txt");
        std::fs::write(&list, (1..=many).map(|i| format!("{i}\tK{}.\n", words(i))).collect::<String>()).unwrap();
        let t = std::time::Instant::now();
        println!("preview {} in {:?}", preview(&list, None).unwrap().words, t.elapsed());
        let t = std::time::Instant::now();
        println!("{} in {:?}", import(&session, &ask(&list, MAX_SENTENCES, false, "CC BY")).lines[0], t.elapsed());
        for _ in 0..2 {
            *session.borrow_mut() = None;
            let t = std::time::Instant::now();
            session::open_project(&mut session.borrow_mut(), &d.join("p").to_string_lossy(), "tester").unwrap();
            println!("reopened in {:?}", t.elapsed());
            let t = std::time::Instant::now();
            session::list_texts(&mut session.borrow_mut()).unwrap();
            println!("texts listed in {:?}", t.elapsed());
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn zstd_with_several_frames_and_over_long_lines() {
        let d = dir("zst");
        let file = d.join("h.jsonl.zst");
        let mut f = File::create(&file).unwrap();
        for part in ["{\"text\":\"Kesi mopa.\",\"u\":\"https://a.example/\"}\n", "{\"text\":\"Tela.\"}\n"] {
            f.write_all(&ruzstd::encoding::compress_to_vec(part.as_bytes(), ruzstd::encoding::CompressionLevel::Fastest)).unwrap();
        }
        drop(f);
        assert_eq!(preview(&file, None).unwrap().items, 2);
        let mut seen = Vec::new();
        let long = format!("a\n{}\nb", "x".repeat(MAX_LINE + 5));
        lines(long.as_bytes(), |l| {
            seen.push(l.map(str::to_string));
            Ok(true)
        })
        .unwrap();
        assert_eq!(seen, [Some("a".into()), None, Some("b".into())]);
        let _ = std::fs::remove_dir_all(&d);
    }
}
