#!/usr/bin/env python3
"""Check index entries against their authors' repositories.

For each entry named on the command line: the release tag must point at the
commit the entry lists, and every file at that commit must have the size and
SHA-256 the entry lists. Run `wugs-index build` first: it checks the entries
themselves (safe paths, a GitHub address, hash format).
"""

import hashlib
import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request

GITHUB = re.compile(r"https://github\.com/([A-Za-z0-9-]{1,39})/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?/?")


def tag_commit(source, tag):
    """The commit a tag names; an annotated tag is followed to its commit."""
    ref = f"refs/tags/{tag}"
    out = subprocess.run(["git", "ls-remote", "--", source, ref, ref + "^{}"], capture_output=True, text=True, timeout=60, check=True).stdout
    found = dict(reversed(line.split("\t")) for line in out.splitlines())
    return found.get(ref + "^{}") or found.get(ref)


def download(url, size):
    with urllib.request.urlopen(url, timeout=60) as r:
        return r.read(size + 1)


def check(entry, tag_commit=tag_commit, download=download):
    """What is wrong with one entry, in words."""
    m = GITHUB.fullmatch(entry["source"])
    if m is None:
        return [f"{entry['source']} is not a GitHub repository"]
    commit = tag_commit(f"https://github.com/{m[1]}/{m[2]}", entry["tag"])
    if commit is None:
        return [f"{entry['source']} has no tag {entry['tag']}"]
    if entry["commit"] != commit:
        return [f"the tag {entry['tag']} is commit {commit}: put that in \"commit\""]
    problems = []
    for f in entry["files"]:
        url = f"https://raw.githubusercontent.com/{m[1]}/{m[2]}/{commit}/{urllib.parse.quote(f['path'])}"
        try:
            data = download(url, f["size"])
        except OSError as e:
            problems.append(f"{f['path']}: could not be downloaded ({e})")
            continue
        if len(data) != f["size"] or hashlib.sha256(data).hexdigest() != f["sha256"]:
            problems.append(f"{f['path']}: not the file the entry lists")
    return problems


def main(paths):
    bad = 0
    for path in paths:
        with open(path, encoding="utf-8") as fh:
            problems = check(json.load(fh))
        print(f"{path}: {'good' if not problems else ''}")
        for p in problems:
            print(f"  {p}")
        bad += bool(problems)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
