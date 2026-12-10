#!/usr/bin/env python3
"""Rehearse official Linux Beta 1 -> local Beta 2 -> official Beta 1.

Requires GitHub Releases access to install the old release. The unpublished
candidate archive and disposable synthetic user data stay on loopback.
This is not the release workflow or the mixed-workload qualification.
"""
import contextlib, functools, hashlib, http.cookiejar, http.server, json, os, pathlib, shutil, socket, subprocess, tarfile, tempfile, threading, time, urllib.request
import argparse
import sys

P = pathlib.Path
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('package', type=P, help='candidate executable + src/tokenizers')
parser.add_argument('candidate_commit', help='exact clean Git commit embedded in the binary')
parser.add_argument('published_beta1_archive', type=P, help='independently downloaded official Linux amd64 archive')
parser.add_argument('published_beta1_checksums', type=P, help='independently downloaded official checksums.txt')
parser.add_argument('report', type=P, help='new JSON output path')
args = parser.parse_args()
source, pkg, old, report = P(__file__).resolve().parents[2], args.package.resolve(), args.published_beta1_archive.resolve(), args.report.resolve()
if report.exists():
    parser.error('report already exists')
new_rev = args.candidate_commit
if len(new_rev) != 40 or any(ch not in '0123456789abcdef' for ch in new_rev):
    parser.error('candidate commit must be an exact SHA')

def digest(p):
    with open(p,'rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
def tree(p):
    return {str(x.relative_to(p)):digest(x) for x in sorted(p.rglob('*')) if x.is_file()}
def run(*args, **kw):
    return subprocess.run(args, check=True, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, **kw).stdout
def check(c, info):
    if not c: raise AssertionError(info)
    checks.append(info)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, template, *args):
        mirror_access.append(template % args)
checks=[]; observations=[]; mirror_access=[]
check(digest(old)=='d5e863af53e868fb51fa2d3c4c802dea0ab9f456a6427cdcc17edca99e43a615','Official Beta 1 archive matches GitHub release asset SHA256')
official_archive_lines = [line.split() for line in args.published_beta1_checksums.read_text().splitlines()
                          if line.split() and line.split()[-1] == 'gotavern-linux-amd64.tar.gz']
check(official_archive_lines == [[digest(old), 'gotavern-linux-amd64.tar.gz']],
      'Beta 1 archive additionally matches published checksums.txt')
metadata = run('go', 'version', '-m', pkg/'gotavern')
check(all(x in metadata for x in (f'vcs.revision={new_rev}\n', 'vcs.modified=false\n', 'GOOS=linux\n', 'GOARCH=amd64\n')),
      'Candidate binary is the exact clean Linux amd64 Git build')
