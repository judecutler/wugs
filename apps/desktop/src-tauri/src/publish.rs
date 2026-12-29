//! Prepare a kit to be published (`docs/design/PACKAGES.md` §5, its first
//! stage): a folder with what goes into the author's own repository, the
//! index entry that will point at it, and the steps to do by hand. Nothing
//! is sent anywhere.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use wugs_kit::Sharing;
use wugs_package::index::{self, Entry, FileEntry, Pin};

use crate::kits;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharingDto {
    pub license: String,
    pub source: String,
    pub authors: Vec<String>,
    pub summary: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prepared {
    pub folder: String,
    pub files: usize,
    pub bytes: u64,
}

/// Write who shares a kit, under what terms and where, into its file.
pub fn set_sharing(app_data: &Path, id: &str, s: &SharingDto) -> Result<kits::KitEntry, String> {
    let line = |t: &str| t.split_whitespace().collect::<Vec<_>>().join(" ");
    let clean = Sharing {
        license: line(&s.license),
        source: line(&s.source),
        authors: s.authors.iter().map(|a| line(a)).filter(|a| !a.is_empty()).collect(),
        summary: line(&s.summary),
    };
    let text = kits::code(app_data, id)?;
    let out = wugs_kit::set_sharing(&text, &clean).map_err(|p| kits::problems_text(&p))?;
    kits::save_code(app_data, id, &out)
}

/// The files that make up a kit package: its manifest and, when it names
/// one that is installed here, its example project.
fn files_of(app_data: &Path, id: &str, kit: &wugs_kit::Kit, text: &str) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut files = vec![(wugs_bundle::KIT_FILE.to_string(), text.as_bytes().to_vec())];
    if let Some(at) = kit.bundle.as_ref().and_then(|b| b.examples.as_deref()) {
        let dir = kits::examples_dir(app_data, id)?;
        if !dir.is_dir() {
            return Err("This kit names an example project that is not on this computer, so it cannot be published from here.".into());
        }
        for (rel, abs) in wugs_bundle::files_under(&dir, &format!("{}/", at.trim_end_matches('/')))? {
            files.push((rel, fs::read(&abs).map_err(|e| format!("{}: {e}", abs.display()))?));
        }
    }
    Ok(files)
}

/// The entry for the index. Its commit is empty: it is read from the tag
/// once the release exists.
fn entry_of(kit: &wugs_kit::Kit, files: &[(String, Vec<u8>)]) -> Entry {
    let b = kit.bundle.clone().unwrap_or_default();
    let mut e = Entry {
        schema: index::SCHEMA,
        kind: "kit".into(),
        id: kit.id.clone(),
        version: kit.version.clone(),
        name: kit.name.clone(),
        summary: b.summary,
        license: b.license,
        authors: b.authors,
        source: b.source,
        tag: format!("v{}", kit.version),
        files: files.iter().map(|(path, bytes)| FileEntry { path: path.clone(), size: bytes.len() as u64, sha256: wugs_bundle::sha256_hex(bytes) }).collect(),
        requires: b.requires.into_iter().map(|r| Pin { kind: r.kind, id: r.id, version: r.version, files_sha256: r.files_sha256 }).collect(),
        ..Entry::default()
    };
    e.files.sort_by(|a, b| a.path.as_bytes().cmp(b.path.as_bytes()));
    e.files_sha256 = wugs_package::file_list_sha256(&e.listed());
    e
}

/// What still has to be filled in, in the words the form uses.
fn missing(e: &Entry) -> Vec<&'static str> {
    let mut out = Vec::new();
    for (empty, what) in [
        (e.version.is_empty(), "a version"),
        (e.authors.is_empty(), "who made it"),
        (e.summary.is_empty(), "a summary"),
        (e.license.is_empty(), "a licence"),
        (e.source.is_empty(), "the address of its repository"),
    ] {
        if empty {
            out.push(what);
        }
    }
    out
}

fn readme(e: &Entry) -> String {
    format!(
        "# {}\n\n{}\n\nA kit for [wugs](https://github.com/judecutler/wugs), the open linguistics workspace. A kit decides which tools wugs offers and how the workspace starts. It holds no code.\n\n## Install\n\nDownload `kit.toml` from this repository. In wugs, open the **Kits** panel, press **Install a kit file…** and choose it.\n\n## Licence\n\n{}. By {}.\n",
        e.name,
        e.summary,
        e.license,
        e.authors.join(", ")
    )
}

