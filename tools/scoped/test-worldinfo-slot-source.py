"""Synthetic negative controls for the source checker; no subjects or browser runs."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location("source", Path(__file__).with_name("check-worldinfo-slot-source.py"))
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)


class SourceIdentity(unittest.TestCase):
    def test_missing_commit(self):
        with self.assertRaisesRegex(ValueError, "not an exact stock commit"):
            source.verify(lambda *args: b"tree\n")

    def test_matching_each_other_is_insufficient_without_expected_oid(self):
        def fake(*args):
            return b"commit\n" if args[:2] == ("cat-file", "-t") else b"f" * 40 + b"\n"
        with self.assertRaisesRegex(ValueError, "unexpected source object"):
            source.verify(fake)

    def test_expected_name_with_wrong_bytes(self):
        def fake(*args):
            if args[:2] == ("cat-file", "-t"):
                return b"blob\n" if ":" in args[-1] else b"commit\n"
            if args[0] == "rev-parse":
                return source.FILES[args[-1].split(":")[1]][0].encode() + b"\n"
            return b"substituted bytes"
        with self.assertRaisesRegex(ValueError, "raw bytes disagree"):
            source.verify(fake)


if __name__ == "__main__":
    unittest.main()