started=time.time()
with tempfile.TemporaryDirectory(prefix='official-beta1-replay-') as d:
    work=P(d); prefix=work/'prefix'; prefix.mkdir(); mirror=work/'mirror'
    asset='gotavern-linux-amd64.tar.gz'; current=mirror/'v0.1.0-beta.2'; current.mkdir(parents=True)
    with tarfile.open(current/asset,'w:gz') as tf:
        for x in ('gotavern','src'): tf.add(pkg/x,arcname='./'+x)
        for x in ('start.sh','LICENSE','THIRD_PARTY_NOTICES.txt'):tf.add(source/x,arcname='./'+x)
    new_hash=digest(current/asset)
    (current/'checksums.txt').write_text(f'{new_hash}  {asset}\n')
    binary=prefix/'gotavern'
    with tarfile.open(old, 'r:gz') as published:
        with published.extractfile('./gotavern') as official_binary:
            old_hash = hashlib.file_digest(official_binary, 'sha256').hexdigest()
    new_bin=digest(pkg/'gotavern')
    config=prefix/'config.yaml'
    config.write_text('listen: false\nenableIPv6: false\nenableUserAccounts: false\nextensions:\n  enabled: false\n  autoUpdate: false\nprobeUnknownKey: 保持原样\n',encoding='utf-8')
    launcher=prefix/'start.sh'; launcher.write_text('#!/bin/sh\n# user-owned Node launcher fixture\nexec node server.js "$@"\n')
    launcher.chmod(0o755)
    original_config=digest(config); original_launcher=digest(launcher)
    env={k:v for k,v in os.environ.items() if k!='GOTAVERN_RELEASES_BASE_URL'}
    def install(tag, base=None):
        current_config=digest(config); current_launcher=digest(launcher)
        e=dict(env)
        if base:e['GOTAVERN_RELEASES_BASE_URL']=base
        try: out=run('sh',source/'install.sh','--dir',prefix,'--version',tag,env=e,timeout=120)
        except subprocess.CalledProcessError as err: raise RuntimeError(err.stdout) from err
        check('Checksum verified.' in out and 'installed successfully' in out,f'{tag}: real install.sh validated archive checksum and installed')
        check(digest(config)==current_config,f'{tag}: exact existing config unchanged')
        check(digest(launcher)==current_launcher==original_launcher,f'{tag}: exact Node launcher unchanged')
        check('verified installed tokenizers' in run(binary,'assets','verify',cwd=prefix),f'{tag}: installed tokenizer bytes verified by binary')
    @contextlib.contextmanager
    def app(expected_pkg):
        with socket.socket() as s:
            s.bind(('127.0.0.1',0)); port=s.getsockname()[1]
        origin=f'http://127.0.0.1:{port}'
        jar=http.cookiejar.CookieJar()
        opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(jar))
        csrf=None
        def req(path, payload=None):
            headers={'Content-Type':'application/json'}
            if csrf:headers['X-CSRF-Token']=csrf
            data=None if payload is None else json.dumps(payload,ensure_ascii=False).encode()
            with opener.open(urllib.request.Request(origin+path,data=data,headers=headers),timeout=2) as r: return json.load(r)
        with tempfile.TemporaryFile() as log:
            p=subprocess.Popen([binary,'start','--port',str(port),'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0'],cwd=prefix,stdout=log,stderr=log,start_new_session=True)
            try:
                for _ in range(100):
                    if p.poll() is not None: raise RuntimeError(f'server exited: {p.returncode}')
                    try: ver=req('/version'); break
                    except (OSError, ValueError):time.sleep(.1)
                else: raise RuntimeError('server startup timed out')
                check(ver['pkgVersion']==expected_pkg,f'Actual server /version reported SillyTavern {expected_pkg}')
                observations.append(ver)
                csrf=req('/csrf-token')['token']
                yield req
            except Exception:
                log.seek(0); print(log.read().decode(errors='replace')[-6000:],file=sys.stderr);raise
            finally:
                p.terminate()
                try: p.wait(10)
                except subprocess.TimeoutExpired:p.kill();p.wait();raise
                check(p.returncode==0,'Server exited cleanly on SIGTERM')
    def saves(req, phase):
        curr=req('/api/settings/get',{})
        value=json.loads(curr['settings'])
        value['goTavernRehearsalNote']=phase
        check(req('/api/settings/save',value).get('result')=='ok',f'Settings API saved {phase}')
        seen=json.loads(req('/api/settings/get',{})['settings'])
        check(seen['goTavernRehearsalNote']==phase,f'Settings API read back {phase}')
    def seen(req, phase):
        curr=json.loads(req('/api/settings/get',{})['settings'])
        check(curr.get('goTavernRehearsalNote')==phase,f'Reopened saved settings {phase}')
    def rt(): return tree(prefix/'data')
    with http.server.ThreadingHTTPServer(('127.0.0.1',0), functools.partial(Quiet,directory=mirror)) as server:
        t=threading.Thread(target=server.serve_forever,daemon=True); t.start()
        try:
            install('v0.1.0-beta.1')
            check(digest(binary)==old_hash,'Real download installed exact official Beta 1 executable')
            with app('1.19.0') as req:saves(req,'旧版：晚安🌙')
            boot_settings_hash=digest(config)
            check('probeUnknownKey: 保持原样' in config.read_text(encoding='utf-8'),'Original unknown config field survived first old server boot')
            snap=rt(); check(bool(snap),'Old release has populated state')
            install('v0.1.0-beta.2',f'http://127.0.0.1:{server.server_port}')
            check(digest(binary)==new_bin,'Upgrade installed exact candidate executable bytes')
            check(rt()==snap,'Upgrade rewrote zero user data files')
            with app('1.19.1') as req: seen(req,'旧版：晚安🌙');saves(req,'候选版：清晨☀')
            with app('1.19.1') as req:seen(req,'候选版：清晨☀')
            check(digest(config)==boot_settings_hash,'Candidate followed by restart preserved post-Beta-1 config bytes')
            snap=rt()
            install('v0.1.0-beta.1')
            check(digest(binary)==old_hash,'Real download restored exact official Beta 1 executable')
            check(rt()==snap,'Rollback rewrote zero user data files')
            with app('1.19.0') as req:seen(req,'候选版：清晨☀')
            check(rt()==snap,'Rolled-back executable left the candidate-written runtime bytes unchanged')
            check(any('GET /v0.1.0-beta.2/checksums.txt' in t and '200' in t for t in mirror_access) and any('GET /v0.1.0-beta.2/'+asset in t and '200' in t for t in mirror_access),'Local mirror delivered only the unpublished candidate archive and checksums')
        finally:server.shutdown();t.join()
data={'firstBeta1BootChangedConfig':original_config!=boot_settings_hash,'scope':'Linux amd64 real Beta 1 download, real installer and authenticated loopback settings; candidate from local archive only; no release or long soak','candidateCommit':new_rev,'officialBeta1ArchiveSha256':digest(old),'officialBeta1BinarySha256':old_hash,'candidateArchiveSha256':new_hash,'candidateBinarySha256':new_bin,'settingsDataFileCountAfterUpgrade':len(snap),'versionResponses':observations,'elapsedSeconds':round(time.time()-started,3),'checks':checks}
report.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(data,ensure_ascii=False,indent=2))
