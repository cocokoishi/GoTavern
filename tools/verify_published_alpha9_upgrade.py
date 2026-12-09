"""Validate a published alpha.9 upgrade receipt; never execute either binary."""
import argparse
import json
from pathlib import Path
import re
import sys

ALPHA9 = "3ba419435c70df79f30f2a63c6858983a8892b5cb10adcf577a1588408594574"
FLAGS = {
    "journey": ("resumedExistingChat", "savedContinuation", "restartReadBack", "assets",
                "settingsUnknownKeysPreserved", "worldBookServed"),
    "arrivalPaths": ("publishedUpgrade", "freshInstallOverCorpus", "sillytavernDataCopyDropin"),
    "backup": ("preUpdateBackupExercised", "restoredPrefixBooted"),
    "migration": ("writesClassified",),
}


def exact(value, expected, field):
    if type(value) is not type(expected) or value != expected:
        raise ValueError(f"invalid {field}")


def hex_string(value, length, field):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{%d}" % length, value):
        raise ValueError(f"invalid {field}")


def verify(r, commit, binary):
    hex_string(commit, 40, "expected commit")
    hex_string(binary, 64, "expected binary SHA-256")
    exact(r["schema"], "gotavern-published-upgrade-verdict", "schema")
    exact(r["schemaVersion"], 1, "schemaVersion")
    exact(r["ok"], True, "ok")
    if "failure" in r:
        raise ValueError("failure field in passing verdict")
    for section, fields in FLAGS.items():
        for field in fields:
            exact(r[section][field], True, f"{section}.{field}")
    for field, expected in {"publishedTag": "v0.1.0-alpha.9", "source": "github-release",
                            "assetSha256": ALPHA9, "checksumVerified": True}.items():
        exact(r["baseline"][field], expected, "baseline." + field)
    exact(r["candidate"]["tag"], "qualification-" + commit, "candidate.tag")
    exact(r["candidate"]["binarySha256"], binary, "candidate.binarySha256")
    exact(r["migration"]["manualStepsRequired"], 0, "migration.manualStepsRequired")
    corpus = r["corpus"]
    hex_string(corpus["treeSha256"], 64, "corpus.treeSha256")
    if not isinstance(corpus["character"], str) or not corpus["character"].strip():
        raise ValueError("invalid corpus.character")
    # build-longlived-corpus small profile: 120 turns minus deleted turns 9 and
    # 10. /api/chats/get returns all 118 messages PLUS the JSONL header row.
    for field, expected in {"plantedMessages": 118, "servedMessages": 119, "worldEntries": 80}.items():
        exact(corpus[field], expected, "corpus." + field)


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("receipt", type=Path)
    parser.add_argument("expected_commit")
    parser.add_argument("expected_binary_sha256")
    args = parser.parse_args()
    try:
        report = json.loads(args.receipt.read_text(encoding="utf-8"), object_pairs_hook=unique_pairs)
        verify(report, args.expected_commit, args.expected_binary_sha256)
    except (OSError, ValueError, TypeError, KeyError) as exc:
        print(f"Invalid alpha.9 upgrade receipt: {exc}", file=sys.stderr)
        return 1
    print("Published alpha.9 upgrade receipt matches the supplied candidate identity.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