fn steps(e: &Entry) -> String {
    let (owner, repo) = index::github(&e.source).unwrap_or_default();
    format!(
        "# Publish {name} {version}\n\nwugs prepared this folder. Nothing has been sent anywhere.\n\n## 1. Put it in your repository\n\n1. On GitHub, open {source}. If it does not exist yet, make a new public repository named `{repo}` under `{owner}`.\n2. Upload everything inside the `repository` folder, `.gitattributes` too: it stops Git from changing line endings, which would change the files' hashes.\n3. Add your licence ({license}) as a file. GitHub offers one under **Add file › Create new file › LICENSE**.\n4. Make a release with the tag `{tag}`.\n\nPeople can install the kit now: they download `kit.toml` and choose it in the Kits panel. If your kit has an example project, also attach the `.wugskit` file from **Save as a file…** to the release, so the example comes with it.\n\n## 2. List it in the wugs index\n\nThe file `index/{path}` says where your kit is and gives the hash of each file, so wugs can check a download. The public index is not open yet. Keep the file. When the index opens, you add it there with a pull request.\n\nIf you change any file in `repository`, raise the kit's version and prepare the folder again. The hashes no longer match otherwise.\n",
        name = e.name,
        version = e.version,
        source = e.source,
        license = e.license,
        tag = e.tag,
        path = index::entry_path(&e.kind, &e.id, &e.version),
    )
}

/// Write `<id>-<version>-publish[ (n)]` in `folder`, through a `.partial`
/// folder, so a failure leaves nothing half made.
pub fn prepare(app_data: &Path, id: &str, folder: &Path) -> Result<Prepared, String> {
    if !folder.is_dir() {
        return Err(format!("{} is not a folder", folder.display()));
    }
    if kits::built_in(id).is_some() || kits::STARTERS.iter().any(|(s, _)| *s == id) {
        return Err("This kit is published by the wugs project under this id. Duplicate it, and publish your copy.".into());
    }
    let text = kits::code(app_data, id)?;
    let kit = wugs_kit::parse(&text).map_err(|p| kits::problems_text(&p))?;
    let files = files_of(app_data, id, &kit, &text)?;
    let entry = entry_of(&kit, &files);
    let gaps = missing(&entry);
    if !gaps.is_empty() {
        return Err(format!("Before it can be published, the kit needs {}.", gaps.join(", ")));
    }
    let problems = entry.problems(false);
    if !problems.is_empty() {
        return Err(format!("The kit cannot be listed as it is:\n{}", problems.join("\n")));
    }
    let stem = format!("{}-{}-publish", entry.id, entry.version);
    let mut out = folder.join(&stem);
    let mut n = 2;
    while out.symlink_metadata().is_ok() {
        out = folder.join(format!("{stem} ({n})"));
        n += 1;
    }
    let partial = folder.join(format!(".{}.partial", wugs_model::ulid()));
    let result = (|| {
        let put = |path: PathBuf, bytes: &[u8]| {
            fs::create_dir_all(path.parent().expect("inside the folder")).map_err(|e| e.to_string())?;
            fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))
        };
        for (rel, bytes) in &files {
            put(partial.join("repository").join(rel), bytes)?;
        }
        put(partial.join("repository/README.md"), readme(&entry).as_bytes())?;
        put(partial.join("repository/.gitattributes"), b"# Keep every byte as published: the index lists each file's hash.\n* -text\n")?;
        put(partial.join("index").join(index::entry_path(&entry.kind, &entry.id, &entry.version)), entry.to_json().as_bytes())?;
        put(partial.join("STEPS.md"), steps(&entry).as_bytes())?;
        fs::rename(&partial, &out).map_err(|e| format!("{}: {e}", out.display()))
    })();
    if let Err(e) = result {
        fs::remove_dir_all(&partial).ok();
        return Err(e);
    }
    Ok(Prepared { folder: out.display().to_string(), files: entry.files.len(), bytes: entry.bytes() })
}
