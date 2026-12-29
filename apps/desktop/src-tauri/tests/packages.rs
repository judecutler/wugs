//! Kits from a package index, against a stand-in network.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use wugs_desktop::packages::{self, by_version, index_url, Standing};
use wugs_desktop::publish::{self, SharingDto};
use wugs_desktop::kits;
use wugs_package::index::{build_catalogue, entry_path, read_entry};

const INDEX: &str = "https://index.example.org/catalogue.json";

fn app_data() -> PathBuf {
    let d = std::env::temp_dir().join(format!("wugs-packages-{}", wugs_model::ulid()));
    fs::create_dir_all(&d).unwrap();
    d
}

/// Addresses and what is at them.
#[derive(Default)]
struct Net {
    at: RefCell<BTreeMap<String, Vec<u8>>>,
    entries: RefCell<Vec<(String, String)>>,
}

impl Net {
    fn get(&self, url: &str, max: u64) -> Result<Vec<u8>, String> {
        let b = self.at.borrow().get(url).cloned().ok_or(format!("Could not get {url} (404)."))?;
        if b.len() as u64 > max { Err("larger than it should be".into()) } else { Ok(b) }
    }

    /// What an author does: prepare a folder, push it, tag it, list it.
    fn publish(&self, author: &std::path::Path, id: &str, commit: char, with: &[(&str, &str)]) {
        let out = app_data();
        let p = PathBuf::from(publish::prepare(author, id, &out).unwrap().folder);
        let version = kits::list(author).unwrap().kits.iter().find(|k| k.kit.id == id).unwrap().kit.version.clone();
        let mut e = read_entry(&fs::read_to_string(p.join("index").join(entry_path("kit", id, &version))).unwrap(), false).unwrap();
        e.commit = commit.to_string().repeat(40);
        for f in &e.files {
            self.at.borrow_mut().insert(e.url(&f.path).unwrap(), fs::read(p.join("repository").join(&f.path)).unwrap());
        }
        for (path, bytes) in with {
            self.at.borrow_mut().insert(e.url(path).unwrap(), bytes.as_bytes().to_vec());
        }
        self.entries.borrow_mut().push((entry_path("kit", id, &version), e.to_json()));
        let c = build_catalogue(&self.entries.borrow()).unwrap();
        self.at.borrow_mut().insert(INDEX.into(), serde_json::to_vec(&c).unwrap());
    }
}

/// An author's kit with an example project.
fn author() -> (PathBuf, String) {
    let d = app_data();
    let id = kits::duplicate(&d, wugs_desktop::kits::BUNDLED_ID, "Tone work").unwrap().kit.id;
    publish::set_sharing(&d, &id, &SharingDto { license: "CC-BY-4.0".into(), source: "https://github.com/ana/tone".into(), authors: vec!["Ana".into()], summary: "For tone.".into() }).unwrap();
    let text = kits::code(&d, &id).unwrap() + "\n[examples]\nproject = \"sample/\"\n";
    kits::save_code(&d, &id, &text).unwrap_or_else(|e| panic!("{e}\n{text}"));
    let ex = kits::examples_dir(&d, &id).unwrap();
    fs::create_dir_all(ex.join("log")).unwrap();
    fs::write(ex.join("log/a.jsonl"), "one\n").unwrap();
    (d, id)
}

fn version(d: &std::path::Path, id: &str, v: &str) {
    let text = kits::code(d, id).unwrap();
    let old = wugs_kit::parse(&text).unwrap().version;
    kits::save_code(d, id, &text.replace(&format!("version = \"{old}\""), &format!("version = \"{v}\""))).unwrap();
}

