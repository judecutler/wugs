//! The project as plain tables for Python and R (roadmap 38): a table each
//! for texts, sentences, words, morphs and senses, joined by ids, with a
//! starter notebook and script that read them. For the question no panel
//! answers. CSV rather than Parquet: every tool reads it, and it opens in a
//! spreadsheet. Written as a stream, so a corpus of millions of words never
//! sits in memory.

use std::collections::{BTreeSet, HashMap};
use std::fs::{self, File};
use std::io::BufWriter;
use std::path::Path;

use serde::Serialize;

use crate::concordance::{each_segment, morphs_of, Read, Scope};
use crate::interchange::{outside_project, translations_of};
use crate::session::{self, Session};

const PY: &str = include_str!("../data-starters/start.py");
const R: &str = include_str!("../data-starters/start.R");

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tables {
    pub path: String,
    pub texts: usize,
    pub sentences: usize,
    pub words: usize,
    pub morphs: usize,
    pub senses: usize,
    pub restricted_left_out: usize,
}

/// The starter script cut at its `# %%` marks into a notebook, so the two never differ.
fn notebook(py: &str) -> String {
    let mut cells = Vec::new();
    for part in py.split("# %%").skip(1) {
        let (kind, body) = match part.strip_prefix(" [markdown]") {
            Some(b) => ("markdown", b.trim().lines().map(|l| l.strip_prefix("# ").or_else(|| l.strip_prefix('#')).unwrap_or(l)).collect::<Vec<_>>().join("\n")),
            None => ("code", part.trim().to_string()),
        };
        let mut cell = serde_json::json!({ "cell_type": kind, "id": format!("cell-{}", cells.len() + 1), "metadata": {}, "source": body });
        if kind == "code" {
            cell["execution_count"] = serde_json::Value::Null;
            cell["outputs"] = serde_json::json!([]);
        }
        cells.push(cell);
    }
    let nb = serde_json::json!({
        "cells": cells,
        "metadata": { "kernelspec": { "display_name": "Python 3", "language": "python", "name": "python3" }, "language_info": { "name": "python" } },
        "nbformat": 4,
        "nbformat_minor": 5
    });
    serde_json::to_string_pretty(&nb).unwrap_or_default() + "\n"
}

fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

struct Table(csv::Writer<BufWriter<File>>, usize);
impl Table {
    fn new(dir: &Path, name: &str, columns: &[&str]) -> Result<Table, String> {
        let f = File::create(dir.join(format!("{name}.csv"))).map_err(|e| e.to_string())?;
        let mut w = csv::Writer::from_writer(BufWriter::new(f));
        w.write_record(columns).map_err(|e| e.to_string())?;
        Ok(Table(w, 0))
    }
    fn row<S: AsRef<[u8]>>(&mut self, cells: impl IntoIterator<Item = S>) -> Result<(), String> {
        self.1 += 1;
        self.0.write_record(cells).map_err(|e| e.to_string())
    }
    fn done(mut self) -> Result<usize, String> {
        self.0.flush().map_err(|e| e.to_string())?;
        Ok(self.1)
    }
}

