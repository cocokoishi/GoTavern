"""Synthetic normal packaging cases for check-windows-preview-layout.py."""
import hashlib
import runpy
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

verify = runpy.run_path(str(Path(__file__).with_name("check-windows-preview-layout.py")))["verify"]


class LayoutTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.archive = self.repo / "preview.zip"
        self.files = {
            "Start.cmd": b"@echo off\r\n",
            "LICENSE": b"license",
            "THIRD_PARTY_NOTICES.txt": b"notices",
        }
        for name, data in self.files.items():
            (self.repo / name).write_bytes(data)
        tokenizer = b"ordinary synthetic tokenizer"
        manifest = self.repo / "upstream/manifests/tokenizers.sha256"
        manifest.parent.mkdir(parents=True)
        manifest.write_text(hashlib.sha256(tokenizer).hexdigest() + "  nested/example.model\n")
        self.files.update({
            "src/tokenizers/nested/example.model": tokenizer,
            "gotavern.exe": b"synthetic ordinary exe placeholder",
            "BUILD-INFO.txt": b"GoTavern 1.19.1 runtime preview\n",
        })

    def check(self, files):
        with ZipFile(self.archive, "w") as z:
            z.writestr("src/", b"")
            for name, data in files.items():
                z.writestr(name, data)
        return verify(self.archive, self.repo)

    def test_complete(self):
        for newline in (b"\n", b"\r\n"):
            self.files["BUILD-INFO.txt"] = b"GoTavern 1.19.1 runtime preview" + newline
            self.assertEqual(self.check(self.files), 6)

    def test_missing_file(self):
        for name in self.files:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "missing="):
                self.check({k: v for k, v in self.files.items() if k != name})

    def test_modified_static_files(self):
        for name in ("Start.cmd", "LICENSE", "THIRD_PARTY_NOTICES.txt", "src/tokenizers/nested/example.model"):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "content mismatch"):
                self.check({**self.files, name: b"modified"})

    def test_extra(self):
        with self.assertRaisesRegex(ValueError, "extra="):
            self.check({**self.files, "start.sh": b"extra launcher"})

    def test_metadata(self):
        with self.assertRaisesRegex(ValueError, "BUILD-INFO"):
            self.check({**self.files, "BUILD-INFO.txt": b"GoTavern release candidate\n"})

    def test_empty_executable(self):
        with self.assertRaisesRegex(ValueError, "empty gotavern.exe"):
            self.check({**self.files, "gotavern.exe": b""})


if __name__ == "__main__":
    unittest.main()
