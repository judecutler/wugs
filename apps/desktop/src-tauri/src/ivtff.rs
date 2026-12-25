//! IVTFF, the Intermediate Voynich MS Transliteration File Format (René
//! Zandbergen; versions 1.4 to 2.0): the format every published
//! transliteration of the Voynich manuscript is kept in. In as a text per
//! page and a segment per line of writing. Running text goes on the
//! utterance track; labels, and writing in circles and along rays, each on a
//! track of their own, because their words behave differently and a corpus
//! tool can then read one kind alone. The page's variables (quire,
//! illustration, Currier's language, hand) become the text's details, so
//! Currier A can be compared with B by the tools that pick texts by detail.
//! Each segment keeps its line as the file has it (`x.ivtff.line`) and its
//! place (`x.ivtff.locus`), so nothing the reading leaves out is lost.

use std::collections::HashMap;

/// One line of writing on a page.
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    /// `f1r.1,@P0`, with `;H` in a file of several transcribers.
    pub locus: String,
    /// The kind of place: `P` running text, `L` a label, `C` a circle, `R` a ray.
    pub kind: char,
    pub transcriber: Option<char>,
    /// The line as written, continuations joined.
    pub raw: String,
    /// Its words, as wugs reads them.
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Page {
    pub name: String,
    /// `(variable, value)` of the page's header.
    pub vars: Vec<(char, String)>,
    pub lines: Vec<Line>,
}

#[derive(Debug, Default, PartialEq)]
pub struct File {
    /// The transliteration alphabet (`Eva`, `Curr`, `v101`…).
    pub alphabet: String,
    /// The file's first comment line, which names the transliteration.
    pub title: String,
    pub pages: Vec<Page>,
    /// How often a choice was made for the reader.
    pub choices: usize,
    pub uncertain_spaces: usize,
    pub unreadable: usize,
    pub rare: usize,
}

pub fn is_ivtff(text: &str) -> bool {
    text.trim_start_matches('\u{feff}').starts_with("#=IVTFF")
}

/// An unreadable sign: a sign nobody can read is still a sign, so it is
/// written as one and never closes up the word around it.
const UNREADABLE: char = '\u{FFFD}';

/// A rare sign the file numbers (`@173;`): the Braille pattern of that
/// number, since it needs a character of its own that no transliteration
/// alphabet uses.
fn rare(n: u32) -> char {
    char::from_u32(0x2800 + (n & 0xFF)).unwrap_or(UNREADABLE)
}

