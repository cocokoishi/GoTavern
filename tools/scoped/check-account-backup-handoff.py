#!/usr/bin/env python3
"""Exercise streamed account backups and offline restores using two synthetic users.

Run from a clean GoTavern checkout. Requires a disposable, locked stock npm ci
and a native Linux package for the same GoTavern commit. No uploaded archive,
server-side restore route, authentication-store recovery, or release sign-off.
"""

import argparse
import contextlib
import hashlib
import http.cookiejar
import io
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile


STOCK = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17'
LOCK = 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'
USERS = {'apricot': '春分 · Han 🐱', 'cedar': '秋分 · Tea 🍵'}
BOOK, CHAT, GROUP, PRESET = '同名世界', '午后 ☕', '1700000000055', '图书馆'
CHAT_REF = dict(avatar_url='Seraphina.png', file_name=CHAT)
CHAT_PATH = f'chats/Seraphina/{CHAT}.jsonl'
CONFIG = """listen: false
enableUserAccounts: true
skipContentCheck: true
enableDownloadableTokenizers: false
enableServerPlugins: false
enableServerPluginsAutoUpdate: false
allowKeysExposure: false
backups:
  allowFullDataBackup: true
extensions:
  enabled: false
  autoUpdate: false
  models:
    autoDownload: false
browserLaunch:
  enabled: false
"""


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode()


def write_json(dest, obj):
    with dest.open('x', encoding='utf-8') as output:
        json.dump(obj, output, ensure_ascii=False, indent=2)
        output.write('\n')


def git(path, *args):
    return subprocess.check_output(['git', '-C', path, *args], text=True).strip()


def prepare(args, root):
    stock, package = args.stock.resolve(), args.package.resolve()
    for tree, pin in [(stock, STOCK), (Path.cwd(), args.candidate)]:
        assert git(tree, 'rev-parse', 'HEAD') == pin
        assert not git(tree, 'status', '--porcelain', '--untracked-files=no')
    assert Path('upstream/SILLYTAVERN_COMMIT').read_text().strip() == STOCK
    assert Path('upstream/SILLYTAVERN_VERSION').read_text().strip() == '1.19.1'
    assert digest((stock / 'package-lock.json').read_bytes()) == LOCK
    modules = stock / 'node_modules'
    assert modules.is_dir() and modules == modules.resolve()

    # Do not start either server against a caller's existing installation.
    with subprocess.Popen(['git', 'archive', STOCK], cwd=stock, stdout=subprocess.PIPE) as archive:
        subprocess.run(['tar', '-xf', '-', '-C', root], stdin=archive.stdout, check=True)
        assert archive.wait() == 0
    shutil.copytree(modules, root / 'node_modules', symlinks=True)
    go = root / 'gotavern'
    shutil.copy2(package / 'gotavern', go)
    version = json.loads(subprocess.check_output([go, 'version', '--json'], cwd=root))
    assert version['sillytavern_commit'] == STOCK and version['sillytavern_version'] == '1.19.1'
    build = subprocess.check_output(['go', 'version', '-m', go], text=True).splitlines()
    assert '\tbuild\tvcs.revision=' + args.candidate in build and '\tbuild\tvcs.modified=false' in build
    return dict(
        scope='local synthetic offline restore into existing accounts; not a release receipt',
        stock=STOCK, candidate=args.candidate, binary=digest(go.read_bytes()),
        node=subprocess.check_output(['node', '--version'], text=True).strip(),
        harness=digest(Path(__file__).read_bytes()), launches=[], exports=[], views=[], restores=[],
    )


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise AssertionError('unexpected redirect from loopback server')


def client():
    return urllib.request.build_opener(
        urllib.request.ProxyHandler({}), NoRedirect(),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )


class Session:
    def __init__(self, origin, calls, handle):
        self.origin, self.calls, self.handle = origin, calls, handle
        self.agent = client()
        with self.agent.open(origin + '/csrf-token', timeout=15) as response:
            self.csrf = json.load(response)['token']
        self.post('users/login', handle=handle, password='')
        with self.agent.open(origin + '/api/users/me', timeout=15) as response:
            assert response.status == 200
            who = json.load(response)
            assert who['handle'] == handle and who['admin'] == (handle == 'default-user')
            if handle in USERS:
                assert who['name'] == USERS[handle]

    def call(self, route, data):
        request = urllib.request.Request(
            self.origin + '/api/' + route, data=encode(data),
            headers={'Content-Type': 'application/json', 'X-CSRF-Token': self.csrf},
        )
        response = self.agent.open(request, timeout=30)
        assert response.status == 200 and response.url == request.full_url
        self.calls.append([self.handle, route, response.status])
        return response

    def post(self, route, **data):
        with self.call(route, data) as response:
            raw = response.read()
            return json.loads(raw) if response.headers.get_content_type() == 'application/json' else raw


