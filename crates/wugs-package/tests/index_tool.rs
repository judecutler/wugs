//! `wugs-index build`, run as an index repository's CI runs it.

use std::fs;
use std::process::Command;

#[test]
fn build_writes_a_catalogue_or_names_the_file_that_is_wrong() {
    let dir = std::env::temp_dir().join(format!("wugs-index-tool-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("packages/kit/a")).unwrap();
    fs::write(dir.join("packages/.gitkeep"), "").unwrap();
    let run = || Command::new(env!("CARGO_BIN_EXE_wugs-index")).arg("build").arg(&dir).arg(dir.join("c.json")).output().unwrap();
    assert!(run().status.success());
    let text = fs::read_to_string(dir.join("c.json")).unwrap();
    assert_eq!(wugs_package::index::read_catalogue(&text).unwrap().0.packages.len(), 0);
    fs::write(dir.join("packages/kit/a/1.0.json"), "{}").unwrap();
    let out = run();
    assert!(!out.status.success() && String::from_utf8_lossy(&out.stderr).contains("packages/kit/a/1.0.json: "));
    fs::remove_dir_all(&dir).unwrap();
}
