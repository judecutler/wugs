//! Does a page read like the language of this project? A letter model
//! (single letters, pairs and triples, Witten-Bell smoothed) learned from
//! the project's own texts, so it works for any written language, listed
//! anywhere or not, with no download. It answers one question, "is this
//! like your texts?", and cannot name the language a page is in, or tell two
//! languages apart whose spelling is nearly the same (Bokmål and Danish).
//! The bounds were set on the Universal Declaration in 379 languages and on
//! parliamentary debates in eleven (DECISIONS 2026-12-30).

use std::collections::{HashMap, HashSet};

use wugs_core::Project;

use crate::concordance::{each_segment, Read, Scope};

/// Fewer letters than this and the project's texts say too little.
pub const MIN_LETTERS: usize = 3000;
/// Enough to learn from; more changes nothing much.
const MAX_LETTERS: usize = 400_000;
/// Bits per letter a page may read worse than the project's own texts do.
const YES: f64 = 1.2;
const UNSURE: f64 = 1.7;
/// The same for one paragraph, which says less than a whole page.
const PARAGRAPH: f64 = 2.0;
/// A paragraph shorter than this is not judged alone.
const SHORT: usize = 40;
const FOLDS: usize = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Verdict {
    Yes,
    Unsure,
    No,
    /// The project has too little text to judge by.
    Unknown,
}

type Gram = [char; 3];
const NONE: char = '\0';

#[derive(Default)]
struct Counts {
    /// A context (up to two letters) and the letter after it.
    grams: HashMap<Gram, u32>,
    /// How often each context came, and how many different letters followed it.
    contexts: HashMap<[char; 2], (u32, u32)>,
}

/// The letters and spaces of a text, lower case, as the model reads it:
/// digits and punctuation part words, marks and apostrophes stay in them.
fn letters(p: &str) -> Vec<char> {
    let mut out = vec![' '];
    for c in p.chars().flat_map(char::to_lowercase) {
        let inside = c.is_alphabetic() || (out.last() != Some(&' ') && (unicode_normalization::char::is_combining_mark(c) || matches!(c, '\'' | '’' | 'ʼ' | '-')));
        if inside {
            out.push(c);
        } else if out.last() != Some(&' ') {
            out.push(' ');
        }
    }
    if out.last() != Some(&' ') {
        out.push(' ');
    }
    out
}

impl Counts {
    fn add(&mut self, t: &[char]) {
        for i in 2..t.len() {
            for k in 0..3 {
                let context = [if k > 1 { t[i - 2] } else { NONE }, if k > 0 { t[i - 1] } else { NONE }];
                // Contexts of different lengths never meet: NONE is in no text.
                let n = self.grams.entry([context[0], context[1], t[i]]).or_default();
                let c = self.contexts.entry(context).or_default();
                c.1 += u32::from(*n == 0);
                *n += 1;
                c.0 += 1;
            }
        }
    }

    /// Bits per letter `t` costs; None for one with nothing to read.
    fn bits(&self, t: &[char]) -> Option<(f64, usize)> {
        if t.len() <= 2 {
            return None;
        }
        let known = self.contexts.get(&[NONE, NONE]).map_or(1, |c| c.1 + 1) as f64;
        let mut sum = 0.0;
        for i in 2..t.len() {
            let mut p = 1.0 / (known * 20.0);
            for k in 0..3 {
                let context = [if k > 1 { t[i - 2] } else { NONE }, if k > 0 { t[i - 1] } else { NONE }];
                if let Some(&(n, kinds)) = self.contexts.get(&context) {
                    let c = self.grams.get(&[context[0], context[1], t[i]]).copied().unwrap_or(0);
                    p = (f64::from(c) + f64::from(kinds) * p) / f64::from(n + kinds);
                }
            }
            sum -= p.log2();
        }
        Some((sum, t.len() - 2))
    }
}

/// Passages of the project's transcriptions to learn from, spread over all of them.
pub fn passages(p: &Project) -> Result<Vec<String>, String> {
    let mut all: Vec<String> = Vec::new();
    each_segment(p, Read::Words, &Scope::all(), |s| {
        all.push(s.words.join(" "));
        Ok(())
    })?;
    // Every nth sentence of a large corpus is as good as all of it.
    let step = (all.iter().map(String::len).sum::<usize>() / (2 * MAX_LETTERS)).max(1);
    Ok(all.into_iter().step_by(step).collect())
}

pub struct Model {
    counts: Counts,
    /// Bits per letter of the project's own texts, each part read by a model of the others.
    own: f64,
}

pub struct Reading {
    pub verdict: Verdict,
    /// Paragraphs that do not read like the project's texts, by index.
    pub foreign: HashSet<usize>,
}

impl Model {
    /// From passages of the language; None when there is too little of it.
    pub fn learn<S: AsRef<str>>(passages: &[S]) -> Option<Model> {
        let mut all: Vec<Vec<char>> = Vec::new();
        let mut n = 0;
        for p in passages {
            let t = letters(p.as_ref());
            if t.len() > 3 {
                n += t.len();
                all.push(t);
            }
            if n >= MAX_LETTERS {
                break;
            }
        }
        if n < MIN_LETTERS || all.len() < FOLDS {
            return None;
        }
        let (mut bits, mut read) = (0.0, 0usize);
        for f in 0..FOLDS {
            let mut c = Counts::default();
            all.iter().enumerate().filter(|(i, _)| i % FOLDS != f).for_each(|(_, t)| c.add(t));
            for (_, t) in all.iter().enumerate().filter(|(i, _)| i % FOLDS == f) {
                if let Some((b, k)) = c.bits(t) {
                    bits += b;
                    read += k;
                }
            }
        }
        let mut counts = Counts::default();
        all.iter().for_each(|t| counts.add(t));
        Some(Model { counts, own: bits / read.max(1) as f64 })
    }

