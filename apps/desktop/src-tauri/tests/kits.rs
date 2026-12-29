use std::fs;
use std::path::PathBuf;

use wugs_desktop::kits::{self, WugDto, BUNDLED_ID, GLYPHS_ID, SCROLLS_ID};
use wugs_desktop::layout;

fn app_data() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("wugs-kits-{}", wugs_model::ulid()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn a_fresh_install_has_tongues_active() {
    let dir = app_data();
    let view = kits::list(&dir).unwrap();
    assert_eq!(view.active, BUNDLED_ID);
    // Tongues, Scrolls and Glyphs are built in, Tongues first.
    assert_eq!(view.kits.len(), 3);
    assert!(view.kits.iter().all(|k| k.bundled));
    assert_eq!(view.kits[0].kit.name, "Tongues");
    assert_eq!(view.kits[1].kit.id, SCROLLS_ID);
    assert_eq!(view.kits[1].kit.name, "Scrolls");
    assert_eq!(view.kits[2].kit.id, GLYPHS_ID);
    assert_eq!(view.kits[2].kit.subtitle, "Historical");
    assert!(view.broken.is_empty());
}

#[test]
fn the_bundled_kit_is_read_only() {
    let dir = app_data();
    let tongues = kits::list(&dir).unwrap().kits[0].kit.clone();
    assert!(kits::save(&dir, BUNDLED_ID, &tongues)
        .unwrap_err()
        .contains("Duplicate it"));
    assert!(kits::save_code(&dir, BUNDLED_ID, kits::BUNDLED).is_err());
    assert!(kits::delete(&dir, BUNDLED_ID).is_err());
}

#[test]
fn duplicate_edit_and_activate() {
    let dir = app_data();
    let mine = kits::duplicate(&dir, BUNDLED_ID, "My Field Kit!").unwrap();
    assert_eq!(mine.kit.id, "my-field-kit");
    assert!(!mine.bundled);
    let code = kits::code(&dir, "my-field-kit").unwrap();
    assert!(
        code.contains("[templates.semantic-domains]") && code.contains("# A kit is a recipe"),
        "{code}"
    );
    // The built-in kit is a package; the copy keeps its licence but not its authors or address.
    let built_in = kits::list(&dir).unwrap().kits.into_iter().find(|k| k.kit.id == BUNDLED_ID).unwrap();
    let b = built_in.kit.bundle.as_ref().expect("the built-in kit carries [package] and [bundle]");
    assert!(b.source.starts_with("https://") && !b.authors.is_empty(), "{b:?}");
    let copied = mine.kit.bundle.as_ref().expect("the copy is still a package");
    assert!(copied.source.is_empty() && copied.authors.is_empty() && copied.license == b.license, "{copied:?}");

    let mut edited = mine.kit.clone();
    edited.subtitle = "Corpus-ish".into();
    edited.tools.retain(|t| t != "elicit");
    edited.layout.retain(|p| p.panel != "elicit");
    let saved = kits::save(&dir, "my-field-kit", &edited).unwrap();
    assert_eq!(saved.kit, edited);

    kits::set_active(&dir, "my-field-kit").unwrap();
    let view = kits::list(&dir).unwrap();
    assert_eq!(view.active, "my-field-kit");
    assert_eq!(
        view.kits
            .iter()
            .map(|k| k.kit.id.as_str())
            .collect::<Vec<_>>(),
        [BUNDLED_ID, SCROLLS_ID, GLYPHS_ID, "my-field-kit"]
    );

    // A second copy under the same name gets its own id.
    assert_eq!(
        kits::duplicate(&dir, "my-field-kit", "My field kit")
            .unwrap()
            .kit
            .id,
        "my-field-kit-2"
    );
}

#[test]
fn save_refuses_an_id_change() {
    let dir = app_data();
    let mine = kits::duplicate(&dir, BUNDLED_ID, "Mine").unwrap();
    let mut renamed = mine.kit.clone();
    renamed.id = "other".into();
    assert!(kits::save(&dir, "mine", &renamed).is_err());
    let code = kits::code(&dir, "mine")
        .unwrap()
        .replace("id = \"mine\"", "id = \"other\"");
    assert!(kits::save_code(&dir, "mine", &code)
        .unwrap_err()
        .contains("must stay"));
}

#[test]
fn code_saves_keep_the_text_as_typed_and_report_every_problem() {
    let dir = app_data();
    kits::duplicate(&dir, BUNDLED_ID, "Mine").unwrap();
    let typed = format!("{}\n# my own note\n", kits::code(&dir, "mine").unwrap());
    kits::save_code(&dir, "mine", &typed).unwrap();
    assert_eq!(kits::code(&dir, "mine").unwrap(), typed);

    let bad = "[kit]\nid = \"mine\"\n[layout]\nactive = [\"nowhere\"]\n";
    let err = kits::save_code(&dir, "mine", bad).unwrap_err();
    assert!(
        err.contains("kit.name is required") && err.contains("nowhere"),
        "{err}"
    );
    assert_eq!(
        kits::code(&dir, "mine").unwrap(),
        typed,
        "a refused save leaves the file alone"
    );
}

#[test]
fn install_checks_first_and_never_replaces() {
    let dir = app_data();
    let shared = dir.join("shared.toml");
    fs::write(
        &shared,
        "[kit]\nid = \"typology\"\nname = \"Typology\"\n[tools]\nenabled = [\"search\"]\n",
    )
    .unwrap();
    assert_eq!(kits::install(&dir, &shared).unwrap().kit.name, "Typology");
    assert!(kits::install(&dir, &shared)
        .unwrap_err()
        .contains("already installed"));

    fs::write(&shared, kits::BUNDLED).unwrap();
    assert!(kits::install(&dir, &shared)
        .unwrap_err()
        .contains("already installed"));

    fs::write(
        &shared,
        "[kit]\nid = \"s\"\nname = \"S\"\n[scripts]\nx = 1\n",
    )
    .unwrap();
    assert!(kits::install(&dir, &shared)
        .unwrap_err()
        .contains("[scripts]"));
    assert!(!dir.join("kits").join("s.toml").exists());
}

#[test]
fn unusable_files_are_listed_as_broken_not_dropped() {
    let dir = app_data();
    let kits_dir = dir.join("kits");
    fs::create_dir_all(&kits_dir).unwrap();
    fs::write(kits_dir.join("garbled.toml"), "[kit\n").unwrap();
    fs::write(
        kits_dir.join("misnamed.toml"),
        "[kit]\nid = \"other\"\nname = \"O\"\n",
    )
    .unwrap();
    fs::write(kits_dir.join(format!("{BUNDLED_ID}.toml")), kits::BUNDLED).unwrap();
    fs::write(kits_dir.join("notes.txt"), "not a kit").unwrap();
    let view = kits::list(&dir).unwrap();
    assert_eq!(view.kits.len(), 3);
    let files: Vec<_> = view.broken.iter().map(|b| b.file.as_str()).collect();
    assert_eq!(
        files,
        [
            "garbled.toml",
            "misnamed.toml",
            &format!("{BUNDLED_ID}.toml")
        ]
    );
    assert!(
        view.broken[0].problems[0].starts_with("line 1"),
        "{:?}",
        view.broken[0]
    );
}

#[test]
fn deleting_the_active_kit_falls_back_to_tongues_and_drops_its_arrangement() {
    let dir = app_data();
    kits::duplicate(&dir, BUNDLED_ID, "Mine").unwrap();
    kits::set_active(&dir, "mine").unwrap();
    layout::save_layout(&dir, "mine", "{}").unwrap();
    let view = kits::delete(&dir, "mine").unwrap();
    assert_eq!(view.active, BUNDLED_ID);
    assert_eq!(layout::load_layout(&dir, "mine").unwrap(), None);
    assert_eq!(
        fs::read_to_string(dir.join("kits").join("active")).unwrap(),
        BUNDLED_ID
    );
}

#[test]
fn a_missing_active_kit_falls_back_to_tongues() {
    let dir = app_data();
    fs::create_dir_all(dir.join("kits")).unwrap();
    fs::write(dir.join("kits").join("active"), "gone").unwrap();
    assert_eq!(kits::list(&dir).unwrap().active, BUNDLED_ID);
    assert!(kits::set_active(&dir, "gone").is_err());
}

#[test]
fn tongues_reopens_the_arrangement_saved_before_kit_ids() {
    let dir = app_data();
    layout::save_layout(&dir, "tongues", "{\"old\":true}").unwrap();
    assert_eq!(
        layout::load_layout(&dir, BUNDLED_ID).unwrap().as_deref(),
        Some("{\"old\":true}")
    );
    layout::save_layout(&dir, BUNDLED_ID, "{\"new\":true}").unwrap();
    assert_eq!(
        layout::load_layout(&dir, BUNDLED_ID).unwrap().as_deref(),
        Some("{\"new\":true}")
    );
}

#[test]
fn kit_ids_never_escape_the_kits_folder() {
    let dir = app_data();
    for bad in ["../x", "a/b", "..", ""] {
        assert!(kits::code(&dir, bad).is_err(), "{bad}");
        assert!(kits::set_active(&dir, bad).is_err(), "{bad}");
        assert!(layout::load_layout(&dir, bad).is_err(), "{bad}");
    }
}

#[test]
fn the_legacy_tongues_name_is_reserved() {
    let dir = app_data();
    assert_eq!(kits::duplicate(&dir, BUNDLED_ID, "Tongues").unwrap().kit.id, "tongues-2");
    let shared = dir.join("t.toml");
    fs::write(&shared, "[kit]\nid = \"tongues\"\nname = \"T\"\n").unwrap();
    assert!(kits::install(&dir, &shared).is_err());
}

#[test]
fn changing_how_a_kit_starts_drops_its_saved_arrangement() {
    let dir = app_data();
    let mine = kits::duplicate(&dir, BUNDLED_ID, "Mine").unwrap().kit;
    layout::save_layout(&dir, "mine", "{\"saved\":1}").unwrap();
    let mut renamed = mine.clone();
    renamed.name = "Mine, renamed".into();
    kits::save(&dir, "mine", &renamed).unwrap();
    assert!(layout::load_layout(&dir, "mine").unwrap().is_some(), "a rename keeps the arrangement");
    let mut fewer = renamed.clone();
    fewer.layout.truncate(3);
    fewer.active.clear();
    kits::save(&dir, "mine", &fewer).unwrap();
    assert_eq!(layout::load_layout(&dir, "mine").unwrap(), None, "a new start drops it");

    layout::save_layout(&dir, "mine", "{\"saved\":2}").unwrap();
    let code = kits::code(&dir, "mine").unwrap();
    kits::save_code(&dir, "mine", &format!("{code}\n# only a comment\n")).unwrap();
    assert!(layout::load_layout(&dir, "mine").unwrap().is_some(), "a comment keeps it");
}

#[test]
fn a_kits_wug_is_carried_saved_and_checked() {
    let dir = app_data();
    let tongues = &kits::list(&dir).unwrap().kits[0].kit;
    assert_eq!(tongues.wug.as_ref().unwrap().body, "#f08060");
    let json = serde_json::to_value(tongues).unwrap();
    assert_eq!(
        json["wug"]["accessories"],
        serde_json::json!(["hat", "recorder"])
    );
    assert!(json["wug"].get("colours").is_none(), "{json}");

    let mut mine = kits::duplicate(&dir, BUNDLED_ID, "Mine").unwrap().kit;
    assert_eq!(mine.wug, tongues.wug, "a copy keeps the wug");
    mine.wug = Some(WugDto {
        body: "#336699".into(),
        accessories: vec!["crown".into()],
        colours: [("crown-shape".to_string(), "#aa00aa".to_string())].into(),
    });
    assert_eq!(kits::save(&dir, "mine", &mine).unwrap().kit, mine);
    assert!(kits::code(&dir, "mine")
        .unwrap()
        .contains("crown-shape = \"#aa00aa\""));

    let mut bad = mine.clone();
    bad.wug.as_mut().unwrap().body = "red".into();
    assert!(kits::save(&dir, "mine", &bad)
        .unwrap_err()
        .contains("six hex digits"));
    assert_eq!(
        kits::list(&dir).unwrap().kits[3].kit,
        mine,
        "a refused save writes nothing"
    );
}

#[test]
fn scrolls_is_built_in_switchable_and_read_only() {
    let dir = app_data();
    kits::set_active(&dir, SCROLLS_ID).unwrap();
    assert_eq!(kits::list(&dir).unwrap().active, SCROLLS_ID);
    assert!(kits::code(&dir, SCROLLS_ID).unwrap().contains("Corpus"));
    assert!(kits::save_code(&dir, SCROLLS_ID, kits::SCROLLS).is_err());
    assert!(kits::delete(&dir, SCROLLS_ID).is_err());
    // A copy of Scrolls is the user's to change.
    let mine = kits::duplicate(&dir, SCROLLS_ID, "My corpus kit").unwrap();
    assert!(!mine.bundled);
    assert!(mine.kit.tools.iter().any(|t| t == "concordance"));
}

#[test]
fn glyphs_is_built_in_with_the_historical_tools() {
    let dir = app_data();
    kits::set_active(&dir, GLYPHS_ID).unwrap();
    let view = kits::list(&dir).unwrap();
    assert_eq!(view.active, GLYPHS_ID);
    let glyphs = view.kits.iter().find(|k| k.kit.id == GLYPHS_ID).unwrap();
    assert!(glyphs.bundled);
    for tool in ["soundchanges", "compare", "signs", "lexicon"] {
        assert!(glyphs.kit.tools.iter().any(|t| t == tool), "{tool}");
    }
    assert!(kits::save_code(&dir, GLYPHS_ID, kits::GLYPHS).is_err());
    assert!(kits::delete(&dir, GLYPHS_ID).is_err());
}

#[test]
fn a_kit_travels_as_a_wugskit_with_its_example_project() {
    let dir = app_data();
    let kit = "[package]\ntype = \"kit\"\nlicense = \"MPL-2.0\"\n\n[bundle]\nauthors = [\"A. Tester\"]\nsummary = \"Shared with a classmate.\"\n\n[examples]\nproject = \"examples/sample/\"\n\n\
               [kit]\nid = \"org.test.field\"\nname = \"Field\"\nversion = \"0.2.0\"\n\n[tools]\nenabled = [\"texts\", \"gloss\"]\n\n[layout]\npanels = [{ panel = \"texts\" }]\n";
    let src = dir.join("field.toml");
    fs::write(&src, kit).unwrap();
    kits::install_file(&dir, &src).unwrap();
    let ex = kits::examples_dir(&dir, "org.test.field").unwrap();
    fs::create_dir_all(ex.join("texts")).unwrap();
    fs::write(ex.join("texts/story.txt"), "A synthetic story.\n").unwrap();
    let out = dir.join("out");
    fs::create_dir_all(&out).unwrap();
    let file = kits::share_file(&dir, "org.test.field", &out).unwrap();
    assert!(file.ends_with("org.test.field-0.2.0.wugskit"), "{file}");
    assert!(kits::share_file(&dir, "org.test.field", &out).unwrap().ends_with("org.test.field-0.2.0 (2).wugskit"), "never replaces a file");
    // Inspecting says what it holds and that the kit is here already.
    let seen = kits::inspect_file(&dir, std::path::Path::new(&file)).unwrap();
    assert!(seen.examples && seen.listed && seen.already_installed);
    assert_eq!((seen.kit.name.as_str(), seen.summary.as_str()), ("Field", "Shared with a classmate."));
    assert!(kits::install_file(&dir, std::path::Path::new(&file)).unwrap_err().contains("already installed"));
    // On another computer (here: after a delete), it installs with its example.
    kits::delete(&dir, "org.test.field").unwrap();
    assert!(!ex.exists(), "a deleted kit's example goes with it");
    let made = kits::install_file(&dir, std::path::Path::new(&file)).unwrap();
    assert_eq!(made.kit.id, "org.test.field");
    assert_eq!(fs::read_to_string(ex.join("texts/story.txt")).unwrap(), "A synthetic story.\n");
    assert!(fs::read_dir(dir.join("staging")).unwrap().next().is_none(), "staging is left empty");
    // Built-in kits can be shared too.
    assert!(kits::share_file(&dir, SCROLLS_ID, &out).unwrap().ends_with(".wugskit"));
}

#[test]
fn a_starter_kit_is_added_as_the_persons_own_and_offered_until_then() {
    let d = app_data();
    let before = kits::list(&d).unwrap();
    assert_eq!(before.starters.len(), kits::STARTERS.len());
    for (id, text) in kits::STARTERS {
        // Every starter parses, is what its id says and is no built-in kit.
        assert_eq!(wugs_kit::parse(text).unwrap().id, id);
        assert!(kits::built_in(id).is_none());
    }
    let id = kits::STARTERS[0].0;
    let made = kits::add_starter(&d, id).unwrap();
    assert!(!made.bundled);
    assert_eq!(kits::code(&d, id).unwrap(), kits::STARTERS[0].1, "the file as written, comments and all");
    let after = kits::list(&d).unwrap();
    assert!(after.starters.iter().all(|s| s.id != id));
    assert!(after.broken.is_empty());

    // It is theirs: used, edited, never written over by a second Add, shared, deleted, offered again.
    kits::set_active(&d, id).unwrap();
    let mut kit = made.kit.clone();
    kit.name = "Our typology".into();
    kits::save(&d, id, &kit).unwrap();
    assert!(kits::add_starter(&d, id).unwrap_err().contains("already installed"));
    assert_eq!(kits::list(&d).unwrap().kits.last().unwrap().kit.name, "Our typology");
    let out = app_data();
    let file = kits::share_file(&d, id, &out).unwrap();
    let friend = app_data();
    assert_eq!(kits::install_file(&friend, std::path::Path::new(&file)).unwrap().kit.name, "Our typology");
    let gone = kits::delete(&d, id).unwrap();
    assert_eq!(gone.starters.len(), kits::STARTERS.len());
    assert!(kits::add_starter(&d, "nobody.knows").is_err());
}

#[test]
fn a_kit_is_prepared_to_publish_with_an_entry_that_matches_its_files() {
    use wugs_desktop::publish::{self, SharingDto};
    let d = app_data();
    let made = kits::duplicate(&d, BUNDLED_ID, "Tone work").unwrap();
    let id = made.kit.id.as_str();
    let out = app_data();
    let err = publish::prepare(&d, id, &out).unwrap_err();
    assert!(err.contains("who made it") && err.contains("the address"), "{err}");
    let mut s = SharingDto { license: "CC-BY-4.0".into(), source: "https://example.com/ana/tone".into(), authors: vec![" Ana  Ruiz ".into(), " ".into()], summary: "For tone\nlanguages.".into() };
    publish::set_sharing(&d, id, &s).unwrap();
    assert!(publish::prepare(&d, id, &out).unwrap_err().contains("source is a repository"));
    s.source = "https://github.com/ana/tone-kit".into();
    let entry = publish::set_sharing(&d, id, &s).unwrap();
    let b = entry.kit.bundle.unwrap();
    assert_eq!((b.authors, b.summary.as_str()), (vec!["Ana Ruiz".to_string()], "For tone languages."));

    let p = publish::prepare(&d, id, &out).unwrap();
    let folder = PathBuf::from(&p.folder);
    let version = &made.kit.version;
    assert!(p.folder.ends_with(&format!("{id}-{version}-publish")));
    let text = fs::read_to_string(folder.join(format!("index/packages/kit/{id}/{version}.json"))).unwrap();
    let e = wugs_package::index::read_entry(&text, false).unwrap();
    assert_eq!((e.tag.as_str(), e.commit.as_str(), e.files.len()), (format!("v{version}").as_str(), "", 1));
    for f in &e.files {
        let bytes = fs::read(folder.join("repository").join(&f.path)).unwrap();
        assert_eq!((bytes.len() as u64, wugs_bundle::sha256_hex(&bytes)), (f.size, f.sha256.clone()));
    }
    // What is in the repository installs as it is, and Git may not touch its bytes.
    let friend = app_data();
    kits::install_file(&friend, &folder.join("repository/kit.toml")).unwrap();
    assert!(fs::read_to_string(folder.join("repository/.gitattributes")).unwrap().contains("* -text"));
    let steps = fs::read_to_string(folder.join("STEPS.md")).unwrap();
    assert!(steps.contains(&format!("tag `v{version}`")) && steps.contains("named `tone-kit` under `ana`"), "{steps}");
    // Again beside the first; no scratch folder is left; wugs's own kits are not republished.
    assert!(publish::prepare(&d, id, &out).unwrap().folder.ends_with("publish (2)"));
    assert_eq!(fs::read_dir(&out).unwrap().count(), 2);
    assert!(publish::prepare(&d, BUNDLED_ID, &out).unwrap_err().contains("Duplicate it"));
    kits::add_starter(&d, kits::STARTERS[0].0).unwrap();
    assert!(publish::prepare(&d, kits::STARTERS[0].0, &out).unwrap_err().contains("Duplicate it"));
}
