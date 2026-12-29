//! The package index (`docs/design/PACKAGES.md` §4): one JSON file per
//! package version says where it lives, at which commit, and the SHA-256 and
//! size of every file, so an author's repository can be downloaded from
//! without being trusted. The index's own checks, the app's publisher and
//! the app's installer all read entries through this module.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::{file_list_sha256, ListedFile};

/// The version of this format.
pub const SCHEMA: u32 = 1;
/// Package types an index lists. Code plugins wait for a sandbox (item 36).
pub const KINDS: [&str; 4] = ["kit", "model", "dataset", "integration"];
/// An entry, and the whole catalogue, larger than this is refused.
pub const MAX_ENTRY_BYTES: usize = 1 << 20;
pub const MAX_CATALOGUE_BYTES: usize = 32 << 20;
const FILES_MAX: usize = 5000;
const TEXT_MAX: usize = 500;
const NAME_MAX: usize = 80;

/// One version of one package.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub schema: u32,
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    pub version: String,
    pub name: String,
    pub summary: String,
    pub license: String,
    pub authors: Vec<String>,
    /// The author's repository: `https://github.com/<owner>/<repository>`.
    pub source: String,
    /// The release tag the commit was read from.
    pub tag: String,
    /// The commit the files are fetched at. Empty only until the index's
    /// checks have read it from the tag.
    pub commit: String,
    pub files: Vec<FileEntry>,
    /// SHA-256 of the file list in canonical form, what a kit's `[[requires]]` pins.
    pub files_sha256: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub requires: Vec<Pin>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileEntry {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

/// A package this one relies on, by the hash of its file list.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pin {
    #[serde(rename = "type")]
    pub kind: String,
    pub id: String,
    pub version: String,
    pub files_sha256: String,
}

/// Every listed version, the one file clients fetch.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Catalogue {
    pub schema: u32,
    pub packages: Vec<Entry>,
}

fn hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

fn plain(s: &str, more: &[u8]) -> bool {
    !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || more.contains(&c))
}

/// `https://github.com/<owner>/<repository>` as `(owner, repository)`.
pub fn github(source: &str) -> Option<(&str, &str)> {
    let rest = source.strip_prefix("https://github.com/")?;
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    let (owner, repo) = rest.split_once('/')?;
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    (owner.len() <= 39 && repo.len() <= 100 && plain(owner, b"-") && plain(repo, b"-_.") && !repo.starts_with('.') && !repo.contains("..")).then_some((owner, repo))
}

/// A folder- and URL-safe name: an id, a version or a part of a path.
fn part(s: &str) -> bool {
    plain(s, b".-_+") && !s.starts_with('.') && !s.ends_with('.') && !s.contains("..") && !device(s)
}

/// Windows reads these names as devices whatever follows the dot.
fn device(s: &str) -> bool {
    let stem = s.split('.').next().unwrap_or("").to_ascii_lowercase();
    matches!(stem.as_str(), "con" | "prn" | "aux" | "nul") || (stem.len() == 4 && (stem.starts_with("com") || stem.starts_with("lpt")) && stem.as_bytes()[3].is_ascii_digit())
}

fn path_ok(p: &str) -> bool {
    p.len() <= 200 && p.split('/').all(part)
}

/// Where an entry's file belongs in the index repository.
pub fn entry_path(kind: &str, id: &str, version: &str) -> String {
    format!("packages/{kind}/{id}/{version}.json")
}

impl Entry {
    /// The entry's files as the canonical list reads them.
    pub fn listed(&self) -> Vec<ListedFile> {
        self.files.iter().map(|f| ListedFile { path: f.path.clone(), size: f.size, sha256: f.sha256.clone() }).collect()
    }

    pub fn bytes(&self) -> u64 {
        self.files.iter().fold(0, |n, f| n.saturating_add(f.size))
    }

