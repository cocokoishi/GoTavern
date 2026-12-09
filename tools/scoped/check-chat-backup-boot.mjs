// Linux normal shutdown/restart contract. One server at a time, synthetic data.
// Usage: node check-chat-backup-boot.mjs STOCK NEW_OUTPUT 1.19.1|go [BINARY EXPECTED_GO_COMMIT]
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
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
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'chat-backup-boot-')),data=path.join(scratch,'data'),config=path.join(scratch,'config.yaml');
const installed=path.join(scratch,'gotavern'),user=path.join(data,'default-user'),backups=path.join(user,'backups'),chatPath=path.join(user,'chats','Alice','day.jsonl');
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
    return async(route,body)=>{const r=await send(route,body);const raw=await r.text();assert.equal(r.status,200,route+' '+raw);return raw?JSON.parse(raw):null;};
}
try{
    if(kind==='stock'){
        execFileSync('tar',['-xf','-','-C',scratch],{input:execFileSync('git',['archive',commit],{cwd:source,maxBuffer:128*1024*1024})});
        execFileSync('cp',['-a','--reflink=auto',path.join(source,'node_modules'),path.join(scratch,'node_modules')]);
    }else{fs.copyFileSync(binary,installed);assert.equal(digest(fs.readFileSync(installed)),binaryDigest);}
    const samples=[];
    const messages=['disabled','leading','trailing','limited'];
    const records=mes=>[{user_name:'User',character_name:'Alice',chat_metadata:{note:'Synthetic tea chat'}},{name:'Alice',is_user:false,mes}];
    const bodies=Object.fromEntries(messages.map(m=>[m,records(m).map(o=>JSON.stringify(o)).join('\n')]));
    function snapshot(label,current,expected){
        const files=fs.readdirSync(backups).filter(n=>n.startsWith('chat_'));
        const content=files.map(name=>{assert.match(name,/^chat_alice_\d{8}-\d{6}\.jsonl$/);const bytes=fs.readFileSync(path.join(backups,name),'utf8');
            const found=messages.find(m=>bodies[m]===bytes);assert.ok(found,'unexpected backup bytes');return found;}).sort();
        assert.deepEqual(content,[...expected].sort(),label);
        assert.equal(fs.readFileSync(chatPath,'utf8'),bodies[current],label);
        assert.equal(fs.readFileSync(path.join(backups,'personal-note.txt'),'utf8'),'Synthetic keep file.\n');
        samples.push({label,chat:digest(bodies[current]),backups:content.map(m=>digest(bodies[m]))});
    }
    function configFor(enabled,limit,interval){
        fs.writeFileSync(config,'enableUserAccounts: true\nskipContentCheck: true\nbackups:\n  common:\n    numberOfBackups: '+limit+'\n  chat:\n    enabled: '+enabled+'\n    throttleInterval: '+interval+'\n    maxTotalBackups: -1\n');
    }
    configFor(false,3,60000);let post=await start(kind);
    fs.mkdirSync(path.dirname(chatPath),{recursive:true});fs.writeFileSync(path.join(backups,'personal-note.txt'),'Synthetic keep file.\n');
    const save=async m=>{const res=await post('/api/chats/save',{avatar_url:'Alice.png',file_name:'day',chat:records(m)});assert.deepEqual(res,{ok:true});};
    await save('disabled');await stop(true);snapshot('disabled after exit','disabled',[]);
    configFor(true,3,60000);post=await start(kind);snapshot('enabled before first save','disabled',[]);
    await save('leading');snapshot('first save writes immediately','leading',['leading']);
    // Backup filenames have second precision. Cross one wall second, well inside the 60s debounce.
    await sleep(1150);await save('trailing');snapshot('queued before exit','trailing',['leading']);
    await stop(true);snapshot('queued bytes flushed at exit','trailing',['leading','trailing']);
    configFor(true,1,0);post=await start(kind);snapshot('smaller limit before any new save','trailing',['leading','trailing']);
    const read=await post('/api/chats/get',{avatar_url:'Alice.png',file_name:'day'});assert.deepEqual(read,records('trailing'));
    await save('limited');await stop(true);snapshot('first new save applies new limit','limited',['limited']);
    const observed={baseline:{version,commit},samples};
    if(kind==='go'){
        const oracle=JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../tests/oracle/1.19.1/chat-backup-boot.json',import.meta.url))));
        assert.deepEqual(observed,oracle);observed.subject={commit:expected,binarySHA256:binaryDigest};observed.cleanExits=3;
    }
    fs.writeFileSync(output,JSON.stringify(observed,null,2)+'\n',{flag:'wx'});
}finally{await stop();fs.rmSync(scratch,{recursive:true,force:true});}
