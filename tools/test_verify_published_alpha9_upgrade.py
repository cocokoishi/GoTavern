import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import verify_published_alpha9_upgrade as gate


class UpgradeReceiptTest(unittest.TestCase):
    sha = "a" * 40
    binary = "b" * 64

    def receipt(self):
        return {
            "schema": "gotavern-published-upgrade-verdict", "schemaVersion": 1, "ok": True,
            "baseline": {"publishedTag": "v0.1.0-alpha.9", "source": "github-release",
                         "assetSha256": gate.ALPHA9, "checksumVerified": True},
            "candidate": {"tag": "qualification-" + self.sha, "binarySha256": self.binary},
            "corpus": {"character": "Synthetic", "treeSha256": "1" * 64, "plantedMessages": 118,
                       "servedMessages": 119, "worldEntries": 80},
            "journey": dict.fromkeys(("resumedExistingChat", "savedContinuation", "restartReadBack",
                "assets", "settingsUnknownKeysPreserved", "worldBookServed"), True),
            "backup": {"preUpdateBackupExercised": True, "restoredPrefixBooted": True},
            "arrivalPaths": {"publishedUpgrade": True, "freshInstallOverCorpus": True,
                             "sillytavernDataCopyDropin": True},
            "migration": {"manualStepsRequired": 0, "writesClassified": True},
        }

    def test_mutations(self):
        original = self.receipt()
        gate.verify(original, self.sha, self.binary)
        for section, fields in original.items():
            for field, value in (fields.items() if isinstance(fields, dict) else [(section, fields)]):
                alternatives = [None]
                if type(value) is bool:
                    alternatives += [False, 1, "true"]
                elif type(value) is int:
                    alternatives += [float(value), True, value + 1]
                else:
                    alternatives += ["", " "]
                for wrong in alternatives:
                    with self.subTest(section=section, field=field, wrong=wrong):
                        changed = copy.deepcopy(original)
                        obj = changed[section] if isinstance(fields, dict) else changed
                        if wrong is None:
                            del obj[field]
                        else:
                            obj[field] = wrong
                        with self.assertRaises((KeyError, ValueError)):
                            gate.verify(changed, self.sha, self.binary)
        for commit, binary in [(self.sha.upper(),self.binary),("a"*39,self.binary),
                               ("0"*40,self.binary),(self.sha,"0"*64),(self.sha,self.binary.upper())]:
            with self.assertRaises(ValueError):
                gate.verify(original, commit, binary)
        for key in ("assetSha256", "publishedTag"):
            changed = copy.deepcopy(original)
            changed["baseline"][key] = "c"*64 if key == "assetSha256" else "v0.1.0-alpha.8"
            with self.assertRaises(ValueError):
                gate.verify(changed, self.sha, self.binary)

    def test_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            receipt = Path(tmp) / "report.json"
            cmd = [sys.executable,gate.__file__,str(receipt),self.sha,self.binary]
            for text, expected in [(json.dumps(self.receipt()),0),
                                   (json.dumps(self.receipt()).replace('"ok": true','"ok": false, "ok": true'),1),
                                   ('{"ok":"false"}',1),('{"ok":true}',1),('[]',1)]:
                receipt.write_text(text,encoding="utf-8")
                result=subprocess.run(cmd,capture_output=True)
                self.assertEqual(result.returncode,expected,result.stderr)
                if expected:
                    self.assertFalse(result.stdout)


if __name__ == "__main__":
    unittest.main()