    /// Judge a page as a whole, then each of its longer paragraphs.
    pub fn read<S: AsRef<str>>(&self, paragraphs: &[S]) -> Reading {
        let scores: Vec<Option<(f64, usize)>> = paragraphs.iter().map(|p| self.counts.bits(&letters(p.as_ref()))).collect();
        let foreign: HashSet<usize> = scores
            .iter()
            .enumerate()
            .filter(|(_, s)| s.is_some_and(|(b, n)| n >= SHORT && b / n as f64 > self.own + PARAGRAPH))
            .map(|(i, _)| i)
            .collect();
        // The page is judged by what would be kept, so a Russian paragraph in
        // a Yakut page costs that paragraph and not the page.
        let (bits, n) = scores.iter().enumerate().filter(|(i, _)| !foreign.contains(i)).filter_map(|(_, s)| *s).fold((0.0, 0), |(b, n), (x, k)| (b + x, n + k));
        let whole: usize = scores.iter().flatten().map(|s| s.1).sum();
        let over = if n == 0 { f64::INFINITY } else { bits / n as f64 - self.own };
        let verdict = if n * 4 < whole || over > UNSURE {
            Verdict::No
        } else if over > YES {
            Verdict::Unsure
        } else {
            Verdict::Yes
        };
        Reading { verdict, foreign }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Two invented languages: `n` sentences of words built from syllables.
    fn talk(syllables: &[&str], n: usize, seed: u64) -> Vec<String> {
        let mut x = seed;
        let mut next = |k: usize| {
            x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (x >> 33) as usize % k
        };
        (0..n).map(|_| (0..12).map(|_| (0..2 + next(2)).map(|_| syllables[next(syllables.len())]).collect::<String>()).collect::<Vec<_>>().join(" ")).collect()
    }

    const OURS: [&str; 8] = ["ke", "si", "tu", "na", "lo", "mi", "ra", "pe"];
    const THEIRS: [&str; 8] = ["stra", "vik", "zhu", "dno", "gor", "chek", "blyn", "oy"];

    #[test]
    fn a_page_in_the_language_passes_and_a_foreign_paragraph_is_left_out() {
        let m = Model::learn(&talk(&OURS, 60, 1)).unwrap();
        let mut page = talk(&OURS, 6, 2);
        assert_eq!(m.read(&page).verdict, Verdict::Yes);
        page.insert(2, talk(&THEIRS, 1, 3).remove(0));
        page.push("2026".into());
        let r = m.read(&page);
        assert_eq!((r.verdict, r.foreign), (Verdict::Yes, HashSet::from([2])));
        assert_eq!(m.read(&talk(&THEIRS, 6, 4)).verdict, Verdict::No);
        // Mostly foreign: not a page in the language with a stray quotation.
        let mut mixed = talk(&THEIRS, 9, 5);
        mixed.push(talk(&OURS, 1, 6).remove(0));
        assert_eq!(m.read(&mixed).verdict, Verdict::No);
        assert!(Model::learn(&talk(&OURS, 5, 1)).is_none());
        assert_eq!(m.read::<String>(&[]).verdict, Verdict::No);
    }

    /// Every language of a folder of UDHR texts (`<code>.txt`) against every
    /// other: `WUGS_UDHR=<folder> cargo test udhr -- --ignored --nocapture`.
    #[test]
    #[ignore = "needs the UDHR texts, which are not in the repository"]
    fn udhr() {
        let dir = std::env::var("WUGS_UDHR").expect("WUGS_UDHR");
        let mut all: Vec<(String, Vec<String>)> = std::fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| {
                let path = e.unwrap().path();
                let text = std::fs::read_to_string(&path).ok()?;
                let paragraphs: Vec<String> = text.lines().map(str::trim).filter(|l| l.chars().count() >= 40).map(String::from).collect();
                (paragraphs.len() >= 30).then(|| (path.file_stem().unwrap().to_string_lossy().into_owned(), paragraphs))
            })
            .collect();
        all.sort();
        let (mut own, mut own_unsure, mut other, mut pairs, mut unsure, mut clean) = (0, 0, 0, 0, 0, 0);
        let mut langs = 0;
        for (code, ps) in &all {
            let (train, test): (Vec<_>, Vec<_>) = ps.iter().enumerate().partition(|(i, _)| i % 3 != 0);
            let train: Vec<&String> = train.into_iter().map(|x| x.1).collect();
            let test: Vec<&String> = test.into_iter().map(|x| x.1).collect();
            let Some(m) = Model::learn(&train) else { continue };
            langs += 1;
            match m.read(&test).verdict {
                Verdict::Yes => own += 1,
                Verdict::Unsure => own_unsure += 1,
                v => println!("{code}: its own page reads {v:?}"),
            }
            let mut like = Vec::new();
            for (o, q) in all.iter().filter(|(o, _)| o != code) {
                pairs += 1;
                match m.read(&q[..15.min(q.len())]).verdict {
                    Verdict::Yes => {
                        other += 1;
                        like.push(o.as_str());
                    }
                    Verdict::Unsure => unsure += 1,
                    _ => {}
                }
            }
            clean += usize::from(like.is_empty());
            if !like.is_empty() {
                println!("{code} takes {}", like.join(" "));
            }
        }
        println!("{langs} languages; own page yes {own}, unsure {own_unsure}; other languages' pages taken {other} of {pairs}, unsure {unsure}; {clean} languages take none");
    }
}