#[test]
fn a_kit_is_found_installed_updated_and_keeps_the_persons_changes() {
    let (net, (ana, id)) = (Net::default(), author());
    version(&ana, &id, "1.9.0");
    net.publish(&ana, &id, 'a', &[]);
    let get = |u: &str, m: u64| net.get(u, m);
    let me = app_data();
    let v = packages::add_index(&me, "https://index.example.org", &get).unwrap();
    assert_eq!((v.indexes[0].url.as_str(), v.indexes[0].packages, v.packages[0].standing), (INDEX, 1, Standing::New));
    let done = packages::install(&me, INDEX, "kit", &id, "1.9.0", &get).unwrap();
    assert!(!done.updated && done.kept_as.is_empty());
    let example = kits::examples_dir(&me, &id).unwrap().join("log/a.jsonl");
    assert_eq!(fs::read_to_string(&example).unwrap(), "one\n");
    assert_eq!(packages::view(&me).unwrap().packages[0].standing, Standing::Installed);
    assert!(packages::install(&me, INDEX, "kit", &id, "1.9.0", &get).unwrap_err().contains("already"));

    // 1.10 comes after 1.9. Mine was renamed and its example changed since: both are kept.
    version(&ana, &id, "1.10.0");
    fs::write(kits::examples_dir(&ana, &id).unwrap().join("log/a.jsonl"), "two\n").unwrap();
    net.publish(&ana, &id, 'b', &[]);
    let row = packages::refresh(&me, &get).unwrap().packages.remove(0);
    assert_eq!((row.standing, row.installed_version.as_str(), row.version.as_str(), row.edited), (Standing::Update, "1.9.0", "1.10.0", false));
    let mine = kits::code(&me, &id).unwrap().replace("Tone work", "My tone");
    kits::save_code(&me, &id, &mine).unwrap();
    fs::write(&example, "mine\n").unwrap();
    assert!(packages::view(&me).unwrap().packages[0].edited);
    let done = packages::install(&me, INDEX, "kit", &id, "1.10.0", &get).unwrap();
    assert_eq!((done.updated, done.kept_as.as_str(), done.kit.name.as_str()), (true, "My tone (mine)", "Tone work"));
    assert_eq!(fs::read_to_string(&example).unwrap(), "two\n");
    let kept = fs::read_dir(me.join("kit-examples-kept")).unwrap().next().unwrap().unwrap().path();
    assert_eq!(fs::read_to_string(kept.join("log/a.jsonl")).unwrap(), "mine\n");
    assert_eq!(done.view.packages[0].standing, Standing::Installed);

    // Offline the list is still there; deleting the kit offers it again.
    let off = |_: &str, _: u64| Err("no network".to_string());
    let v = packages::refresh(&me, &off).unwrap();
    assert_eq!((v.packages.len(), v.indexes[0].problem.as_str()), (1, "no network"));
    kits::delete(&me, &id).unwrap();
    assert_eq!(packages::view(&me).unwrap().packages[0].standing, Standing::New);
    let v = packages::remove_index(&me, INDEX).unwrap();
    assert!(v.indexes.is_empty() && v.packages.is_empty());
}

#[test]
fn a_changed_file_installs_nothing_and_another_kit_is_never_replaced() {
    let (net, (ana, id)) = (Net::default(), author());
    let v = kits::list(&ana).unwrap().kits.iter().find(|k| k.kit.id == id).unwrap().kit.version.clone();
    // Same length, other bytes: only the hash can tell.
    net.publish(&ana, &id, 'a', &[("sample/log/a.jsonl", "0ne\n")]);
    let get = |u: &str, m: u64| net.get(u, m);
    let me = app_data();
    packages::add_index(&me, INDEX, &get).unwrap();
    let err = packages::install(&me, INDEX, "kit", &id, &v, &get).unwrap_err();
    assert!(err.contains("changed or damaged"), "{err}");
    assert_eq!(kits::list(&me).unwrap().kits.iter().filter(|k| !k.bundled).count(), 0);
    assert!(!kits::examples_dir(&me, &id).unwrap().exists());
    assert_eq!(fs::read_dir(me.join("staging")).unwrap().count(), 0);

    // A kit of my own under that id stays mine.
    kits::duplicate(&me, wugs_desktop::kits::BUNDLED_ID, "Tone work").unwrap();
    assert_eq!(packages::view(&me).unwrap().packages[0].standing, Standing::Taken);
    assert!(packages::install(&me, INDEX, "kit", &id, &v, &get).unwrap_err().contains("Another kit"));
    // An index that is not one is not added.
    net.at.borrow_mut().insert("https://x.org/catalogue.json".into(), b"<html>".to_vec());
    assert!(packages::add_index(&me, "https://x.org/", &get).unwrap_err().contains("not a package catalogue"));
    assert_eq!(packages::view(&me).unwrap().indexes.len(), 1);
}

#[test]
fn addresses_and_versions() {
    assert_eq!(index_url(" https://a.org/wugs/ ").unwrap(), "https://a.org/wugs/catalogue.json");
    assert_eq!(index_url("https://a.org/c.json").unwrap(), "https://a.org/c.json");
    for bad in ["http://a.org", "https://", "https://localhost/x", "https://me@a.org/", "https://a.org/?x", "a.org", "https://a.org/a b"] {
        assert!(index_url(bad).is_err(), "{bad}");
    }
    for (a, b) in [("1.9.0", "1.10.0"), ("1.0-beta", "1.0"), ("1.0-beta.2", "1.0-beta.10"), ("1.0-alpha", "1.0-beta"), ("1.0-rc", "1.0-rc.1"), ("0.9", "1")] {
        assert!(by_version(a, b).is_lt() && by_version(b, a).is_gt(), "{a} {b}");
    }
    assert!(by_version("1.0", "1.0.0").is_eq() && by_version("1.0+x", "1.0+y").is_eq());
}
