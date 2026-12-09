// Linux, fixed loopback, one disposable profile. Exercise backup-directory maintenance during
// the first ordinary settings save. No disk exhaustion, chmod, live providers or real user files.
// node tools/scoped/check-settings-backup-recovery.mjs STOCK NEW_REPORT 1.19.1|go [BIN GO_SHA] [STOCK_REPORT]
// Optional STOCK_REPORT compares the observed HTTP contract, after emitting Go's evidence.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

const [sourceArg,output,mode,binArg,expected]=process.argv.slice(2);
const kind=mode==='1.19.1'?'stock':mode;assert.ok(['stock','go'].includes(kind));
assert.equal(process.platform,'linux');if(kind==='go')assert.match(expected,/^[0-9a-f]{40}$/);assert.ok(!fs.existsSync(output));
const source=fs.realpathSync(sourceArg),binary=kind==='go'?fs.realpathSync(binArg):null,digest=b=>createHash('sha256').update(b).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:source,encoding:'utf8'}).trim();
const version='1.19.1',commit='82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
assert.equal(git('rev-parse','HEAD'),commit);assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(fs.readFileSync(path.join(source,'package.json'))).version,version);
assert.equal(digest(fs.readFileSync(path.join(source,'package-lock.json'))),'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
assert.equal(fs.realpathSync(path.join(source,'node_modules')),path.join(source,'node_modules'));
let binaryDigest;
if(kind==='go'){
  const build=execFileSync('go',['version','-m',binary],{encoding:'utf8'});assert.ok(build.includes('vcs.revision='+expected+'\n')&&build.includes('vcs.modified=false'));
  binaryDigest=digest(fs.readFileSync(binary));
}
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'settings-backup-recovery-')),data=path.join(scratch,'data'),config=path.join(scratch,'config.yaml');
const installed=path.join(scratch,'gotavern'),user=path.join(data,'default-user');
let child,exited;
async function stop(check=false){
    if(!child)return;
    const proc=child; if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGTERM');
    const timer=AbortSignal.timeout(12000);
    try{const result=await Promise.race([exited,new Promise((_,reject)=>timer.addEventListener('abort',()=>reject(Error('server shutdown timeout')),{once:true}))]);if(check)assert.deepEqual(result,[0,null],'expected a clean SIGTERM exit');}
    finally{if(proc.exitCode===null&&proc.signalCode===null){proc.kill('SIGKILL');await exited;}child=null;}
}
async function start(kind){
    const socket=net.createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');const port=socket.address().port;await new Promise(r=>socket.close(r));
    const args=['--configPath',config,'--dataRoot',data,'--port',String(port),'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0'];
    child=spawn(kind==='stock'?process.execPath:installed,[kind==='stock'?'server.js':'start',...args],{cwd:scratch,stdio:['ignore','pipe','pipe']});exited=once(child,'exit');let log='';
    for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{log=(log+chunk).slice(-8000);});
    const origin='http://127.0.0.1:'+port;let token;
    for(let i=0;i<240;i++){
        if(child.exitCode!==null||child.signalCode!==null)throw Error(kind+' exited: '+log);
        try{const r=await fetch(origin+'/csrf-token',{signal:AbortSignal.timeout(1500)});if(r.ok){token=r;break;}}catch{}await sleep(250);
    }
    assert.ok(token,kind+' readiness timeout: '+log);const csrf=(await token.json()).token;
    const cookies=r=>r.headers.getSetCookie().map(c=>c.split(';',1)[0]).join('; ');
    const headers={'Content-Type':'application/json','X-CSRF-Token':csrf,Cookie:cookies(token)};
    const send=async(route,body)=>fetch(origin+route,{method:'POST',headers,body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
    const auth=await send('/api/users/login',{handle:'default-user'});assert.equal(auth.status,200);headers.Cookie=cookies(auth);
    return async(route,body)=>{const r=await send(route,body), raw=await r.text();let value;try{value=JSON.parse(raw);}catch{value=raw;}return {status:r.status,value};};
}
try{
    if(kind==='stock'){
        execFileSync('tar',['-xf','-','-C',scratch],{input:execFileSync('git',['archive',commit],{cwd:source,maxBuffer:128*1024*1024})});
        execFileSync('cp',['-a','--reflink=auto',path.join(source,'node_modules'),path.join(scratch,'node_modules')]);
    }else{fs.copyFileSync(binary,installed);assert.equal(digest(fs.readFileSync(installed)),binaryDigest);}
    fs.writeFileSync(config,'enableUserAccounts: true\nskipContentCheck: false\nextensions:\n  enabled: false\n  autoUpdate: false\n');
    let post=await start(kind);
    const settings=path.join(user,'settings.json'), backups=path.join(user,'backups'),held=path.join(scratch,'held-backups');
    assert.equal(fs.realpathSync(user),user);
    assert.ok(fs.lstatSync(settings).isFile() && fs.lstatSync(backups).isDirectory());
    const original=fs.readFileSync(settings), originalSettings=JSON.parse(original);
    // Preserve pre-existing snapshot bytes without confusing them with retry-created snapshots.
    const snapshots=(dir)=>Object.fromEntries(fs.readdirSync(dir).sort().filter(n=>n.startsWith('settings_default-user_')).map(n=>[n,digest(fs.readFileSync(path.join(dir,n)))]));
    const oldSnapshots=snapshots(backups), marker='Maintenance · 月', modified={...originalSettings,username:marker};
    assert.notEqual(originalSettings.username,marker);
    const observed={};
    const readLive=async()=>{const res=await post('/api/settings/get',{});assert.equal(res.status,200);return JSON.parse(res.value.settings);};
    assert.deepEqual(await readLive(),originalSettings);
    const disk=()=>JSON.parse(fs.readFileSync(settings));
    const responseShape=r=>typeof r.value==='object'&&r.value!==null
        ? {status:r.status,result:r.value.result??null,code:r.value.code??null,syscall:r.value.syscall??null,keys:Object.keys(r.value).sort()}
        : {status:r.status,text:r.value};
    fs.renameSync(backups,held);
    // Only the synthetic backup location is temporarily unusable. Neither live settings nor
    // the saved backup directory changes identity. A regular sentinel works even when run as root.
    const sentinel='temporarily held for synthetic maintenance\n';
    try{
        fs.writeFileSync(backups,sentinel,{flag:'wx'});
        assert.equal(fs.readFileSync(backups,'utf8'),sentinel);
        const failed=await post('/api/settings/save',modified);
        assert.notDeepEqual(failed,{status:200,value:{result:'ok'}},'first-save backup issue was not surfaced');
        assert.deepEqual(disk(),modified);assert.deepEqual(await readLive(),modified);
        assert.deepEqual(snapshots(held),oldSnapshots);assert.equal(fs.readFileSync(backups,'utf8'),sentinel);
        observed.first={response:responseShape(failed),liveOnDisk:true,liveInAPI:true,heldSnapshotsUnchanged:true};
    }finally{
        if(fs.existsSync(backups)){assert.ok(fs.lstatSync(backups).isFile());assert.equal(fs.readFileSync(backups,'utf8'),sentinel);fs.unlinkSync(backups);}
        fs.renameSync(held,backups);
    }
    const retry=await post('/api/settings/save',modified);
    assert.deepEqual(retry,{status:200,value:{result:'ok'}});
    assert.deepEqual(disk(),modified);assert.deepEqual(await readLive(),modified);
    const savedDigest=digest(fs.readFileSync(settings));
    observed.retry={response:responseShape(retry),containsCurrentSnapshot:Object.values(snapshots(backups)).includes(savedDigest)};
    // Do not assume immediate backup on retry: throttling is independent of durable preferences.
    // Wait past filename's whole-second precision so restart cannot overwrite a same-second snapshot.
    await sleep(1100);await stop(true);post=await start(kind);
    assert.deepEqual(await readLive(),modified);assert.deepEqual(disk(),modified);
    const after=snapshots(backups);for(const [key,hash] of Object.entries(oldSnapshots))assert.equal(after[key],hash);
    observed.restart={liveOnDisk:true,liveInAPI:true,containsCurrentSnapshot:Object.values(after).includes(savedDigest),originalSnapshotsIntact:true};
    await stop(true);
    const proof={upstream:commit,subject:kind==='go'?expected:commit,...(binaryDigest?{binaryDigest}:{}),observed};
    fs.writeFileSync(output,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
    if(kind==='go'&&process.argv[7]){const reference=JSON.parse(fs.readFileSync(process.argv[7]));assert.equal(reference.upstream,commit);assert.equal(reference.subject,commit);const stockError=reference.observed.first.response, goError=observed.first.response;
        assert.deepEqual(stockError.keys,['code','errno','path','syscall']);
        // Go intentionally omits the original machine's path and platform-specific errno.
        // Compare every other observed semantic, including absence of result:ok.
        assert.deepEqual(goError.keys,['code','syscall'],'safe backup warning keys');
        const normalized=structuredClone(reference.observed);
        normalized.first.response.keys=['code','syscall'];
        assert.deepEqual(observed,normalized,'stock vs Go recovery contract');}
}finally{await stop();fs.rmSync(scratch,{recursive:true,force:true});}