/// A line's words: `.` and `,` and a drawing in the way as spaces, the first
/// of `[a:b]`, a ligature's signs without its braces, comments out.
fn words(raw: &str, f: &mut File) -> String {
    let c: Vec<char> = raw.chars().collect();
    let mut out = String::new();
    // Where the reading resumes after the first of several readings.
    let mut skipping = false;
    let mut i = 0;
    while i < c.len() {
        let ch = c[i];
        if ch == '<' {
            let end = c[i..].iter().position(|x| *x == '>').map_or(c.len(), |n| i + n);
            if matches!(c.get(i + 1), Some('-' | '~')) && !skipping {
                out.push(' ');
            }
            i = end + 1;
            continue;
        }
        if skipping {
            skipping = ch != ']';
            i += 1;
            continue;
        }
        match ch {
            '.' => out.push(' '),
            ',' => {
                f.uncertain_spaces += 1;
                out.push(' ');
            }
            '[' => f.choices += 1,
            ':' | '|' => skipping = c[i..].contains(&']'),
            ']' | '{' | '}' => {}
            '?' => {
                // `???` is an unknown number of signs, `?` one.
                let n = c[i..].iter().take_while(|x| **x == '?').count();
                f.unreadable += 1;
                for _ in 0..if n >= 3 { 1 } else { n } {
                    out.push(UNREADABLE);
                }
                i += n;
                continue;
            }
            '@' => {
                let digits: String = c[i + 1..].iter().take_while(|x| x.is_ascii_digit()).take(3).collect();
                if digits.len() == 3 && c.get(i + 4) == Some(&';') {
                    f.rare += 1;
                    out.push(rare(digits.parse().unwrap_or(0)));
                    i += 5;
                    continue;
                }
                out.push(ch);
            }
            // A break in a word only where the line is a filler: `-` and `=` in older files end lines and paragraphs.
            '-' | '=' | '!' | '%' => {}
            _ => out.push(ch),
        }
        i += 1;
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Read a file. Errors name the line.
pub fn read(input: &str) -> Result<File, String> {
    let input = input.trim_start_matches('\u{feff}');
    let mut f = File::default();
    let mut lines = input.lines().enumerate();
    let head = lines.next().map(|(_, l)| l.trim_end()).unwrap_or_default();
    let Some(rest) = head.strip_prefix("#=IVTFF") else {
        return Err("the first line does not start #=IVTFF".into());
    };
    f.alphabet = rest.split_whitespace().next().unwrap_or_default().trim_end_matches('-').to_string();
    let mut continues = false;
    for (n, line) in lines {
        let n = n + 1;
        let line = line.trim_end();
        if let Some(comment) = line.strip_prefix('#') {
            if f.title.is_empty() && f.pages.is_empty() {
                f.title = comment.trim().to_string();
            }
            continue;
        }
        if line.is_empty() {
            continue;
        }
        if let Some(more) = line.strip_prefix(['/', '\\']) {
            let last = f.pages.last_mut().and_then(|p| p.lines.last_mut()).filter(|_| continues);
            let Some(last) = last else {
                return Err(format!("line {n} continues a line that is not there"));
            };
            let (more, again) = continued(more.trim_start());
            last.raw.push_str(more);
            continues = again;
            continue;
        }
        let Some((tag, body)) = line.strip_prefix('<').and_then(|l| l.split_once('>')) else {
            return Err(format!("line {n} starts with no <place>"));
        };
        continues = false;
        let Some((page, place)) = tag.split_once('.') else {
            f.pages.push(Page { name: tag.to_string(), vars: variables(body), lines: Vec::new() });
            continue;
        };
        if f.pages.last().is_none_or(|p| p.name != page) {
            f.pages.push(Page { name: page.to_string(), ..Page::default() });
        }
        let (place, transcriber) = match place.split_once(';') {
            Some((p, t)) => (p, t.chars().next()),
            None => (place, None),
        };
        // `1,@P0`: the kind is the letter after the locator.
        let kind = place.split_once(',').and_then(|(_, code)| code.chars().find(|c| c.is_ascii_uppercase())).unwrap_or('P');
        let (raw, again) = continued(body.trim_start());
        continues = again;
        let page = f.pages.last_mut().expect("just made");
        page.lines.push(Line { locus: tag.to_string(), kind, transcriber, raw: raw.to_string(), text: String::new() });
    }
    let mut pages = std::mem::take(&mut f.pages);
    for l in pages.iter_mut().flat_map(|p| p.lines.iter_mut()) {
        l.text = words(&l.raw, &mut f);
    }
    f.pages = pages;
    Ok(f)
}

/// A line that goes on in the next one ends in ` /` (`\` before version 1.4).
fn continued(body: &str) -> (&str, bool) {
    let b = body.trim_end();
    match b.strip_suffix(['/', '\\']) {
        Some(rest) if rest.is_empty() || rest.ends_with(' ') => (rest.trim_end(), true),
        _ => (b, false),
    }
}

fn variables(header: &str) -> Vec<(char, String)> {
    header
        .split(|c: char| c.is_whitespace() || c == '>')
        .filter_map(|w| {
            let (k, v) = w.trim_start_matches("<!").strip_prefix('$')?.split_once('=')?;
            // `@` says the variable changes within the page.
            Some((k.chars().next()?, v.to_string())).filter(|(_, v)| !v.is_empty() && v != "@")
        })
        .collect()
}

/// A page's variables as details a person can read and pick texts by.
fn details(f: &File, page: &Page) -> Vec<(String, String)> {
    let mut out = vec![("page".to_string(), page.name.clone())];
    for (k, v) in &page.vars {
        let (key, value) = match k {
            'Q' => ("quire", v.as_str()),
            'I' => (
                "illustration",
                match v.as_str() {
                    "A" => "astronomical",
                    "B" => "biological",
                    "C" => "cosmological",
                    "H" => "herbal",
                    "P" => "pharmaceutical",
                    "S" => "marginal stars",
                    "T" => "text only",
                    "Z" => "zodiac",
                    other => other,
                },
            ),
            'L' => ("currier_language", v.as_str()),
            'H' => ("hand", v.as_str()),
            'C' => ("currier_hand", v.as_str()),
            _ => continue,
        };
        out.push((key.into(), value.into()));
    }
    if !f.title.is_empty() {
        out.push(("transliteration".into(), f.title.clone()));
    }
    if !f.alphabet.is_empty() {
        out.push(("alphabet".into(), f.alphabet.clone()));
    }
    out
}

fn track_name(kind: char, transcriber: Option<char>) -> Option<String> {
    let name = match kind {
        'L' => "Labels",
        'C' => "Circles",
        'R' => "Rays",
        _ => "",
    };
    match (name, transcriber) {
        ("", None) => None,
        ("", Some(t)) => Some(format!("Transcriber {t}")),
        (n, None) => Some(n.to_string()),
        (n, Some(t)) => Some(format!("{n} {t}")),
    }
}

/// Bring a file in: the first page's text, and what to say about it all.
pub fn import(p: &mut wugs_core::Project, input: &str, stem: &str) -> Result<(Option<String>, Vec<String>), String> {
    use crate::interchange::plural;
    let f = read(input)?;
    let pages: Vec<&Page> = f.pages.iter().filter(|g| g.lines.iter().any(|l| !l.text.is_empty())).collect();
    if pages.is_empty() {
        return Err("no page in it has writing, so nothing was imported".into());
    }
    let main = crate::session::utterance_tier(p)?;
    let (_, transcription) = crate::concordance::corpus_tiers(p)?;
    let mut tracks: HashMap<String, String> = HashMap::new();
    for t in &transcription {
        if !p.proj.is_tombstoned(t)? {
            tracks.entry(p.proj.field_str(t, "name")?.unwrap_or_default()).or_insert_with(|| t.clone());
        }
    }
    let mut titles: HashMap<String, Vec<String>> = HashMap::new();
    for t in p.proj.entities_of_kind("text")? {
        titles.entry(p.proj.field_str(&t, "title")?.unwrap_or_default()).or_default().push(t);
    }
    let (mut first, mut made, mut here, mut segments) = (None, 0, 0, 0);
    let mut new_tracks: Vec<String> = Vec::new();
    for page in pages {
        let title = p.proj.nfc(&format!("{} ({stem})", page.name));
        let lines: Vec<&Line> = page.lines.iter().filter(|l| !l.text.is_empty()).collect();
        let units: Vec<String> = lines.iter().map(|l| p.proj.nfc(&l.text)).collect();
        if let Some(t) = titles.get(&title).map(|c| crate::interchange::same_text_among(p, c, &units)).transpose()?.flatten() {
            here += 1;
            first.get_or_insert(t);
            continue;
        }
        let mut on: Vec<Option<String>> = Vec::new();
        for l in &lines {
            on.push(match track_name(l.kind, l.transcriber) {
                None => None,
                Some(name) => Some(match tracks.get(&name) {
                    Some(t) => t.clone(),
                    None => {
                        let t = p.add_tier(&name, "time-aligned", Some("transcription"), None)?.0;
                        new_tracks.push(name.clone());
                        tracks.insert(name, t.clone());
                        t
                    }
                }),
            });
        }
        let rows: Vec<wugs_core::WrittenRow> = lines
            .iter()
            .zip(&units)
            .zip(&on)
            .map(|((l, text), tier)| wugs_core::WrittenRow {
                text,
                translation: "",
                extras: vec![("x.ivtff.locus".into(), l.locus.clone()), ("x.ivtff.line".into(), l.raw.clone())],
                span: None,
                tier: tier.as_deref(),
            })
            .collect();
        let (text, _) = p.import_written_rows(&title, &main, None, &rows)?;
        let about: Vec<(String, String, String)> = details(&f, page).into_iter().map(|(k, v)| (text.clone(), k, v)).collect();
        p.import_text_metadata(&about)?;
        made += 1;
        segments += rows.len();
        first.get_or_insert(text);
    }
    let mut said = Vec::new();
    if made > 0 {
        said.push(format!("{} with {}, one per line of writing. Quire, illustration, Currier's language and hand are in each text's details.", plural(made, "page came in as a text", "pages came in, a text each"), plural(segments, "segment", "segments")));
    }
    if here > 0 {
        said.push(format!("{} already here; nothing was added for {}.", plural(here, "page was", "pages were"), if here == 1 { "it" } else { "them" }));
    }
    if !new_tracks.is_empty() {
        said.push(format!("New tracks: {}.", new_tracks.join(", ")));
    }
    if made > 0 {
        let mut chose = Vec::new();
        if f.uncertain_spaces > 0 {
            chose.push(format!("{} read as spaces", plural(f.uncertain_spaces, "uncertain space", "uncertain spaces")));
        }
        if f.choices > 0 {
            chose.push(format!("the first taken of {}", plural(f.choices, "uncertain reading", "uncertain readings")));
        }
        if f.unreadable > 0 {
            chose.push(format!("{} written {UNREADABLE}", plural(f.unreadable, "unreadable place", "unreadable places")));
        }
        if f.rare > 0 {
            chose.push(format!("{} given a stand-in character each", plural(f.rare, "rare sign", "rare signs")));
        }
        if !chose.is_empty() {
            said.push(format!("Choices made: {}. Each segment keeps its line as the file has it.", chose.join("; ")));
        }
    }
    Ok((first, said))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Invented lines in the format's own shapes; no transliteration of the manuscript.
    const FILE: &str = "#=IVTFF Eva- 2.0 M 5\n# An invented transliteration\n#\n<f1r>      <! $Q=A $P=A $I=H $L=A $H=1 $C=@>\n# a note\n<f1r.1,@P0>       <%>okal.dy,dar<->sho[k:t]y.{ch}ol<!a hole>\n<f1r.2,+P0>       da?in.sh???.@173;or /\n/ lky<$>\n<f1r.3,@Lf>       otol\n<f1v>\n<f1v.1,@Cc>       oteey.daiin\n<f2r> <! $L=B>\n";

    #[test]
    fn a_file_is_read_line_by_line() {
        assert!(is_ivtff(FILE) && !is_ivtff("# IVTFF"));
        let f = read(FILE).unwrap();
        assert_eq!((f.alphabet.as_str(), f.title.as_str()), ("Eva", "An invented transliteration"));
        assert_eq!(f.pages.iter().map(|p| (p.name.as_str(), p.lines.len())).collect::<Vec<_>>(), [("f1r", 3), ("f1v", 1), ("f2r", 0)]);
        let l = &f.pages[0].lines;
        assert_eq!(l[0].text, "okal dy dar shoky chol");
        assert_eq!(l[1].text, "da\u{FFFD}in sh\u{FFFD} \u{28AD}orlky", "one sign unread, a number of signs unread, a rare sign, a line that goes on");
        assert_eq!((l[2].kind, l[2].text.as_str()), ('L', "otol"));
        assert_eq!(f.pages[1].lines[0].kind, 'C');
        assert_eq!((f.uncertain_spaces, f.choices, f.unreadable, f.rare), (1, 1, 2, 1));
        assert_eq!(f.pages[0].vars, [('Q', "A".into()), ('P', "A".into()), ('I', "H".into()), ('L', "A".into()), ('H', "1".into())], "a variable that changes within the page is left out");
        assert!(read("#=IVTFF Eva- 2.0 M\nokal").unwrap_err().contains("line 2"));
        assert!(read("#=IVTFF Eva- 2.0 M\n/ okal").unwrap_err().contains("line 2"));
    }

    #[test]
    fn pages_become_texts_with_details_and_a_second_import_adds_nothing() {
        let dir = std::env::temp_dir().join(format!("wugs-ivtff-{}", wugs_model::ulid()));
        let mut s: crate::session::Session = None;
        crate::session::create_project(&mut s, dir.to_str().unwrap(), "prs_Ana").unwrap();
        let p = crate::session::project(&mut s).unwrap();
        let (first, said) = import(p, FILE, "made").unwrap();
        let first = first.unwrap();
        assert!(said[0].starts_with("2 pages came in, a text each with 4 segments"), "{said:?}");
        assert!(said.iter().any(|l| l.contains("Labels, Circles")), "{said:?}");
        assert_eq!(p.proj.field_str(&first, "title").unwrap().as_deref(), Some("f1r (made)"));
        let meta = p.text_metadata(&first).unwrap();
        for (k, v) in [("illustration", "herbal"), ("currier_language", "A"), ("hand", "1"), ("alphabet", "Eva")] {
            assert!(meta.iter().any(|(a, b)| a == k && b == v), "{k}: {meta:?}");
        }
        let segs = p.proj.ordered_children("text", &first, "segment").unwrap();
        assert_eq!(segs.len(), 3);
        assert_eq!(p.proj.field_str(&segs[0], "x.ivtff.locus").unwrap().as_deref(), Some("f1r.1,@P0"));
        assert!(p.proj.field_str(&segs[0], "x.ivtff.line").unwrap().unwrap().contains("sho[k:t]y"));
        assert_ne!(p.proj.field_str(&segs[0], "tier").unwrap(), p.proj.field_str(&segs[2], "tier").unwrap(), "a label is on its own track");
        let before = p.proj.entities_of_kind("segment").unwrap().len();
        let (_, said) = import(p, FILE, "made").unwrap();
        assert!(said[0].starts_with("2 pages were already here"), "{said:?}");
        assert_eq!(p.proj.entities_of_kind("segment").unwrap().len(), before);
        // A real transliteration, when one is at hand (not in the repository).
        if let Ok(path) = std::env::var("WUGS_IVTFF") {
            let t = std::time::Instant::now();
            let (_, said) = import(p, &std::fs::read_to_string(path).unwrap(), "real").unwrap();
            println!("{said:#?} in {:?}", t.elapsed());
        }
        drop(s);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
