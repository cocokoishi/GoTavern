"""Exercise the actual Windows publish-step comparator with disposable synthetic bytes only."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import textwrap
import unittest
import zipfile

WORKFLOW = Path(__file__).resolve().parents[1] / ".github/workflows/release.yml"
STEP = "Bind the native Windows result to the exact Beta 2 release bytes"
SHA = lambda data: hashlib.sha256(data).hexdigest()


def checker():
    # Deliberately fail if the named workflow step moves to a different implementation.
    source = WORKFLOW.read_text().split("      - name: " + STEP + "\n")
    assert len(source) == 2
    step = source[1].split("\n      - name:", 1)[0]
    start = "python3 - <<'PY'\n"
    assert step.count(start) == 1
    body, end, _ = step.split(start)[1].partition("\n          PY")
    assert end
    return textwrap.dedent(body)


class NativeArchiveEvidence(unittest.TestCase):
    def test_exact_distribution_binding(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # No repository credentials, remotes, identity overrides, or executable artifact.
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)
            tree = subprocess.check_output(["git", "mktree"], cwd=root, input=b"").decode().strip()
            # Synthetic commit object only: no branch writes outside this temporary repository.
            obj = f"tree {tree}\nauthor QA <qa@example.invalid> 1 +0000\ncommitter QA <qa@example.invalid> 1 +0000\n\nfixture\n"
            head = subprocess.check_output(["git", "hash-object", "-w", "-t", "commit", "--stdin"],
                                           cwd=root, input=obj.encode()).decode().strip()
            (root / ".git/HEAD").write_text(head + "\n")
            stock = {"baseline": {"commit": "a"*40}, "get": {"sha256": SHA(b"wire")}}
            oracle = root / "tests/oracle/1.19.1/version-wire.json"
            oracle.parent.mkdir(parents=True)
            oracle.write_text(json.dumps(stock))
            archive = root / "dist/gotavern-windows-arm64.zip"
            archive.parent.mkdir()
            with zipfile.ZipFile(archive, "w") as z:
                z.writestr("gotavern.exe", b"fixture, not a program")
            checks = dict(versionSha256=stock["get"]["sha256"], libGetAndHeadMatchStock=True,
                          unicodeSettingsServedAndOnDisk=True)
            base = dict(platform="native Windows ARM64", hostArchitecture="Arm64", processArchitecture="Arm64",
                        commit=head, upstreamCommit="a"*40, archiveSha256=SHA(archive.read_bytes()),
                        binarySha256=SHA(b"fixture, not a program"), checks=checks)
            report = root / "native-windows-arm64-evidence/native-windows-arm64.json"
            report.parent.mkdir()
            program = checker()
            cases = [{}, {"commit":"b"*40}, {"upstreamCommit":"c"*40}, {"archiveSha256":base["binarySha256"]},
                     {"binarySha256":base["archiveSha256"]}, {"hostArchitecture":"X64"}, {"processArchitecture":"X64"},
                     {"platform":"native Linux ARM64"}, {"checks":dict(checks, versionSha256=SHA(b"other"))},
                     {"checks":dict(checks, libGetAndHeadMatchStock=1)}, {"checks":dict(checks, unicodeSettingsServedAndOnDisk=False)}]
            for change in cases:
                with self.subTest(change=change):
                    report.write_text(json.dumps(base | change))
                    res = subprocess.run([sys.executable, "-c", program], cwd=root, capture_output=True,
                                         env=dict(os.environ, RUNNER_TEMP=tmp), text=True)
                    if change:
                        self.assertNotEqual(res.returncode, 0)
                        self.assertIn("does not qualify", res.stderr)
                    else:
                        self.assertEqual(res.returncode, 0, res.stderr)


if __name__ == "__main__":
    unittest.main()