pub fn export_tables(s: &mut Session, folder: &Path, date: &str, include_restricted: bool) -> Result<Tables, String> {
    if !folder.is_dir() {
        return Err(format!("{} is not a folder", folder.display()));
    }
    outside_project(s, folder)?;
    let entries = crate::lexicon::lexicon_list(s, "")?;
    let p = session::project(s)?;
    let date = crate::corrections::date_or_today(date);

    let mut open: HashMap<String, (String, String)> = HashMap::new();
    let mut restricted = 0;
    let mut order = Vec::new();
    for t in p.proj.entities_of_kind("text")? {
        let access = p.text_access(&t)?;
        if include_restricted || access == "open" {
            open.insert(t.clone(), (p.proj.field_str(&t, "title")?.unwrap_or_default(), access));
            order.push(t);
        } else {
            restricted += 1;
        }
    }

    let mut target = folder.join(format!("wugs-data-{date}"));
    let mut k = 2;
    while target.symlink_metadata().is_ok() {
        target = folder.join(format!("wugs-data-{date}-{k}"));
        k += 1;
    }
    let scratch = folder.join(format!(".{}.partial", target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()));
    let written = (|| {
        fs::create_dir(&scratch).map_err(|e| format!("{}: {e}", scratch.display()))?;
        let mut sentences = Table::new(&scratch, "sentences", &["sentence_id", "text_id", "track", "number", "start_s", "end_s", "sentence", "translation", "words"])?;
        let mut words = Table::new(&scratch, "words", &["sentence_id", "text_id", "position", "word", "word_key", "morphemes", "gloss", "lemma", "upos", "xpos", "feats", "head", "deprel"])?;
        let mut morphs = Table::new(&scratch, "morphs", &["sentence_id", "text_id", "position", "place", "morpheme", "type", "gloss", "sense_id"])?;
        let mut tracks: HashMap<String, String> = HashMap::new();
        let mut per_text: HashMap<String, (usize, usize)> = HashMap::new();
        let mut numbers: HashMap<(String, String), usize> = HashMap::new();
        each_segment(p, Read::Analyses, &Scope::all(), |seg| {
            if !open.contains_key(&seg.text) {
                return Ok(());
            }
            let sentence = one_line(&p.proj.field_str(&seg.id, "content")?.unwrap_or_default());
            let tier = p.proj.field_str(&seg.id, "tier")?.unwrap_or_default();
            let number = {
                let n = numbers.entry((seg.text.clone(), tier.clone())).or_default();
                *n += 1;
                *n
            };
            let track = match tracks.get(&tier) {
                Some(t) => t.clone(),
                None => {
                    let t = p.proj.field_str(&tier, "name")?.unwrap_or_default();
                    tracks.insert(tier.clone(), t.clone());
                    t
                }
            };
            let ids = crate::cqp::token_ids(p, &seg.id)?;
            let toks = crate::cqp::tokens_of(p, &seg.id)?;
            let mut spoken = 0;
            for (i, t) in toks.iter().enumerate() {
                let at = (i + 1).to_string();
                spoken += usize::from(t.upos != "PUNCT");
                let ms = ids.get(i).map_or_else(|| Ok(Vec::new()), |id| morphs_of(p, id))?;
                let joined = crate::concordance::joined(&ms.iter().map(|m| (m.surface.clone(), m.kind.clone())).collect::<Vec<_>>());
                for (n, m) in ms.iter().enumerate() {
                    morphs.row([&seg.id, &seg.text, &at, &(n + 1).to_string(), &m.surface, &m.kind, &m.gloss, m.sense.as_ref().unwrap_or(&String::new())])?;
                }
                let head = t.head.map(|h| h.to_string()).unwrap_or_default();
                words.row([&seg.id, &seg.text, &at, &t.word, &wugs_model::fold_key(&t.word), &joined, &t.gloss, &t.lemma, &t.upos, &t.xpos, &t.feats, &head, &t.deprel])?;
            }
            let seconds = |f: &str| -> Result<String, String> { Ok(p.proj.field(&seg.id, f)?.and_then(|(v, _)| v.as_f64()).map(|ms| format!("{:.3}", ms / 1000.0)).unwrap_or_default()) };
            let translation = translations_of(p, &seg.id)?.into_iter().next().map(|(_, t)| one_line(&t)).unwrap_or_default();
            sentences.row([&seg.id, &seg.text, &track, &number.to_string(), &seconds("start")?, &seconds("end")?, &sentence, &translation, &spoken.to_string()])?;
            let c = per_text.entry(seg.text.clone()).or_default();
            c.0 += 1;
            c.1 += spoken;
            Ok(())
        })?;

        let mut details = Vec::new();
        let mut keys = BTreeSet::new();
        for t in &order {
            let m: HashMap<String, String> = p.text_metadata(t)?.into_iter().collect();
            keys.extend(m.keys().cloned());
            details.push(m);
        }
        // A detail named as one of the fixed columns would make two of that name.
        let fixed = ["text_id", "title", "access", "sentences", "words"];
        let named: Vec<String> = keys.iter().map(|k| if fixed.contains(&k.as_str()) { format!("detail_{k}") } else { k.clone() }).collect();
        let columns: Vec<&str> = fixed.into_iter().chain(named.iter().map(String::as_str)).collect();
        let mut texts = Table::new(&scratch, "texts", &columns)?;
        for (t, m) in order.iter().zip(&details) {
            let (title, access) = &open[t];
            let (n, w) = per_text.get(t).copied().unwrap_or_default();
            texts.row([t.clone(), title.clone(), access.clone(), n.to_string(), w.to_string()].into_iter().chain(keys.iter().map(|k| m.get(k).cloned().unwrap_or_default())))?;
        }

        let mut senses = Table::new(&scratch, "senses", &["sense_id", "entry_id", "headword", "homograph", "category", "gloss", "definition"])?;
        for e in &entries {
            let v = crate::lexicon::entry_view(p, &e.id)?;
            let homograph = v.homograph.map(|h| h.to_string()).unwrap_or_default();
            // An entry with no sense yet is still an entry.
            if v.senses.is_empty() {
                senses.row(["", &e.id, &v.lemma, &homograph, &v.pos_of_speech, "", ""])?;
            }
            for x in &v.senses {
                senses.row([&x.id, &e.id, &v.lemma, &homograph, &v.pos_of_speech, &x.gloss, &one_line(&x.definition)])?;
            }
        }
        let made = Tables { path: target.display().to_string(), texts: texts.done()?, sentences: sentences.done()?, words: words.done()?, morphs: morphs.done()?, senses: senses.done()?, restricted_left_out: restricted };
        let put = |name: &str, body: &str| fs::write(scratch.join(name), body).map_err(|e| e.to_string());
        put("start.ipynb", &notebook(PY))?;
        put("start.R", R)?;
        put("README.md", &readme(p.project_language()?.name.trim(), &date, &made, include_restricted))?;
        fs::rename(&scratch, &target).map_err(|e| e.to_string())?;
        Ok(made)
    })();
    if written.is_err() {
        let _ = fs::remove_dir_all(&scratch);
    }
    written
}

