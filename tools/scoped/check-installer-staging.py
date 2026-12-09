#!/usr/bin/env python3
"""Verify a failed Linux installer copy cannot replace the installed payload."""
import contextlib
import functools
import hashlib
import http.server
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading

INSTALLER = Path(__file__).resolve().parents[2] / 'install.sh'
ASSET = 'gotavern-linux-amd64.tar.gz'


class QuietServer(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass


@contextlib.contextmanager
def mirror(path):
    handler = functools.partial(QuietServer, directory=path)
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        task = threading.Thread(target=server.serve_forever)
        task.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            task.join()


def snapshot(prefix):
    return {str(p.relative_to(prefix)): (p.read_bytes() if p.is_file() else None, p.stat().st_mode)
            for p in prefix.rglob('*')}


def archive(root, label):
    extracted = root / f'package-{label}'
    tokenizer_dir = extracted / 'src/tokenizers'
    tokenizer_dir.mkdir(parents=True)
    (tokenizer_dir / 'example.model').write_text(f'complete {label} tokenizer\n')
    (extracted / 'gotavern').write_text('#!/bin/sh\nprintf "release: ' + label + '\\n"\n')
    (extracted / 'gotavern').chmod(0o755)
    target = root / 'mirror' / label
    target.mkdir(parents=True)
    asset = target / ASSET
    subprocess.run(['tar', '-czf', asset, '-C', extracted, '.'], check=True)
    (target / 'checksums.txt').write_text(f'{hashlib.sha256(asset.read_bytes()).hexdigest()}  {ASSET}\n')


with tempfile.TemporaryDirectory(prefix='gotavern-installer-staging-') as tmp:
    root = Path(tmp)
    prefix = root / 'install folder 普通'
    prefix.mkdir()
    (prefix / 'config.yaml').write_text('unknownConfigKey: unchanged\n')
    (prefix / 'start.sh').write_text('#!/bin/sh\n# existing Node launcher\nexec node server.js "$@"\n')
    (prefix / 'start.sh').chmod(0o755)
    (prefix / 'data').mkdir()
    (prefix / 'data/chat.jsonl').write_text('{"mes":"keep unchanged"}\n')

    wrappers = root / 'wrappers'
    wrappers.mkdir()
    copy = wrappers / 'cp'
    copy.write_text("""#!/bin/sh
if [ "$1" = -R ] && [ "${2##*/}" = tokenizers ] && [ "${3##*/}" != tokenizers ]; then
    mkdir -p "$3"
    printf 'partial copy, not a complete model\n' > "$3/example.model"
    printf 'simulated normal storage write failure\n' >&2
    exit 1
fi
exec "$TEST_REAL_CP" "$@"
""")
    copy.chmod(0o755)
    move = wrappers / 'mv'
    move.write_text("""#!/bin/sh
if [ "${TEST_FAIL_ACTIVATION:-0}" = 1 ] && [ "$1" = -f ] && [ "${3##*/}" = gotavern ]; then
    printf 'simulated ordinary activation rename failure\n' >&2
    exit 1
fi
case "${TEST_FAIL_TOKENIZER_ACTIVATION:-0}:${1##*/}:${2##*/}" in
    1:.tokenizers.new.*:tokenizers)
        printf 'simulated ordinary tokenizer move failure\n' >&2
        exit 1 ;;
esac
exec "$TEST_REAL_MV" "$@"
""")
    move.chmod(0o755)
    archive(root, 'v0.1.0-testold')
    archive(root, 'v0.1.0-testnew')

    with mirror(root / 'mirror') as base:
        normal_env = {**os.environ, 'GOTAVERN_RELEASES_BASE_URL': base}
        def install(label, env):
            return subprocess.run(['sh', INSTALLER, '--dir', prefix, '--version', label], env=env,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=20)

        old = install('v0.1.0-testold', normal_env)
        assert old.returncode == 0 and 'Checksum verified.' in old.stdout, old.stdout
        before = snapshot(prefix)
        expected = {'gotavern', 'src/tokenizers/example.model', 'start.sh', 'config.yaml', 'data/chat.jsonl'}
        assert expected <= before.keys()

        failed = install('v0.1.0-testnew', {**normal_env, 'PATH': str(wrappers) + ':' + os.environ['PATH'],
                                          'TEST_REAL_CP': shutil.which('cp'), 'TEST_REAL_MV': shutil.which('mv')})
        assert failed.returncode != 0 and 'simulated normal storage write failure' in failed.stdout, failed.stdout
        assert snapshot(prefix) == before, 'A failed staging copy changed (or left extra files in) the installed release.'

        copy.unlink()  # The second fault is after copying succeeds.
        failed = install('v0.1.0-testnew', {**normal_env, 'PATH': str(wrappers) + ':' + os.environ['PATH'],
                                          'TEST_FAIL_TOKENIZER_ACTIVATION': '1', 'TEST_REAL_MV': shutil.which('mv')})
        assert failed.returncode != 0 and 'simulated ordinary tokenizer move failure' in failed.stdout, failed.stdout
        assert snapshot(prefix) == before, 'Failed tokenizer activation did not restore the exact old payload.'

        failed = install('v0.1.0-testnew', {**normal_env, 'PATH': str(wrappers) + ':' + os.environ['PATH'],
                                          'TEST_FAIL_ACTIVATION': '1', 'TEST_REAL_MV': shutil.which('mv')})
        assert failed.returncode != 0 and 'simulated ordinary activation rename failure' in failed.stdout, failed.stdout
        assert snapshot(prefix) == before, 'A failed binary activation did not restore the exact old tokenizer tree.'

        new = install('v0.1.0-testnew', normal_env)
        assert new.returncode == 0 and 'Checksum verified.' in new.stdout, new.stdout
        after = snapshot(prefix)
        assert {p for p in before if before[p] != after[p]} == {'gotavern', 'src/tokenizers/example.model'}
        assert after.keys() == before.keys(), 'Install left an unexpected backup or partial file.'
        assert b'release: v0.1.0-testnew' in after['gotavern'][0]
        print('PASS: three ordinary installation failure points preserve the old payload; clean retry upgrades it.')
