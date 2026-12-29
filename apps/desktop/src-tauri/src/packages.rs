//! Kits from a package index (`docs/design/PACKAGES.md` §4 and §6): the
//! indexes this computer reads, their catalogues (kept, so a list seen
//! online can be read offline), and installing or updating a kit from its
//! author's repository. Every file is checked against the size and SHA-256
//! its index lists before anything is installed, so the author's repository
//! never has to be trusted to stay as it was reviewed.

use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use wugs_bundle::sha256_hex;
use wugs_package::index::{self, Entry, FileEntry};

use crate::kits;

/// The wugs project's own index. Empty until it is open.
pub const PUBLIC: &str = "";
const MAX_INDEXES: usize = 20;
/// A kit is a settings file and perhaps an example project.
const MAX_KIT_BYTES: u64 = 200 << 20;

/// Get what is at an address, refusing more than so many bytes.
pub type Fetch<'a> = &'a dyn Fn(&str, u64) -> Result<Vec<u8>, String>;

pub fn fetch(url: &str, max: u64) -> Result<Vec<u8>, String> {
    use std::io::Read;
    use std::time::Duration;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_recv_body(Some(Duration::from_secs(600)))
        .https_only(true)
        .user_agent(concat!("wugs/", env!("CARGO_PKG_VERSION"), " (https://github.com/judecutler/wugs)"))
        .build()
        .into();
    let mut r = agent.get(url).call().map_err(|e| format!("Could not get {url} ({e})."))?;
    let mut bytes = Vec::new();
    r.body_mut().as_reader().take(max + 1).read_to_end(&mut bytes).map_err(|e| format!("{url} stopped part way ({e})."))?;
    if bytes.len() as u64 > max {
        return Err(format!("{url} is larger than it should be."));
    }
    Ok(bytes)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexView {
    pub url: String,
    /// When its list was last read, in seconds since 1970; none before that.
    pub read_at: Option<u64>,
    pub packages: usize,
    /// Entries this version of wugs cannot use.
    pub left_out: usize,
    /// Why the last look failed; the kept list is still shown.
    pub problem: String,
    /// The wugs project's own index, which cannot be removed.
    pub public: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Standing {
    /// Not on this computer.
    New,
    Installed,
    /// Installed from here, and the index lists a newer version.
    Update,
    /// Another kit with the same id is installed, so this one cannot be.
    Taken,
    /// A type this version of wugs cannot install from an index.
    Later,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageRow {
    pub index: String,
    pub kind: String,
    pub id: String,
    pub version: String,
    pub name: String,
    pub summary: String,
    pub license: String,
    pub authors: Vec<String>,
    pub source: String,
    pub bytes: u64,
    pub files: usize,
    /// What it relies on: type, id and version.
    pub requires: Vec<(String, String, String)>,
    pub standing: Standing,
    pub installed_version: String,
    /// The installed copy was edited since, so an update keeps the edits as a kit of their own.
    pub edited: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackagesView {
    pub indexes: Vec<IndexView>,
    pub packages: Vec<PackageRow>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub kit: kits::KitDto,
    pub updated: bool,
    /// The name of the copy that keeps the person's own edits, when there were any.
    pub kept_as: String,
    /// Packages the kit relies on that are not on this computer.
    pub missing: Vec<(String, String, String)>,
    pub view: PackagesView,
}

/// Where an installed kit came from.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Origin {
    index: String,
    source: String,
    version: String,
    files: Vec<FileEntry>,
}

// ---------------------------------------------------------------- indexes

/// The address of an index's catalogue: an `https://` address, a folder's
/// meaning the `catalogue.json` in it.
pub fn index_url(typed: &str) -> Result<String, String> {
    let t = typed.trim();
    let bad = || Err("The address of an index starts with https://, like https://example.org/wugs-index/.".to_string());
    let Some(rest) = t.strip_prefix("https://") else { return bad() };
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() || !host.contains('.') || t.len() > 500 || t.contains(['@', '?', '#', '\\']) || t.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return bad();
    }
    if t.ends_with(".json") {
        return Ok(t.into());
    }
    Ok(format!("{}/catalogue.json", t.trim_end_matches('/')))
}

fn list_path(app_data: &Path) -> PathBuf {
    app_data.join("package-indexes.json")
}

fn urls(app_data: &Path) -> Vec<String> {
    let own: Vec<String> = fs::read_to_string(list_path(app_data)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    let mut out: Vec<String> = Vec::new();
    for u in std::iter::once(PUBLIC.to_string()).chain(own) {
        if !u.is_empty() && !out.contains(&u) {
            out.push(u);
        }
    }
    out
}

fn write_urls(app_data: &Path, urls: &[String]) -> Result<(), String> {
    let own: Vec<&String> = urls.iter().filter(|u| *u != PUBLIC).collect();
    kits::write_atomic(&list_path(app_data), &serde_json::to_string_pretty(&own).map_err(|e| e.to_string())?)
}

fn cache_path(app_data: &Path, url: &str) -> PathBuf {
    app_data.join("package-catalogues").join(format!("{}.json", &sha256_hex(url.as_bytes())[..32]))
}

fn get_catalogue(app_data: &Path, url: &str, fetch: Fetch) -> Result<(), String> {
    let bytes = fetch(url, index::MAX_CATALOGUE_BYTES as u64)?;
    let text = String::from_utf8(bytes).map_err(|_| format!("{url} is not text."))?;
    index::read_catalogue(&text)?;
    kits::write_atomic(&cache_path(app_data, url), &text)
}

pub fn add_index(app_data: &Path, address: &str, fetch: Fetch) -> Result<PackagesView, String> {
    let url = index_url(address)?;
    let mut all = urls(app_data);
    if !all.contains(&url) {
        if all.len() >= MAX_INDEXES {
            return Err(format!("wugs reads at most {MAX_INDEXES} indexes. Remove one first."));
        }
        get_catalogue(app_data, &url, fetch)?;
        all.push(url);
        write_urls(app_data, &all)?;
    }
    view(app_data)
}

/// Stop reading an index. Kits installed from it stay.
pub fn remove_index(app_data: &Path, url: &str) -> Result<PackagesView, String> {
    let all: Vec<String> = urls(app_data).into_iter().filter(|u| u != url).collect();
    write_urls(app_data, &all)?;
    if url != PUBLIC {
        fs::remove_file(cache_path(app_data, url)).ok();
    }
    view(app_data)
}

/// Read every index again. One that cannot be read keeps its last list.
pub fn refresh(app_data: &Path, fetch: Fetch) -> Result<PackagesView, String> {
    let problems: Vec<(String, String)> = urls(app_data).into_iter().filter_map(|u| get_catalogue(app_data, &u, fetch).err().map(|e| (u, e))).collect();
    let mut v = view(app_data)?;
    for i in &mut v.indexes {
        if let Some((_, e)) = problems.iter().find(|(u, _)| *u == i.url) {
            i.problem = e.clone();
        }
    }
    Ok(v)
}

fn catalogue(app_data: &Path, url: &str) -> Option<(Vec<Entry>, usize, u64)> {
    let path = cache_path(app_data, url);
    let (c, left_out) = index::read_catalogue(&fs::read_to_string(&path).ok()?).ok()?;
    let at = fs::metadata(&path).ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_secs();
    Some((c.packages, left_out, at))
}

// ---------------------------------------------------------------- what is here

/// Versions in the order people mean: numbers as numbers, and `1.0-beta` before `1.0`.
pub fn by_version(a: &str, b: &str) -> Ordering {
    let split = |v: &str| {
        let v = v.split('+').next().unwrap_or("").to_string();
        match v.split_once('-') {
            Some((core, pre)) => (core.to_string(), Some(pre.to_string())),
            None => (v, None),
        }
    };
    let parts = |a: &str, b: &str, fill: &str| {
        let (x, y): (Vec<&str>, Vec<&str>) = (a.split('.').collect(), b.split('.').collect());
        (0..x.len().max(y.len()))
            .map(|i| {
                let (p, q) = (x.get(i).copied().unwrap_or(fill), y.get(i).copied().unwrap_or(fill));
                match (p.parse::<u64>(), q.parse::<u64>()) {
                    (Ok(p), Ok(q)) => p.cmp(&q),
                    (Ok(_), Err(_)) => if q.is_empty() { Ordering::Greater } else { Ordering::Less },
                    (Err(_), Ok(_)) => if p.is_empty() { Ordering::Less } else { Ordering::Greater },
                    _ => p.cmp(q),
                }
            })
            .find(|o| o.is_ne())
            .unwrap_or(Ordering::Equal)
    };
    let ((ac, ap), (bc, bp)) = (split(a), split(b));
    parts(&ac, &bc, "0").then_with(|| match (ap, bp) {
        (None, None) => Ordering::Equal,
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (Some(p), Some(q)) => parts(&p, &q, ""),
    })
}

fn origin_path(app_data: &Path, id: &str) -> PathBuf {
    app_data.join("kit-origins").join(format!("{id}.json"))
}

fn origin(app_data: &Path, id: &str) -> Option<Origin> {
    serde_json::from_str(&fs::read_to_string(origin_path(app_data, id)).ok()?).ok()
}

/// A deleted kit no longer comes from anywhere.
pub fn forget(app_data: &Path, id: &str) {
    if wugs_kit::valid_id(id) {
        fs::remove_file(origin_path(app_data, id)).ok();
    }
}

fn same_repository(a: &str, b: &str) -> bool {
    match (index::github(a), index::github(b)) {
        (Some((ao, ar)), Some((bo, br))) => ao.eq_ignore_ascii_case(bo) && ar.eq_ignore_ascii_case(br),
        _ => false,
    }
}

fn kit_edited(app_data: &Path, id: &str, from: &Origin) -> bool {
    let now = kits::code(app_data, id).map(|t| sha256_hex(t.as_bytes())).unwrap_or_default();
    !from.files.iter().any(|f| f.path == wugs_bundle::KIT_FILE && f.sha256 == now)
}

fn standing(app_data: &Path, index: &str, e: &Entry) -> (Standing, String, bool) {
    if e.kind != "kit" {
        return (Standing::Later, String::new(), false);
    }
    if kits::reserved(&e.id) || kits::STARTERS.iter().any(|(s, _)| *s == e.id) {
        return (Standing::Taken, String::new(), false);
    }
    if !kits::user_path(app_data, &e.id).is_ok_and(|p| p.exists()) {
        return (Standing::New, String::new(), false);
    }
    match origin(app_data, &e.id) {
        Some(o) if o.index == index && same_repository(&o.source, &e.source) => {
            let edited = kit_edited(app_data, &e.id, &o);
            let s = if by_version(&e.version, &o.version).is_gt() { Standing::Update } else { Standing::Installed };
            (s, o.version, edited)
        }
        _ => (Standing::Taken, String::new(), false),
    }
}

/// Every index and the newest version of each package it lists. The same id
/// in two indexes is two packages: one never updates the other.
pub fn view(app_data: &Path) -> Result<PackagesView, String> {
    let mut indexes = Vec::new();
    let mut packages: Vec<PackageRow> = Vec::new();
    for url in urls(app_data) {
        let Some((entries, left_out, at)) = catalogue(app_data, &url) else {
            indexes.push(IndexView { public: url == PUBLIC, url, read_at: None, packages: 0, left_out: 0, problem: String::new() });
            continue;
        };
        let mut newest: Vec<&Entry> = Vec::new();
        for e in &entries {
            match newest.iter_mut().find(|n| n.kind == e.kind && n.id == e.id) {
                Some(n) => {
                    if by_version(&e.version, &n.version).is_gt() {
                        *n = e;
                    }
                }
                None => newest.push(e),
            }
        }
        indexes.push(IndexView { public: url == PUBLIC, url: url.clone(), read_at: Some(at), packages: newest.len(), left_out, problem: String::new() });
        for e in newest {
            let (standing, installed_version, edited) = standing(app_data, &url, e);
            packages.push(PackageRow {
                index: url.clone(),
                kind: e.kind.clone(),
                id: e.id.clone(),
                version: e.version.clone(),
                name: e.name.clone(),
                summary: e.summary.clone(),
                license: e.license.clone(),
                authors: e.authors.clone(),
                source: e.source.clone(),
                bytes: e.bytes(),
                files: e.files.len(),
                requires: e.requires.iter().map(|r| (r.kind.clone(), r.id.clone(), r.version.clone())).collect(),
                standing,
                installed_version,
                edited,
            });
        }
    }
    packages.sort_by(|a, b| (a.name.to_lowercase(), &a.id, &a.index).cmp(&(b.name.to_lowercase(), &b.id, &b.index)));
    Ok(PackagesView { indexes, packages })
}

// ---------------------------------------------------------------- installing

/// Download a kit into `stage`, each file checked as it arrives.
fn download(e: &Entry, stage: &Path, fetch: Fetch) -> Result<(), String> {
    if e.bytes() > MAX_KIT_BYTES {
        return Err(format!("{} is larger than a kit may be ({} MB).", e.name, MAX_KIT_BYTES >> 20));
    }
    for f in &e.files {
        let url = e.url(&f.path).ok_or("the index does not say where this file is")?;
        let bytes = fetch(&url, f.size)?;
        if bytes.len() as u64 != f.size || sha256_hex(&bytes) != f.sha256 {
            return Err(format!("{} is not the file the index lists: it was changed or damaged. Nothing was installed.", f.path));
        }
        let to = stage.join(&f.path);
        fs::create_dir_all(to.parent().ok_or("no parent")?).map_err(|e| e.to_string())?;
        fs::write(&to, bytes).map_err(|e| format!("{}: {e}", to.display()))?;
    }
    Ok(())
}

/// The manifest, when it says what the index says about it.
fn checked_kit(e: &Entry, stage: &Path) -> Result<(wugs_kit::Kit, String), String> {
    let text = fs::read_to_string(stage.join(wugs_bundle::KIT_FILE)).map_err(|_| "kit.toml is not UTF-8 text".to_string())?;
    let kit = wugs_kit::parse(&text).map_err(|p| kits::problems_text(&p))?;
    let pins: Vec<_> = kit.bundle.iter().flat_map(|b| &b.requires).map(|r| (&r.kind, &r.id, &r.version, &r.files_sha256)).collect();
    let listed: Vec<_> = e.requires.iter().map(|r| (&r.kind, &r.id, &r.version, &r.files_sha256)).collect();
    if kit.id != e.id || kit.version != e.version || pins != listed {
        return Err(format!("The index and the kit file disagree about {}: its id, version or what it relies on. Nothing was installed.", e.name));
    }
    Ok((kit, text))
}

/// Put the example project in place. One the person changed is moved aside, never deleted.
fn place_examples(app_data: &Path, kit: &wugs_kit::Kit, stage: &Path, before: Option<&Origin>) -> Result<(), String> {
    let to = kits::examples_dir(app_data, &kit.id)?;
    let at = kit.bundle.as_ref().and_then(|b| b.examples.as_deref()).map(|a| a.trim_end_matches('/').to_string());
    if to.exists() {
        let mut now: Vec<(String, String)> = wugs_bundle::files_under(&to, "")?.into_iter().map(|(rel, abs)| Ok((rel, sha256_hex(&fs::read(abs).map_err(|e| e.to_string())?)))).collect::<Result<_, String>>()?;
        now.sort();
        // The old version may have kept its examples in another folder, so
        // files are compared by what follows the folder they share.
        let mut was: Vec<(String, String)> = before
            .iter()
            .flat_map(|o| &o.files)
            .filter(|f| f.path != wugs_bundle::KIT_FILE)
            .map(|f| (f.path.clone(), f.sha256.clone()))
            .collect();
        was.sort();
        let untouched = now.len() == was.len() && now.iter().zip(&was).all(|((n, h), (w, k))| h == k && w.ends_with(&format!("/{n}")));
        if untouched {
            fs::remove_dir_all(&to).map_err(|e| format!("{}: {e}", to.display()))?;
        } else {
            let aside = app_data.join("kit-examples-kept").join(format!("{}-{}", kit.id, wugs_model::ulid()));
            fs::create_dir_all(aside.parent().ok_or("no parent")?).map_err(|e| e.to_string())?;
            fs::rename(&to, &aside).map_err(|e| format!("{}: {e}", to.display()))?;
        }
    }
    if let Some(from) = at.map(|a| stage.join(a)).filter(|f| f.is_dir()) {
        fs::create_dir_all(to.parent().ok_or("no parent")?).map_err(|e| e.to_string())?;
        fs::rename(&from, &to).map_err(|e| format!("{}: {e}", to.display()))?;
    }
    Ok(())
}

/// Install a kit an index lists, or update the copy installed from it.
pub fn install(app_data: &Path, index: &str, kind: &str, id: &str, version: &str, fetch: Fetch) -> Result<Installed, String> {
    let (entries, ..) = catalogue(app_data, index).ok_or("This index has not been read yet.")?;
    let e = entries.into_iter().find(|e| e.kind == kind && e.id == id && e.version == version).ok_or("The index no longer lists this version. Read the indexes again.")?;
    let (standing, _, edited) = standing(app_data, index, &e);
    match standing {
        Standing::New | Standing::Update => {}
        Standing::Installed => return Err(format!("{} is already installed.", e.name)),
        Standing::Taken => return Err(format!("Another kit with the id {:?} is installed. Delete it first.", e.id)),
        Standing::Later => return Err("This version of wugs installs only kits from an index.".into()),
    }
    let stage = kits::staging(app_data)?;
    let result = (|| {
        download(&e, &stage, fetch)?;
        let (kit, text) = checked_kit(&e, &stage)?;
        let before = origin(app_data, id);
        let updated = standing == Standing::Update;
        // The person's own changes to the kit stay, as a kit of their own.
        let mut kept_as = String::new();
        if updated && edited {
            let old = kits::code(app_data, id)?;
            let name = wugs_kit::parse(&old).map(|k| k.name).unwrap_or_else(|_| e.name.clone());
            let name = format!("{} (mine)", name.chars().take(30).collect::<String>().trim_end());
            kept_as = kits::duplicate(app_data, id, &name)?.kit.name;
        }
        place_examples(app_data, &kit, &stage, before.as_ref())?;
        let entry = if updated { kits::save_code(app_data, id, &text)? } else { kits::install_text(app_data, &text)? };
        let from = Origin { index: index.into(), source: e.source.clone(), version: e.version.clone(), files: e.files.clone() };
        kits::write_atomic(&origin_path(app_data, id), &serde_json::to_string_pretty(&from).map_err(|e| e.to_string())?)?;
        let missing = e
            .requires
            .iter()
            .filter(|r| !kits::package_dir(app_data, &r.kind, &r.id, &r.version).is_ok_and(|d| d.is_dir()))
            .map(|r| (r.kind.clone(), r.id.clone(), r.version.clone()))
            .collect();
        Ok(Installed { kit: entry.kit, updated, kept_as, missing, view: view(app_data)? })
    })();
    fs::remove_dir_all(&stage).ok();
    result
}
