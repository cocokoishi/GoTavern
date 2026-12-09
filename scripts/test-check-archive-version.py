#!/usr/bin/env python3
"""Exercise the packaging gate as a separate process, without building or tagging."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
VERSION = (ROOT / "upstream/SILLYTAVERN_VERSION").read_text().strip()
RECORD = Path("tests/oracle") / VERSION / "version-wire.json"


class ArchiveVersionGate(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="gotavern-archive-version-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        for relative in ("scripts/check-archive-version.py", "upstream/SILLYTAVERN_VERSION",
                         "upstream/SILLYTAVERN_COMMIT", RECORD):
            dest = self.root / relative
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / relative, dest)
        self.record_file = self.root / RECORD
        self.record = json.loads(self.record_file.read_bytes())
        self.valid = self.record["get"]["body"].encode()

    def check(self, response, *flags):
        path = self.root / "response.bin"
        path.write_bytes(response)
        return subprocess.run(
            [sys.executable, self.root / "scripts/check-archive-version.py", *flags, path],
            cwd=self.root, capture_output=True, text=True, timeout=10,
        )

    def refuse(self, result, message):
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(message, result.stderr)
        self.assertEqual(result.stdout, "")

    def test_exact_body_succeeds(self):
        result = self.check(self.valid)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("matches stock", result.stdout)

    def test_raw_http_workflow_shape_succeeds(self):
        for version in (b"1.0", b"1.1"):
            with self.subTest(version=version):
                raw = b"HTTP/" + version + b" 200 OK\r\nContent-Type: application/json\r\n\r\n"
                result = self.check(raw + self.valid, "--http-response")
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_non_200_rejected_even_with_exact_body(self):
        raw = b"HTTP/1.0 503 Unavailable\r\nContent-Type: application/json\r\n\r\n"
        self.refuse(self.check(raw + self.valid, "--http-response"), "successful raw HTTP")

    def test_truncated_headers_rejected(self):
        raw = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n"
        self.refuse(self.check(raw + self.valid, "--http-response"), "successful raw HTTP")

    def test_reencoding_same_json_rejected(self):
        changed = self.valid + b"\n"
        self.assertEqual(json.loads(changed), json.loads(self.valid))
        self.refuse(self.check(changed), "does not match")

    def test_wrong_full_commit_in_record_rejected(self):
        commit = self.record["baseline"]["commit"]
        self.record["baseline"]["commit"] = commit[:-1] + ("0" if commit[-1] != "0" else "1")
        self.record_file.write_text(json.dumps(self.record))
        self.refuse(self.check(self.valid), "does not belong to the pinned stock release")

    def test_rehashed_body_with_mixed_pin_rejected(self):
        original = self.record["get"].copy()
        version = self.record["baseline"]["version"]
        for key, changed in (("pkgVersion", "0.0.0" if version != "0.0.0" else "9.9.9"),
                             ("gitRevision", "0" * 9), ("gitBranch", "staging")):
            with self.subTest(field=key):
                body = json.loads(self.valid)
                body[key] = changed
                altered = json.dumps(body, separators=(",", ":"))
                self.record["get"] = {**original, "body": altered,
                                      "sha256": hashlib.sha256(altered.encode()).hexdigest()}
                self.record_file.write_text(json.dumps(self.record))
                self.refuse(self.check(altered.encode()), "body does not describe the pinned stock release")

    def test_bad_body_checksum_in_record_rejected(self):
        self.record["get"]["sha256"] = "0" * 64
        self.record_file.write_text(json.dumps(self.record))
        self.refuse(self.check(self.valid), "body is missing or damaged")


if __name__ == "__main__":
    unittest.main(verbosity=2)
