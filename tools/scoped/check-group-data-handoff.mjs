// Diagnostic only: on Linux, run a clean stock checkout and an already-built Go binary serially in one disposable install.
// Usage: node check-group-data-handoff.mjs STOCK GOTAVERN EXPECTED_GO_COMMIT NEW_REPORT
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

const [sourceArg,binArg,expected,output]=process.argv.slice(2);
assert.equal(process.platform,'linux');assert.match(expected,/^[0-9a-f]{40}$/);assert.ok(!fs.existsSync(output));
const source=fs.realpathSync(sourceArg),binary=fs.realpathSync(binArg),digest=b=>createHash('sha256').update(b).digest('hex');
const git=(...args)=>execFileSync('git',args,{cwd:source,encoding:'utf8'}).trim();
const version='1.19.1',commit='82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
assert.equal(git('rev-parse','HEAD'),commit);assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(fs.readFileSync(path.join(source,'package.json'))).version,version);
assert.equal(digest(fs.readFileSync(path.join(source,'package-lock.json'))),'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
assert.equal(fs.realpathSync(path.join(source,'node_modules')),path.join(source,'node_modules'));
const build=execFileSync('go',['version','-m',binary],{encoding:'utf8'});assert.ok(build.includes('vcs.revision='+expected+'\n')&&build.includes('vcs.modified=false'));
const binaryDigest=digest(fs.readFileSync(binary));
const fixture=JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../tests/oracle/1.19.1/group-lifecycle.json',import.meta.url))));
assert.deepEqual(fixture.baseline,{version,commit});
const seed=JSON.parse(fixture.steps.find(s=>s.route==='/api/chats/group/save').request).chat;
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'group-data-handoff-')),data=path.join(scratch,'data'),config=path.join(scratch,'config.yaml');
const installed=path.join(scratch,'gotavern'),user=path.join(data,'default-user'),history=id=>path.join(user,'group chats',id+'.jsonl');
let child,exited;const phases=[];
async function stop(){
    if(!child)return;
    const proc=child; if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGTERM');
    const timer=AbortSignal.timeout(12000);
    try{await Promise.race([exited,new Promise((_,reject)=>timer.addEventListener('abort',()=>reject(Error('server shutdown timeout')),{once:true}))]);}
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
    phases.push({server:kind,routes:[]});return async(route,body)=>{const r=await send(route,body);const raw=await r.text();assert.equal(r.status,200,route+' '+raw);phases.at(-1).routes.push(route);return raw?JSON.parse(raw):null;};
}
try{
    // Only tracked stock content and physical dependencies enter this new tree.
    execFileSync('tar',['-xf','-','-C',scratch],{input:execFileSync('git',['archive',commit],{cwd:source,maxBuffer:128*1024*1024})});
    execFileSync('cp',['-a','--reflink=auto',path.join(source,'node_modules'),path.join(scratch,'node_modules')]);
    fs.copyFileSync(binary,installed);assert.equal(digest(fs.readFileSync(installed)),binaryDigest);
    const tok=path.join(path.dirname(binary),'src','tokenizers');assert.ok(fs.statSync(tok).isDirectory());
    // Official stock src/tokenizers are already in its archive.
    assert.ok(fs.statSync(path.join(scratch,'src','tokenizers')).isDirectory());
    fs.writeFileSync(config,'enableUserAccounts: true\nskipContentCheck: true\nbackups:\n  chat:\n    enabled: false\n');
    const morning=structuredClone(seed),evening=structuredClone(seed);
    morning[0].chat_metadata={title:'Morning 🌿',custom:{page:1}};evening[0].chat_metadata={title:'Evening 月',custom:{page:2}};
    morning[1].mes='Morning light.';evening[1].mes='夕方です。';
    let post=await start('stock');
    const group=await post('/api/groups/create',{name:'Tea Club',members:['Aya.png','Ren.png'],chat_id:'morning',chats:['morning','evening']});
    assert.match(group.id,/^\d+$/);group.extension_state={theme:'月',nested:{palette:['green','blue']}};
    const groupFile=path.join(user,'groups',group.id+'.json');
    await post('/api/groups/edit',group);for(const [id,chat] of [['morning',morning],['evening',evening]])await post('/api/chats/group/save',{id,chat});
    await stop();const firstBytes=fs.readFileSync(history('morning')),eveningBefore=digest(fs.readFileSync(history('evening')));
    post=await start('go');
    const readGroup=async()=>{const groups=await post('/api/groups/all',{});const g=groups.find(x=>x.id===group.id);assert.ok(g);return g;};
    const g=await readGroup();assert.equal(g.chat_id,'morning');assert.deepEqual(g.extension_state,group.extension_state);
    for(const [id,chat] of [['morning',morning],['evening',evening]])assert.deepEqual(await post('/api/chats/group/get',{id}),chat);
    await post('/api/groups/edit',{...group,chat_id:'evening'});
    evening.push({name:'User',is_user:true,mes:'好，明天见。',extra:{display_text:'明天见！'}});
    await post('/api/chats/group/save',{id:'evening',chat:evening});await stop();
    const editedGroup=fs.readFileSync(groupFile),editedEvening=fs.readFileSync(history('evening'));assert.notEqual(digest(editedEvening),eveningBefore);assert.deepEqual(fs.readFileSync(history('morning')),firstBytes);
    post=await start('stock');const reopened=await readGroup();assert.equal(reopened.chat_id,'evening');assert.deepEqual(reopened.chats,['morning','evening']);assert.deepEqual(reopened.members,group.members);assert.deepEqual(reopened.extension_state,group.extension_state);
    for(const [id,chat] of [['morning',morning],['evening',evening]])assert.deepEqual(await post('/api/chats/group/get',{id}),chat);
    await stop();assert.deepEqual(fs.readFileSync(history('morning')),firstBytes);assert.deepEqual(fs.readFileSync(history('evening')),editedEvening);assert.deepEqual(fs.readFileSync(groupFile),editedGroup);
    const report={scope:'synthetic loopback two-chat handoff; not a soak or browser test',stock:{version,commit},go:{commit:expected,binarySHA256:binaryDigest},phases,morningSHA256:digest(firstBytes),eveningBefore,eveningAfter:digest(editedEvening),groupAfter:digest(editedGroup)};
    fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log('Passed stock / Go / stock group handoff');
}finally{await stop();fs.rmSync(scratch,{recursive:true,force:true});}