fn readme(language: &str, date: &str, t: &Tables, all: bool) -> String {
    format!(
        "# {} as tables\n\n\
Made by wugs {} on {date}. Every file is CSV in UTF-8, with a header row.\n\n\
Open `start.ipynb` in Jupyter, VS Code or Google Colab (upload the CSV files beside it), or `start.R` in RStudio. Both read the tables and answer a few first questions; go on from there.\n\n\
| File | A row is | Rows |\n| --- | --- | --- |\n\
| `texts.csv` | a text, with its details | {} |\n\
| `sentences.csv` | a transcribed segment | {} |\n\
| `words.csv` | a word in a sentence | {} |\n\
| `morphs.csv` | a morpheme in a word | {} |\n\
| `senses.csv` | a meaning of a dictionary entry | {} |\n\n\
## How they join\n\n\
- `text_id` is in every table but `senses.csv`; `sentence_id` joins sentences, words and morphs.\n\
- `position` is the word's place in its sentence, from 1; a morpheme has the `position` of its word and its own `place` in it.\n\
- `sense_id` in `morphs.csv` points to `senses.csv`. It is empty where nobody has linked the morpheme.\n\n\
## Columns that need a word\n\n\
- `number`: the sentence's place on its track, from 1. `start_s` and `end_s` are seconds; empty when the sentence is not timed.\n\
- `translation`: the first translation.\n\
- `word_key`: the word in lower case, as wugs counts words. Accents and tone marks stay.\n\
- `morphemes` and `gloss`: joined with `-`, `=` for clitics and `~` for reduplication. `?` is a morpheme without a gloss.\n\
- `lemma`, `upos`, `xpos`, `feats`, `deprel`: from the sentence's tagging where it has any, else from the linked dictionary entry. `head` is the `position` of the word this one depends on, 0 for the root.\n\
- Punctuation, where a text keeps it, is a row with `upos` PUNCT; the `words` counts leave it out.\n\n\
A word can really be `NA` or `null`. Many programs read those as missing; the starter files say how to keep them.\n\n\
## Before you share these files\n\n\
They hold what people said. Check that their consent covers your use. Texts that are not open were {}; the `access` column says which are which. Nothing about the speakers is here except what the texts' own details and track names say.\n",
        if language.is_empty() { "A language project" } else { language },
        env!("CARGO_PKG_VERSION"),
        t.texts,
        t.sentences,
        t.words,
        t.morphs,
        t.senses,
        if all { "included, as asked" } else { "left out" }
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn rows(dir: &Path, name: &str) -> Vec<HashMap<String, String>> {
        csv::Reader::from_path(dir.join(format!("{name}.csv"))).unwrap().deserialize().map(|r| r.unwrap()).collect()
    }

    /// Run a program when this computer has it; its output, or None.
    fn run(program: &str, args: &[&str], dir: &Path) -> Option<String> {
        let out = Command::new(program).args(args).current_dir(dir).env("PYTHONIOENCODING", "utf-8").output().ok()?;
        assert!(out.status.success(), "{program}: {}", String::from_utf8_lossy(&out.stderr));
        Some(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    #[test]
    fn the_project_becomes_joined_tables_that_the_starters_read() {
        let dir = std::env::temp_dir().join(format!("wugs-dataframes-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut s: Session = None;
        crate::sample::open_sample(&mut s, &dir.join("sample"), "prs_Ana").unwrap();
        let tier = {
            let p = session::project(&mut s).unwrap();
            let tier = session::utterance_tier(p).unwrap();
            // Words that programs take for a missing value, a comma, a quote and a detail named like a column.
            let (t, _) = p.import_written_text("Traps, \"quoted\"", &tier, &["NA null nan, kesi", "NA"]).unwrap();
            p.set_text_metadata(&t, "words", "many").unwrap();
            p.set_text_metadata(&t, "genre", "test").unwrap();
            let (closed, _) = p.import_written_text("Closed", &tier, &["secretword here"]).unwrap();
            p.set_access(&closed, "restricted").unwrap();
            tier
        };
        assert!(!tier.is_empty());
        let out = dir.join("out");
        fs::create_dir_all(&out).unwrap();
        let r = export_tables(&mut s, &out, "2026-12-30", false).unwrap();
        assert_eq!((r.texts, r.restricted_left_out), (2, 1));
        let at = Path::new(&r.path);
        let (texts, sentences, words, morphs, senses) = (rows(at, "texts"), rows(at, "sentences"), rows(at, "words"), rows(at, "morphs"), rows(at, "senses"));
        assert_eq!((texts.len(), sentences.len(), words.len(), morphs.len(), senses.len()), (r.texts, r.sentences, r.words, r.morphs, r.senses));
        let trap = texts.iter().find(|t| t["title"].starts_with("Traps")).unwrap();
        assert_eq!((trap["title"].as_str(), trap["words"].as_str(), trap["detail_words"].as_str(), trap["genre"].as_str(), trap["sentences"].as_str()), ("Traps, \"quoted\"", "5", "many", "test", "2"));
        for f in fs::read_dir(at).unwrap().flatten() {
            assert!(!fs::read_to_string(f.path()).unwrap().contains("secretword"), "{:?} holds a restricted text", f.path());
        }
        // The tutorial's first sentence, its words, morphs and the entry behind one.
        let first = sentences.iter().find(|x| x["sentence"] == "wʌn tuː θɹiː").unwrap();
        assert!(first["start_s"].parse::<f64>().unwrap() < first["end_s"].parse::<f64>().unwrap());
        assert_ne!(first["translation"], "");
        let of: Vec<_> = words.iter().filter(|w| w["sentence_id"] == first["sentence_id"]).collect();
        assert_eq!(of.iter().map(|w| (w["position"].as_str(), w["word"].as_str(), w["gloss"].as_str())).collect::<Vec<_>>(), [("1", "wʌn", "one"), ("2", "tuː", "two"), ("3", "θɹiː", "three")]);
        let m = morphs.iter().find(|m| m["sentence_id"] == first["sentence_id"] && m["position"] == "2").unwrap();
        assert_eq!(senses.iter().find(|x| x["sense_id"] == m["sense_id"]).unwrap()["headword"], "tuː");
        // A second one goes beside it.
        assert!(export_tables(&mut s, &out, "2026-12-30", true).unwrap().path.ends_with("wugs-data-2026-12-30-2"));

        // The starters run on it, and keep the words that look like missing values.
        let has_pandas = Command::new("python3").args(["-c", "import pandas"]).output().is_ok_and(|o| o.status.success());
        if has_pandas {
            let said = run("python3", &["-c", &format!("{PY}\nprint(sorted(set(words['word_key'])))\nprint(len(found), look_for)")], at).unwrap();
            assert!(said.contains("'na'") && said.contains("'null'") && said.contains("'nan'"), "{said}");
        }
        if let Some(said) = run("Rscript", &["start.R"], at) {
            assert!(said.contains("wʌn") || said.contains("<U+"), "{said}");
            assert!(said.contains("na ") || said.contains("na\n"), "{said}");
        }
        // `WUGS_KEEP_TABLES=1` keeps the folder, to open the notebook by hand.
        if std::env::var("WUGS_KEEP_TABLES").is_ok() {
            println!("{}", r.path);
            return;
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_notebook_is_the_script_in_cells() {
        let nb: serde_json::Value = serde_json::from_str(&notebook(PY)).unwrap();
        let cells = nb["cells"].as_array().unwrap();
        assert_eq!(cells[0]["cell_type"], "markdown");
        assert!(cells[0]["source"].as_str().unwrap().starts_with("# Start here\nThe tables"));
        assert!(cells[1]["source"].as_str().unwrap().starts_with("import pandas as pd"));
        assert!(cells.iter().filter(|c| c["cell_type"] == "code").all(|c| c["outputs"].is_array()));
        assert_eq!(cells.len(), PY.matches("# %%").count());
    }
}
