#!/usr/bin/env python3
"""Offline source-only comparison for the original world-info slot kit's F1–F5 and role enum.
Usage: python3 tools/scoped/check-worldinfo-slot-source.py STOCK_REPOSITORY
No checkout or network. Identical cited files establish neither the factual interpretation
of their contents nor the measured depth offset, final request, or any browser behavior.
"""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

COMMITS = ("06bde939fb1e9c4c8d8641d810f0a916b5bce127", "82b64a45c34facbc98ff4b9f33c067d3ccab6a17")
FILES = {
    "public/scripts/world-info.js": ("1941041a7d3d520bc2239117e3853cd0058feac8", "F1,F2"),
    "public/scripts/openai.js": ("bab82eec57e0927b809b0571534e96f1b13360e1", "F3,F4,F5"),
    "public/script.js": ("777a2d5983a6283ef9b26726e75192da1e3f3cea", "F4"),
    "public/scripts/extensions.js": ("3c1cd876e603a64af9bc74c6e63e93470d46c2a2", "depth-role enum"),
}


def verify(git):
    result = {}
    for commit in COMMITS:
        if git("cat-file", "-t", commit) != b"commit\n":
            raise ValueError("not an exact stock commit: " + commit)
        for file, (expected, citation) in FILES.items():
            ref = commit + ":" + file
            oid = git("rev-parse", "--verify", ref).decode("ascii").strip()
            if oid != expected or git("cat-file", "-t", ref) != b"blob\n":
                raise ValueError("unexpected source object: " + ref)
            data = git("cat-file", "blob", ref)
            if hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest() != oid:
                raise ValueError("raw bytes disagree with the recorded Git object: " + ref)
            row = {"blob": oid, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "citation": citation}
            if result.setdefault(file, row) != row:
                raise ValueError("source bytes differ: " + file)
    return {"scope": "cited source files only; no runtime or release qualification", "commits": COMMITS, "files": result}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    repo = Path(sys.argv[1]).resolve(strict=True)
    def git(*args):
        return subprocess.check_output(["git", "--no-replace-objects", "--no-lazy-fetch", "-C", str(repo), *args])
    print(json.dumps(verify(git), sort_keys=True))
