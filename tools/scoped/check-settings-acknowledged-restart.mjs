// Linux process-stop contract only; does not simulate host power loss.
// Usage: node check-settings-acknowledged-restart.mjs STOCK NEW_REPORT PACKAGED_GO GO_SHA
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

const [sourceArg,output,binArg,expected]=process.argv.slice(2);

assert.equal(process.platform,'linux');assert.match(expected,/^[0-9a-f]{40}$/);assert.ok(!fs.existsSync(output));
const source=fs.realpathSync(sourceArg),binary=fs.realpathSync(binArg),digest=b=>createHash('sha256').update(b).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:source,encoding:'utf8'}).trim();
const version='1.19.1',commit='82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
assert.equal(git('rev-parse','HEAD'),commit);assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(fs.readFileSync(path.join(source,'package.json'))).version,version);
assert.equal(digest(fs.readFileSync(path.join(source,'package-lock.json'))),'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
assert.equal(fs.realpathSync(path.join(source,'node_modules')),path.join(source,'node_modules'));
let binaryDigest;
{
  const build=execFileSync('go',['version','-m',binary],{encoding:'utf8'});assert.ok(build.includes('vcs.revision='+expected+'\n')&&build.includes('vcs.modified=false'));
  binaryDigest=digest(fs.readFileSync(binary));
}
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'settings-acknowledged-restart-')),data=path.join(scratch,'data'),config=path.join(scratch,'config.yaml');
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
    execFileSync('tar',['-xf','-','-C',scratch],{input:execFileSync('git',['archive',commit],{cwd:source,maxBuffer:128*1024*1024})});
    execFileSync('cp',['-a','--reflink=auto',path.join(source,'node_modules'),path.join(scratch,'node_modules')]);
    fs.copyFileSync(binary,installed);assert.equal(digest(fs.readFileSync(installed)),binaryDigest);
    fs.writeFileSync(config,'enableUserAccounts: true\nskipContentCheck: false\nextensions:\n  enabled: false\n  autoUpdate: false\n');
    const post=await start('go'),settings=path.join(user,'settings.json');
    const read=async api=>{const r=await api('/api/settings/get',{});assert.equal(r.status,200);return JSON.parse(r.value.settings);};
    const original=await read(post), marker='Cold restart · 星';
    assert.notEqual(original.username,marker);
    const modified={...original,username:marker};
    const ack=await post('/api/settings/save',modified);
    assert.deepEqual(ack,{status:200,value:{result:'ok'}});
    // No sleep, disk read, retry, or second request after the acknowledgement.
    assert.ok(child.kill('SIGKILL'));
    const end=await exited;assert.deepEqual(end,[null,'SIGKILL']);child=null;
    const saved=fs.readFileSync(settings);
    assert.deepEqual(JSON.parse(saved),modified);
    const stock=await start('stock');assert.deepEqual(await read(stock),modified);
    assert.deepEqual(fs.readFileSync(settings),saved);
    await stop(true);
    fs.writeFileSync(output,JSON.stringify({upstream:commit,go:expected,binaryDigest,ack,goExit:end,
        settingsSha256:digest(saved),stockColdReadMatches:true},null,2)+'\n',{flag:'wx'});
}finally{await stop();fs.rmSync(scratch,{recursive:true,force:true});}
