#!/usr/bin/env python3
"""Compare the served release identity to the exact body captured from stock Node."""
import argparse
import hashlib
import json
from pathlib import Path
import re

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("response", type=Path)
parser.add_argument("--http-response", action="store_true", help="input includes an HTTP/1.x status line and headers")
args = parser.parse_args()

root = Path(__file__).resolve().parents[1]
version = (root / "upstream/SILLYTAVERN_VERSION").read_text().strip()
commit = (root / "upstream/SILLYTAVERN_COMMIT").read_text().strip()
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version) or not re.fullmatch(r"[0-9a-f]{40}", commit):
    raise SystemExit("invalid canonical upstream pin")
recording = json.loads((root / f"tests/oracle/{version}/version-wire.json").read_bytes())
if recording["baseline"] != {"version": version, "commit": commit} or recording["get"]["status"] != 200:
    raise SystemExit("version recording does not belong to the pinned stock release")
want = recording["get"]["body"].encode()
if hashlib.sha256(want).hexdigest() != recording["get"]["sha256"] or not want:
    raise SystemExit("version recording body is missing or damaged")
try:
    stock_identity = json.loads(want)
except json.JSONDecodeError:
    raise SystemExit("version recording body is not JSON") from None
revision = stock_identity.get("gitRevision") if isinstance(stock_identity, dict) else None
if (not isinstance(stock_identity, dict) or stock_identity.get("pkgVersion") != version
        or stock_identity.get("gitBranch") != "release" or not isinstance(revision, str)
        or not re.fullmatch(r"[0-9a-f]{7,40}", revision) or not commit.startswith(revision)):
    raise SystemExit("version recording body does not describe the pinned stock release")

got = args.response.read_bytes()
if args.http_response:
    headers, boundary, got = got.partition(b"\r\n\r\n")
    if not boundary or not re.match(rb"HTTP/1\.[01] 200(?: |\r\n)", headers):
        raise SystemExit("expected a successful raw HTTP/1.x version response")
if got != want:
    raise SystemExit(f"archive /version does not match the stock {version} ({commit}) response")
print(f"archive /version matches stock {version} at {commit}")