    /// Everything wrong with the entry, in words. A listed entry also names its commit.
    pub fn problems(&self, listed: bool) -> Vec<String> {
        let mut out = Vec::new();
        let mut need = |ok: bool, why: &str| {
            if !ok {
                out.push(why.to_string());
            }
        };
        need(self.schema == SCHEMA, "schema is 1");
        need(KINDS.contains(&self.kind.as_str()), "type is kit, model, dataset or integration");
        need(part(&self.id) && self.id.len() <= 64 && !self.id.bytes().any(|c| c.is_ascii_uppercase()), "id is lowercase letters, digits, '.', '-' and '_', at most 64");
        need(part(&self.version) && self.version.len() <= 40, "version is letters, digits, '.', '-', '+' and '_', like \"1.2.0\"");
        let text = |s: &str, max: usize| !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control);
        need(text(&self.name, NAME_MAX), "name is one line, at most 80 characters");
        need(text(&self.summary, TEXT_MAX), "summary is one line, at most 500 characters");
        need(text(&self.license, NAME_MAX), "license is named, like \"CC-BY-4.0\"");
        need(!self.authors.is_empty() && self.authors.len() <= 16 && self.authors.iter().all(|a| text(a, NAME_MAX)), "authors names 1 to 16 people or groups");
        need(github(&self.source).is_some(), "source is a repository, like https://github.com/you/your-kit");
        need(part(&self.tag) && self.tag.len() <= 60, "tag is the release's tag, like \"v1.2.0\"");
        need(hex(&self.commit, 40) || (!listed && self.commit.is_empty()), "commit is the 40-digit commit of the tag");
        need(!self.files.is_empty() && self.files.len() <= FILES_MAX, "files lists 1 to 5000 files");
        need(self.files.iter().all(|f| path_ok(&f.path)), "every file has a plain relative path (letters, digits, '.', '-', '_' and '+')");
        need(self.files.iter().all(|f| hex(&f.sha256, 64)), "every file has a SHA-256 of 64 lowercase hex digits");
        let folded: BTreeSet<String> = self.files.iter().map(|f| f.path.to_ascii_lowercase()).collect();
        need(folded.len() == self.files.len(), "no two files have the same name apart from case");
        need(self.files_sha256 == file_list_sha256(&self.listed()), "files_sha256 is the hash of this list of files");
        need(self.kind != "kit" || self.files.iter().any(|f| f.path == "kit.toml"), "a kit's files include kit.toml");
        need(
            self.requires.len() <= 32 && self.requires.iter().all(|r| r.kind != "kit" && KINDS.contains(&r.kind.as_str()) && part(&r.id) && part(&r.version) && hex(&r.files_sha256, 64)),
            "every requirement names a model, dataset or integration, its version and files_sha256",
        );
        out
    }

    /// Where a file is fetched from: the author's repository at the listed
    /// commit. None for a path the entry does not list, or before a commit.
    pub fn url(&self, path: &str) -> Option<String> {
        let (owner, repo) = github(&self.source)?;
        let f = self.files.iter().find(|f| f.path == path && path_ok(path))?;
        hex(&self.commit, 40).then(|| format!("https://raw.githubusercontent.com/{owner}/{repo}/{}/{}", self.commit, f.path.replace('+', "%2B")))
    }

    /// The entry as its file in the index: two-space JSON ending in a newline.
    pub fn to_json(&self) -> String {
        serde_json::to_string_pretty(self).expect("an entry is plain data") + "\n"
    }
}

/// One entry's file, read and checked.
pub fn read_entry(text: &str, listed: bool) -> Result<Entry, Vec<String>> {
    if text.len() > MAX_ENTRY_BYTES {
        return Err(vec!["an entry is at most 1 MB".into()]);
    }
    let e: Entry = serde_json::from_str(text).map_err(|e| vec![e.to_string()])?;
    let problems = e.problems(listed);
    if problems.is_empty() { Ok(e) } else { Err(problems) }
}

/// The catalogue of `(path in the index, text)` entry files. Every problem of
/// every file is named; a version's file must sit where its entry says.
pub fn build_catalogue(files: &[(String, String)]) -> Result<Catalogue, Vec<String>> {
    let mut problems = Vec::new();
    let mut packages = BTreeMap::new();
    for (path, text) in files {
        match read_entry(text, true) {
            Err(p) => problems.extend(p.into_iter().map(|p| format!("{path}: {p}"))),
            Ok(e) if *path != entry_path(&e.kind, &e.id, &e.version) => problems.push(format!("{path}: this entry belongs in {}", entry_path(&e.kind, &e.id, &e.version))),
            Ok(e) => {
                packages.insert((e.kind.clone(), e.id.clone(), e.version.clone()), e);
            }
        }
    }
    // A requirement the index lists must be pinned to what the index lists.
    for e in packages.values() {
        for r in &e.requires {
            match packages.get(&(r.kind.clone(), r.id.clone(), r.version.clone())) {
                None => problems.push(format!("{} {}: requires {} {} {}, which the index does not list", e.kind, e.id, r.kind, r.id, r.version)),
                Some(x) if x.files_sha256 != r.files_sha256 => problems.push(format!("{} {}: its files_sha256 for {} {} is not the listed one", e.kind, e.id, r.id, r.version)),
                Some(_) => {}
            }
        }
    }
    if problems.is_empty() { Ok(Catalogue { schema: SCHEMA, packages: packages.into_values().collect() }) } else { Err(problems) }
}

