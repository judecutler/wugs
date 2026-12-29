//! `wugs-index build <index folder> <catalogue.json>`: check every entry
//! under `packages/` and write the one file wugs reads. Run by an index
//! repository's CI (`services/index`).

use std::path::Path;
use std::process::ExitCode;
use std::{env, fs};

use wugs_package::index::{build_catalogue, MAX_ENTRY_BYTES};

/// Every `.json` file under `dir`, named from the index's root.
fn entries(dir: &Path, name: &str, out: &mut Vec<(String, String)>) -> Result<(), String> {
    let mut items: Vec<_> = fs::read_dir(dir).map_err(|e| format!("{name}: {e}"))?.collect::<Result<_, _>>().map_err(|e| format!("{name}: {e}"))?;
    items.sort_by_key(fs::DirEntry::file_name);
    for item in items {
        let file = item.file_name().to_str().ok_or(format!("{name}: a file name is not UTF-8"))?.to_string();
        let at = format!("{name}/{file}");
        let kind = item.file_type().map_err(|e| format!("{at}: {e}"))?;
        if kind.is_dir() {
            entries(&item.path(), &at, out)?;
        } else if !kind.is_file() {
            return Err(format!("{at}: only files and folders belong here"));
        } else if file.ends_with(".json") {
            if item.metadata().map_err(|e| format!("{at}: {e}"))?.len() > MAX_ENTRY_BYTES as u64 {
                return Err(format!("{at}: an entry is at most 1 MB"));
            }
            out.push((at.clone(), fs::read_to_string(item.path()).map_err(|e| format!("{at}: {e}"))?));
        } else if file != ".gitkeep" {
            return Err(format!("{at}: only .json entries belong here"));
        }
    }
    Ok(())
}

fn run() -> Result<String, String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let [verb, root, out] = args.as_slice() else { return Err("usage: wugs-index build <index folder> <catalogue.json>".into()) };
    if verb != "build" {
        return Err(format!("no command {verb:?}; the one command is build"));
    }
    let mut files = Vec::new();
    entries(&Path::new(root).join("packages"), "packages", &mut files)?;
    let c = build_catalogue(&files).map_err(|p| p.join("\n"))?;
    fs::write(out, serde_json::to_string(&c).map_err(|e| e.to_string())? + "\n").map_err(|e| format!("{out}: {e}"))?;
    Ok(format!("{} entries, all good", c.packages.len()))
}

fn main() -> ExitCode {
    match run() {
        Ok(line) => {
            println!("{line}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
