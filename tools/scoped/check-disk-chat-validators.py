"""Compare stock and Go on the same physical, unmodified chats.js in a disposable stock installation."""
import argparse, contextlib, hashlib, http.client, json, os, pathlib, shutil, signal, socket, subprocess, tempfile, time
from datetime import datetime, timezone
from email.utils import format_datetime

def digest(b): return hashlib.sha256(b).hexdigest()
def cmd(*args, **kw): return subprocess.check_output(args, **kw)
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    for arg in ['stock', 'package', 'subject', 'report']: parser.add_argument(arg)
    args=parser.parse_args()
    stock=pathlib.Path(args.stock).resolve(); package=pathlib.Path(args.package).resolve(); report=pathlib.Path(args.report)
    pin='82b64a45c34facbc98ff4b9f33c067d3ccab6a17'
    assert cmd('git','rev-parse','HEAD',cwd=stock).decode().strip()==pin
    assert cmd('git','status','--porcelain','--untracked-files=no',cwd=stock)==b''
    assert digest((stock/'package-lock.json').read_bytes())=='a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'
    assert (stock/'node_modules').resolve()==stock/'node_modules'
    metadata=cmd('go','version','-m',package/'gotavern').decode()
    assert 'vcs.revision='+args.subject+'\n' in metadata and 'vcs.modified=false' in metadata
    assert 'verified installed tokenizers' in cmd(package/'gotavern','assets','verify').decode()
    with tempfile.TemporaryDirectory(prefix='disk-chat-validator-') as tmp:
        root=pathlib.Path(tmp)
        with subprocess.Popen(['git','archive',pin],cwd=stock,stdout=subprocess.PIPE) as archive:
            subprocess.run(['tar','-xf','-','-C',root],stdin=archive.stdout,check=True)
            assert archive.wait()==0
        shutil.copytree(stock/'node_modules',root/'node_modules',symlinks=True)
        shutil.copy2(package/'gotavern',root/'gotavern')
        shutil.copytree(package/'src/tokenizers',root/'src/tokenizers',dirs_exist_ok=True)
        assert 'verified installed tokenizers' in cmd(root/'gotavern','assets','verify',cwd=root).decode()
        (root/'config.yaml').write_text('listen: false\nenableUserAccounts: false\nextensions:\n  enabled: false\n  autoUpdate: false\n')
        file=root/'public/scripts/chats.js'; payload=file.read_bytes()
        assert len(payload)==87329 and digest(payload)=='4ca68968def0015f47f0b1663f7c62ba3fc593a2e9da8d5bb9351f6ce5eeb5b3'
        with socket.socket() as sock: sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
        def request(method, route, headers=None):
            with contextlib.closing(http.client.HTTPConnection('127.0.0.1',port,timeout=5)) as conn:
                conn.request(method,route,headers={'Accept-Encoding':'identity',**(headers or {})})
                res=conn.getresponse(); return res.status,dict((k.lower(),v) for k,v in res.getheaders()),res.read()
        path='/scripts/chats.js'
        @contextlib.contextmanager
        def boot(which):
            program=['node','server.js'] if which=='stock' else [str(root/'gotavern'),'start']
            argv=['--configPath',str(root/'config.yaml'),'--dataRoot',str(root/'data'),'--port',str(port),'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0']
            with tempfile.TemporaryFile() as log:
                proc=subprocess.Popen(program+argv,cwd=root,stdout=log,stderr=log)
                try:
                    for _ in range(200):
                        if proc.poll() is not None:
                            log.seek(0);raise RuntimeError(log.read()[-3000:])
                        try:
                            code,_,body=request('GET','/version')
                            if code==200 and json.loads(body)['pkgVersion']=='1.19.1':break
                        except (OSError, http.client.HTTPException):pass
                        time.sleep(.2)
                    else:raise RuntimeError('startup timeout')
                    yield
                finally:
                    if proc.poll() is None:
                        proc.send_signal(signal.SIGTERM)
                        try:proc.wait(15)
                        except subprocess.TimeoutExpired:proc.kill();proc.wait()
                    assert proc.returncode==0, proc.returncode
        phases={}; old=None
        for ms in [1700000000123,1700000002123]:
            ns=ms*1000000;os.utime(file,ns=(ns,ns));assert file.stat().st_mtime_ns==ns
            tag=f'W/"{len(payload):x}-{ms:x}"'
            date=format_datetime(datetime.fromtimestamp(ms//1000,timezone.utc),usegmt=True)
            rows={}
            for backend in ['stock','go']:
                with boot(backend):
                    output=[]
                    for method in ['GET','HEAD']:
                        for label,headers,want in [('fresh',{},200),('matching',{'If-None-Match':tag},304)]+([('previous',{'If-None-Match':old},200)] if old else []):
                            code,h,b=request(method,path,headers)
                            assert (code,h.get('etag'),h.get('last-modified'))==(want,tag,date),(backend,method,label,code,h)
                            assert b==(payload if code==200 and method=='GET' else b'')
                            assert h.get('content-length')==(str(len(payload)) if want==200 else None)
                            output.append({'method':method,'condition':label,'status':code,'etag':h['etag'],'lastModified':date,'contentLength':h.get('content-length'),'bodyBytes':len(b)})
                    rows[backend]=output
                assert file.stat().st_mtime_ns==ns and file.read_bytes()==payload
            assert rows['stock']==rows['go'];phases[str(ms)]=rows;old=tag
        with report.open('x') as out:json.dump({'stock':pin,'goCommit':args.subject,'binarySHA256':digest((root/'gotavern').read_bytes()),'asset':path,'assetSHA256':digest(payload),'rounds':phases},out,indent=2);out.write('\n')
if __name__=='__main__':main()
