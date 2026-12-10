"""Check ordinary Windows preview ZIP contents without extracting or booting it."""
import argparse
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile


def digest(stream):
    h = sha256()
    for chunk in iter(lambda: stream.read(1 << 20), b""):
        h.update(chunk)
    return h.hexdigest()


def verify(archive, repo):
    expected = {}
    for name in ("Start.cmd", "LICENSE", "THIRD_PARTY_NOTICES.txt"):
        with (repo / name).open("rb") as stream:
            expected[name] = digest(stream)
    manifest = repo / "upstream/manifests/tokenizers.sha256"
    rows = manifest.read_text(encoding="utf-8").splitlines()
    if not rows:
        raise ValueError("empty tokenizer manifest")
    for row in rows:
        checksum, name = row.split("  ", 1)
        path = "src/tokenizers/" + name
        if path in expected:
            raise ValueError(f"duplicate manifest member: {path}")
        expected[path] = checksum

    with ZipFile(archive) as z:
        files = {}
        for item in z.infolist():
            key = item.filename.replace("\\", "/")
            if key.endswith("/"):
                continue
            if key in files:
                raise ValueError(f"duplicate ZIP member: {key}")
            files[key] = item
        want = expected.keys() | {"gotavern.exe", "BUILD-INFO.txt"}
        if want != files.keys():
            raise ValueError(f"missing={sorted(want-files.keys())}; extra={sorted(files.keys()-want)}")
        for name, checksum in expected.items():
            with z.open(files[name]) as stream:
                if digest(stream) != checksum:
                    raise ValueError(f"content mismatch: {name}")
        if not files["gotavern.exe"].file_size:
            raise ValueError("empty gotavern.exe")
        marker = b"GoTavern 1.19.1 runtime preview"
        if z.read(files["BUILD-INFO.txt"]) not in (marker+b"\n", marker+b"\r\n"):
            raise ValueError("incorrect preview BUILD-INFO.txt")
    return len(want)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("repo", type=Path)
    args = parser.parse_args()
    print(f"Verified {verify(args.archive, args.repo)} Windows preview ZIP files")
