# Run a package index

An index lists kits for the **Packages** panel. Anyone can run one: a university, an archive, or a project whose kits must not be public. It is a Git repository and a static page, so it costs nothing to host on GitHub.

1. Make a new repository from what is inside `template/`.
2. In its settings, under **Pages**, choose **GitHub Actions** as the source.
3. In `.github/workflows/index.yml`, pin the `cargo install` line to a commit of wugs with `--rev`.
4. Protect `main` so entries arrive by pull request and a person approves each one.
5. Give people the Pages address, such as `https://your-name.github.io/wugs-index/`.

Any web server works too: run `wugs-index build <folder> catalogue.json` and serve the file over HTTPS. A private index can sit behind your own network. wugs does not sign in to an index, so an index that asks for a password cannot be read yet.

`wugs-index build` checks the entries themselves. `check_entries.py` checks a changed entry against its author's repository: the tag, the commit and every file. Its tests are here: `python3 services/index/test_check_entries.py`.