@contextlib.contextmanager
def boot(kind, root, data, report):
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 0))
        port = probe.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'
    cfg = data.parent / f"config{len(report['launches'])}.yaml"
    cfg.write_text(CONFIG)
    cmd = ['node', 'server.js'] if kind == 'stock' else [root / 'gotavern', 'start']
    cmd.extend([
        '--configPath', cfg, '--dataRoot', data, '--listen', 'false', '--port', str(port),
        '--enableIPv4', 'true', '--enableIPv6', 'false', '--listenAddressIPv4', '127.0.0.1',
        '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0',
    ])
    rec = {'kind': kind, 'calls': []}
    report['launches'].append(rec)
    env = {k: os.environ[k] for k in ('PATH', 'TMPDIR', 'LANG', 'TZ') if k in os.environ}
    env['HOME'] = str(data.parent)
    with tempfile.TemporaryFile() as log:
        proc = subprocess.Popen(cmd, cwd=root, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 120
            probe_client = client()
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    log.seek(0)
                    raise AssertionError(log.read()[-1200:])
                try:
                    with probe_client.open(origin + '/login?noauto=1', timeout=2) as response:
                        if response.status == 200:
                            break
                except urllib.error.URLError:
                    pass
                time.sleep(0.2)
            else:
                raise AssertionError('loopback startup timed out')
            yield origin, rec['calls']
            assert proc.poll() is None
        finally:
            if proc.poll() is None:
                proc.send_signal(signal.SIGINT)
            try:
                rec['exit'] = proc.wait(20)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                raise
            assert rec['exit'] == 0, rec


def snapshot(folder):
    assert folder.is_dir()
    files, dirs = {}, []
    for item in sorted(folder.rglob('*')):
        assert not item.is_symlink()
        name = item.relative_to(folder).as_posix()
        if item.is_dir():
            dirs.append(name)
        else:
            data = item.read_bytes()
            files[name] = [len(data), digest(data)]
    return dict(files=files, dirs=sorted(dirs))


def seed(root, folder, handle):
    tag = USERS[handle]
    settings = encode(dict(name=tag, power_user=dict(theme=PRESET),
                           extension_settings=dict(catalog=dict(marker=tag)))) + b'\n'
    lines = [
        dict(user_name=tag, character_name='Seraphina', chat_metadata=dict(memo=tag)),
        dict(name='Seraphina', is_user=False, mes=tag, extra=dict(marker=handle)),
    ]
    body = b'\n'.join(map(encode, lines)) + b'\n'
    content = root / 'default/content'
    sprite = 'joy.png' if handle == 'apricot' else 'sadness.png'
    files = {
        'settings.json': settings,
        f'worlds/{BOOK}.json': encode(dict(name=BOOK, entries={'0': dict(uid=0, key=['tea'], content=tag)})),
        CHAT_PATH: body,
        'characters/Seraphina.png': (content / 'default_Seraphina.png').read_bytes(),
        f'groups/{GROUP}.json': encode(dict(name=tag, id=GROUP, members=['Seraphina.png'],
                                             chat_id=GROUP, chats=[GROUP])),
        f'group chats/{GROUP}.jsonl': body,
        f'themes/{PRESET}.json': encode(dict(name=PRESET, marker=tag)),
        f'OpenAI Settings/{PRESET}.json': encode(dict(label=tag)),
        'QuickReplies/问候.json': encode(dict(name='问候', version=2, qrList=[], tag=tag)),
        'User Avatars/Persona.png': (content / 'user-default.png').read_bytes(),
        'user/images/茶室/旅人.png': (content / 'Seraphina' / sprite).read_bytes(),
        'user/files/notes + 收藏.txt': ('first\r\n' + tag + '\r\nend\r\n').encode(),
        'user/files/large.bin': hashlib.shake_256(tag.encode()).digest(1048679),
        'extensions/catalog/manifest.json': encode(dict(display_name=tag, version='1.0.0')),
        'extensions/catalog/.profile.json': encode(dict(name=tag)),
        'backups/legacy-settings.json': settings,
    }
    for name, payload in files.items():
        path = folder / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(payload)
    (folder / 'user/files/空目录').mkdir(exist_ok=True)
    # Empty synthetic sentinels only. Never use any real keys in this test.
    (folder / 'secrets.json').write_bytes(b'{}')
    (folder / 'backups/secrets_migration_20240101.json').write_bytes(b'{}')
    return {name: digest(data) for name, data in files.items()}, lines


def verify_files(data, expected):
    for handle, files in expected.items():
        for name, wanted in files.items():
            assert digest((data / handle / name).read_bytes()) == wanted, (handle, name)


def view(session, stage, lines, report):
    tag = USERS[session.handle]
    catalog = session.post('settings/get')
    settings = json.loads(catalog['settings'])
    assert settings['name'] == tag and settings['extension_settings']['catalog']['marker'] == tag
    assert BOOK in catalog['world_names'] and PRESET in catalog['openai_setting_names']
    preset = catalog['openai_settings'][catalog['openai_setting_names'].index(PRESET)]
    assert json.loads(preset)['label'] == tag
    assert any(t.get('name') == PRESET and t.get('marker') == tag for t in catalog['themes'])
    assert session.post('worldinfo/get', name=BOOK)['entries']['0']['content'] == tag
    assert session.post('chats/get', **CHAT_REF) == lines
    assert session.post('chats/group/get', id=GROUP) == lines[:2]
    assert any(g['id'] == GROUP and g['name'] == tag for g in session.post('groups/all'))
    report['views'].append(dict(stage=stage, account=session.handle, chatCount=len(lines)))


def verify_archive(raw, wanted, source):
    """Bind the original download and verify *all* expected names before extraction."""
    if digest(raw) != wanted:
        raise ValueError('archive digest mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        assert archive.testzip() is None
        names = set(source['files']) | {d + '/' for d in source['dirs']}
        assert len(archive.infolist()) == len(names) and set(archive.namelist()) == names
        for name, (size, expected_hash) in source['files'].items():
            assert archive.getinfo(name).file_size == size
            assert digest(archive.read(name)) == expected_hash, name


def check_damage(raw, wanted, source, sibling_hash):
    # Offline only. Neither incomplete transfer nor a same-length bit flip
    # may reach extraction, and a valid ZIP must still match the user tree.
    middle = len(raw) // 2
    flipped = raw[:middle] + bytes([raw[middle] ^ 1]) + raw[middle + 1:]
    for changed in [raw[:-20], flipped]:
        try:
            verify_archive(changed, wanted, source)
        except ValueError as exc:
            if str(exc) != 'archive digest mismatch':
                raise
        else:
            raise AssertionError('damaged transfer accepted')
    # Also catch a truncated *initial* download even when the manifest has
    # just been computed from those incomplete bytes.
    truncated = raw[:-22]
    try:
        verify_archive(truncated, digest(truncated), source)
    except zipfile.BadZipFile:
        pass
    else:
        raise AssertionError('incomplete first download accepted')
    bad = dict(files=dict(source['files']), dirs=source['dirs'])
    assert sibling_hash != source['files']['settings.json'][1]
    bad['files']['settings.json'] = [source['files']['settings.json'][0], sibling_hash]
    try:
        verify_archive(raw, wanted, bad)
    except AssertionError as exc:
        if exc.args != ('settings.json',):
            raise
    else:
        raise AssertionError('unexpected settings digest accepted')


def sibling(user):
    return next(h for h in USERS if h != user)


def export(session, kind, data, out, report):
    user = session.handle
    before = {h: snapshot(data / h) for h in USERS}
    dest = out / f'{kind}-{user}.zip'
    with session.call('users/backup', {'handle': user}) as response, dest.open('xb') as output:
        assert response.headers.get_content_type() == 'application/zip'
        filename = response.headers.get_filename()
        assert filename.startswith(user + '-') and filename.endswith('.zip')
        chunks = 0
        while chunk := response.read(65536):
            output.write(chunk)
            chunks += 1
    assert chunks > 1
    assert {h: snapshot(data / h) for h in USERS} == before
    source = before[user]
    for private in ['secrets.json', 'backups/secrets_migration_20240101.json']:
        assert private in source['files']
        del source['files'][private]
    raw = dest.read_bytes()
    wanted = digest(raw)
    verify_archive(raw, wanted, source)
    check_damage(raw, wanted, source, before[sibling(user)]['files']['settings.json'][1])
    write_json(dest.with_suffix('.manifest.json'), source)
    report['exports'].append(dict(
        kind=kind, user=user, path=dest.name, sha256=wanted, bytes=len(raw), chunks=chunks,
        files=len(source['files']), directories=len(source['dirs']),
        expanded=sum(v[0] for v in source['files'].values()),
        rejected=['truncated', 'bit-flip', 'incomplete-initial-zip', 'sibling-settings-digest'],
    ))
    return user, dest, wanted, source


def restore(data, copy, archive_record, report):
    user, dest, wanted, source = archive_record
    raw = dest.read_bytes()
    verify_archive(raw, wanted, source)
    other = sibling(user)
    control = snapshot(data / other)
    identities = snapshot(data / '_storage')
    assert identities['files']
    # Retain accounts, but never copy any files from the restored user's
    # directory. Extract only the already matched *source* names.
    shutil.copytree(data, copy, ignore=lambda path, names: {user} if Path(path) == data else set())
    target = copy / user
    assert not target.exists()
    target.mkdir()
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        for name in source['dirs']:
            (target / name).mkdir(exist_ok=True, parents=True)
        for name in source['files']:
            with (target / name).open('xb') as output:
                output.write(archive.read(name))
    assert snapshot(target) == source
    assert snapshot(copy / other) == control
    assert snapshot(copy / '_storage') == identities
    report['restores'].append(dict(user=user, archive=dest.name, fileDigestMatch=True,
                                   siblingUnchangedOffline=True, sameAccountsOffline=True))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stock', type=Path)
    parser.add_argument('package', type=Path)
    parser.add_argument('candidate')
    parser.add_argument('out', type=Path, help='new evidence directory, outside both repositories')
    args = parser.parse_args()
    if not __debug__ or sys.platform != 'linux':
        parser.error('requires unoptimized Python on Linux')
    out = args.out.resolve()
    for folder in [Path.cwd(), args.stock.resolve(), args.package.resolve()]:
        if out.is_relative_to(folder):
            parser.error('put evidence outside the repositories and package')
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(prefix='gt-user-restore-') as folder:
        tmp = Path(folder)
        root = tmp / 'installation'
        root.mkdir()
        report = prepare(args, root)
        data = tmp / 'original'
        data.mkdir()
        with boot('stock', root, data, report) as (origin, calls):
            admin = Session(origin, calls, 'default-user')
            for handle, name in USERS.items():
                created = admin.post('users/create', handle=handle, name=name, password='', admin=False)
                assert created == dict(handle=handle)

        expected, lines = {}, {}
        for handle in USERS:
            expected[handle], lines[handle] = seed(root, data / handle, handle)
        owners = ['apricot', 'cedar']
        for i, kind in enumerate(['stock', 'go', 'stock', 'go']):
            with boot(kind, root, data, report) as (origin, calls):
                sessions = {h: Session(origin, calls, h) for h in USERS}
                verify_files(data, expected)
                for h in USERS:
                    view(sessions[h], f'{kind}-{i}', lines[h], report)
                if i in (1, 2):
                    # Append to A after stock -> Go and B after Go -> stock.
                    # Both continuations must survive the next restart.
                    user = owners[i - 1]
                    lines[user].append(dict(name=USERS[user], is_user=True, mes=f'{kind} · 重开 ☕'))
                    sessions[user].post('chats/save', **CHAT_REF, chat=lines[user])
                    raw = (data / user / CHAT_PATH).read_bytes()
                    assert [json.loads(line) for line in raw.splitlines()] == lines[user]
                    expected[user][CHAT_PATH] = digest(raw)
                    for h in USERS:
                        view(sessions[h], f'{kind}-after-save', lines[h], report)
                if i < 2:
                    archive = export(sessions[owners[i]], kind, data, out, report)
                verify_files(data, expected)
            verify_files(data, expected)
            if i < 2:
                new = tmp / ('restored-' + owners[i])
                restore(data, new, archive, report)
                data = new
        assert all(run['exit'] == 0 for run in report['launches'])
        write_json(out / 'receipt.json', report)
        print('OK:', len(report['launches']), 'boots,', sum(len(r['calls']) for r in report['launches']),
              'POSTs,', len(report['views']), 'views,', len(report['restores']), 'offline restores')


if __name__ == '__main__':
    main()