/// A fetched catalogue. Entries this build cannot use (a newer schema, a
/// broken entry) are left out and counted, so one bad entry never hides the rest.
pub fn read_catalogue(text: &str) -> Result<(Catalogue, usize), String> {
    if text.len() > MAX_CATALOGUE_BYTES {
        return Err("the catalogue is larger than a catalogue may be".into());
    }
    #[derive(Deserialize)]
    struct Loose {
        packages: Vec<serde_json::Value>,
    }
    let loose: Loose = serde_json::from_str(text).map_err(|e| format!("this is not a package catalogue: {e}"))?;
    let all = loose.packages.len();
    let mut seen = BTreeSet::new();
    let packages: Vec<Entry> = loose
        .packages
        .into_iter()
        .filter_map(|v| serde_json::from_value::<Entry>(v).ok())
        .filter(|e| e.problems(true).is_empty() && seen.insert((e.kind.clone(), e.id.clone(), e.version.clone())))
        .collect();
    let left_out = all - packages.len();
    Ok((Catalogue { schema: SCHEMA, packages }, left_out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry() -> Entry {
        let files = vec![
            FileEntry { path: "kit.toml".into(), size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad".into() },
            FileEntry { path: "examples/sample/a.txt".into(), size: 6, sha256: "5891b5b522d5df086d0ff0b110fbd9d21bb4fc7163af34d08286a2e846f6be03".into() },
        ];
        let mut e = Entry {
            schema: 1,
            kind: "kit".into(),
            id: "org.test.field".into(),
            version: "0.2.0".into(),
            name: "Field".into(),
            summary: "A kit.".into(),
            license: "MPL-2.0".into(),
            authors: vec!["A. Tester".into()],
            source: "https://github.com/tester/field-kit".into(),
            tag: "v0.2.0".into(),
            commit: "0123456789abcdef0123456789abcdef01234567".into(),
            files,
            ..Entry::default()
        };
        e.files_sha256 = file_list_sha256(&e.listed());
        e
    }

    #[test]
    fn an_entry_reads_back_and_names_where_its_files_are() {
        let e = entry();
        assert_eq!(read_entry(&e.to_json(), true).unwrap(), e);
        assert_eq!(e.url("kit.toml").unwrap(), "https://raw.githubusercontent.com/tester/field-kit/0123456789abcdef0123456789abcdef01234567/kit.toml");
        assert_eq!(e.url("other.toml"), None, "only listed files have an address");
        assert_eq!(e.bytes(), 9);
        let mut draft = e.clone();
        draft.commit.clear();
        assert!(draft.problems(false).is_empty());
        assert_eq!(draft.problems(true).len(), 1);
        assert_eq!(draft.url("kit.toml"), None);
    }

    #[test]
    fn what_an_index_must_refuse() {
        type Change = fn(&mut Entry);
        let bad: [(&str, Change); 14] = [
            ("schema", |e| e.schema = 2),
            ("type", |e| e.kind = "plugin".into()),
            ("id", |e| e.id = "Org.Test".into()),
            ("id", |e| e.id = "nul.kit".into()),
            ("version", |e| e.version = "../1".into()),
            ("license", |e| e.license = " ".into()),
            ("authors", |e| e.authors.clear()),
            ("source", |e| e.source = "https://github.com.evil.example/a/b".into()),
            ("tag", |e| e.tag = "a/b".into()),
            ("commit", |e| e.commit = "main".into()),
            ("path", |e| e.files[1].path = "../../x".into()),
            ("case", |e| e.files[1].path = "KIT.toml".into()),
            ("files_sha256", |e| e.files[0].size = 4),
            ("kit.toml", |e| e.files[0].path = "other.toml".into()),
        ];
        for (word, change) in bad {
            let mut e = entry();
            change(&mut e);
            let p = e.problems(true);
            assert!(p.iter().any(|p| p.contains(word)), "{word}: {p:?}");
        }
        assert!(read_entry(&entry().to_json().replacen("\"name\"", "\"nmae\"", 1), true).is_err(), "a misspelt key is refused");
    }

    #[test]
    fn github_addresses() {
        assert_eq!(github("https://github.com/a-b/c.d_e/"), Some(("a-b", "c.d_e")));
        assert_eq!(github("https://github.com/a/b.git"), Some(("a", "b")));
        for bad in ["http://github.com/a/b", "https://github.com/a", "https://github.com/a/b/c", "https://github.com/a/..", "https://github.com/a/b?x", "https://gitlab.com/a/b"] {
            assert_eq!(github(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_catalogue_is_built_whole_or_says_every_problem_and_reads_what_it_can() {
        let e = entry();
        let good = (entry_path("kit", &e.id, &e.version), e.to_json());
        let c = build_catalogue(std::slice::from_ref(&good)).unwrap();
        assert_eq!(c.packages, vec![e.clone()]);
        // In the wrong place, or requiring what the index does not list.
        assert!(build_catalogue(&[("packages/kit/else/0.2.0.json".into(), e.to_json())]).unwrap_err()[0].contains("belongs in"));
        let mut needs = e.clone();
        needs.requires = vec![Pin { kind: "model".into(), id: "m".into(), version: "1".into(), files_sha256: "a".repeat(64) }];
        assert!(build_catalogue(&[(good.0.clone(), needs.to_json())]).unwrap_err()[0].contains("does not list"));
        // A client keeps the entries it can read.
        let mut v: serde_json::Value = serde_json::to_value(&c).unwrap();
        let mut newer = serde_json::to_value(&e).unwrap();
        newer["schema"] = 2.into();
        v["packages"].as_array_mut().unwrap().push(newer);
        v["packages"].as_array_mut().unwrap().push(serde_json::to_value(&e).unwrap());
        let (read, left_out) = read_catalogue(&v.to_string()).unwrap();
        assert_eq!((read.packages.len(), left_out), (1, 2), "a newer entry and a repeated one are left out");
        assert!(read_catalogue("<html>").is_err());
    }
}
