import hashlib
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "template"))
from check_entries import check  # noqa: E402

C = "a" * 40


def entry(**over):
    f = {"path": "kit.toml", "size": 3, "sha256": hashlib.sha256(b"abc").hexdigest()}
    return {"source": "https://github.com/ana/tone.git", "tag": "v1.0", "commit": C, "files": [f], **over}


class Check(unittest.TestCase):
    def test_a_good_entry(self):
        seen = []
        self.assertEqual(check(entry(), lambda s, t: seen.append((s, t)) or C, lambda u, n: seen.append(u) or b"abc"), [])
        self.assertEqual(seen, [("https://github.com/ana/tone", "v1.0"), f"https://raw.githubusercontent.com/ana/tone/{C}/kit.toml"])

    def test_what_is_wrong_is_said(self):
        self.assertIn("no tag", check(entry(), lambda s, t: None)[0])
        self.assertIn(C, check(entry(commit=""), lambda s, t: C)[0])
        self.assertIn("not the file", check(entry(), lambda s, t: C, lambda u, n: b"abd")[0])
        self.assertIn("not a GitHub", check(entry(source="https://github.com/ana/tone/../x"))[0])

        def gone(u, n):
            raise OSError("404")

        self.assertIn("could not be downloaded", check(entry(), lambda s, t: C, gone)[0])


if __name__ == "__main__":
    unittest.main()
