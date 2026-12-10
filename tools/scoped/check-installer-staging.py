#!/usr/bin/env python3
"""Verify Linux installer staging, interruption recovery, and explicit downgrade."""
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
    # A file removed between releases exposes overlay-copy bugs a same-name fixture cannot.
    (tokenizer_dir / (label + '.model')).write_bytes(label.encode())
    # NUL fields preserve argument boundaries, including empty arguments.
    (extracted / 'gotavern').write_text(
        f"#!/bin/sh\nprintf '%s\\0' 'release: {label}' \"$PWD\" \"$@\"\n")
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
# Signal only the shell running this disposable install, after the real move
# has completed. The shell handles TERM before starting its next command.
case "${TEST_INTERRUPT_SWAP:-0}:${1##*/}:${2##*/}" in
    1:.tokenizers.new.*:tokenizers)
        "$TEST_REAL_MV" "$@" || exit 1
        [ -f "$2/v0.1.0-testnew.model" ] || exit 1
        [ -f "${2%/*}/.tokenizers.old.$PPID/v0.1.0-testold.model" ] || exit 1
        [ -f "${2%/src/tokenizers}/.gotavern.new.$PPID" ] || exit 1
        echo 'TERM checkpoint: new tokenizers active; old backup and staged binary present' >&2
        kill -TERM "$PPID" || exit 1
        exit 0 ;;
esac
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

        def check_launcher(label):
            args = ['--configPath', str(prefix / 'config.yaml'), '--dataRoot',
                    str(root / 'external data 会話'), '--browserLaunchEnabled', 'false', '']
            actual = subprocess.run([prefix / 'start-gotavern.sh', *args], cwd=root,
                                    capture_output=True, check=True, timeout=5).stdout
            fields = [f'release: {label}', str(prefix.resolve()), *args]
            assert actual == b'\0'.join(map(os.fsencode, fields)) + b'\0', (label, actual)

        old = install('v0.1.0-testold', normal_env)
        assert old.returncode == 0 and 'Checksum verified.' in old.stdout, old.stdout
        check_launcher('v0.1.0-testold')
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

        interrupted = install('v0.1.0-testnew', {**normal_env, 'PATH': str(wrappers) + ':' + os.environ['PATH'],
                                                 'TEST_INTERRUPT_SWAP': '1', 'TEST_REAL_MV': shutil.which('mv')})
        assert interrupted.returncode == 143 and 'TERM checkpoint: new tokenizers active' in interrupted.stdout, interrupted.stdout
        assert snapshot(prefix) == before, 'TERM after tokenizer swap left altered files, modes or staging residue.'
        check_launcher('v0.1.0-testold')

        new = install('v0.1.0-testnew', normal_env)
        assert new.returncode == 0 and 'Checksum verified.' in new.stdout, new.stdout
        check_launcher('v0.1.0-testnew')
        after = snapshot(prefix)
        old_only = 'src/tokenizers/v0.1.0-testold.model'
        new_only = 'src/tokenizers/v0.1.0-testnew.model'
        assert before.keys() - after.keys() == {old_only}
        assert after.keys() - before.keys() == {new_only}
        assert {p for p in before.keys() & after.keys() if before[p] != after[p]} == {'gotavern', 'src/tokenizers/example.model'}
        assert b'release: v0.1.0-testnew' in after['gotavern'][0]
        assert after[new_only][0] == b'v0.1.0-testnew'
        print('PASS: three installation failures and TERM after tokenizer swap preserved the old payload; clean retry upgraded it.')

        refused_tag = 'v0.1.0-refused'
        refused = root / 'mirror' / refused_tag
        refused.mkdir()
        shutil.copy(root / 'mirror/v0.1.0-testold' / ASSET, refused / ASSET)
        shutil.copy(root / 'mirror/v0.1.0-testnew/checksums.txt', refused / 'checksums.txt')
        decline = install(refused_tag, normal_env)
        assert decline.returncode != 0 and 'SHA-256 verification failed' in decline.stdout, decline.stdout
        check_launcher('v0.1.0-testnew')
        assert snapshot(prefix) == after

        # The rollback target is the old application, not an old snapshot of user state.
        (prefix / 'config.yaml').write_text('unknownConfigKey: edited-after-upgrade\n')
        (prefix / 'data/chat.jsonl').write_bytes(before['data/chat.jsonl'][0] + '{"mes":"追加 🐈"}\n'.encode())
        new_chat = 'data/会話 2.jsonl'
        (prefix / new_chat).write_text('{"mes":"new after upgrade"}\n')
        current = snapshot(prefix)
        expected_rollback = dict(before)
        for key in ('config.yaml', 'data/chat.jsonl', new_chat):
            expected_rollback[key] = current[key]
        for pass_name in ('explicit downgrade', 'same-version retry'):
            rollback = install('v0.1.0-testold', normal_env)
            assert rollback.returncode == 0 and 'Checksum verified.' in rollback.stdout, rollback.stdout
            check_launcher('v0.1.0-testold')
            assert snapshot(prefix) == expected_rollback, pass_name + ': stale release file, lost user edit or staging residue'
        print('PASS: explicit downgrade and retry restored only the old release while preserving post-upgrade user edits.')
