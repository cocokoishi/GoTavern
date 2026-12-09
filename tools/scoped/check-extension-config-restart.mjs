// Only local metadata is staged: no extension JS, plugin, provider, remote or browser is invoked.
// Linux restarts with one synthetic profile, one config and one data directory per run.
// Usage: node check-extension-config-restart.mjs STOCK NEW_OUTPUT 1.19.1|go [BINARY EXPECTED_GO_COMMIT]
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
let binaryDigest,raceEnabled;
if(kind==='go'){
  const build=execFileSync('go',['version','-m',binary],{encoding:'utf8'});assert.ok(build.includes('vcs.revision='+expected+'\n')&&build.includes('vcs.modified=false'));
  binaryDigest=digest(fs.readFileSync(binary));raceEnabled=build.includes('\tbuild\t-race=true\n');
}
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'extension-config-boot-')),data=path.join(scratch,'data'),config=path.join(scratch,'config.yaml');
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
    return {post:async(route,body)=>{const r=await send(route,body);const raw=await r.text();assert.equal(r.status,200,route+' '+raw);return JSON.parse(raw);},
        get:route=>fetch(origin+route,{headers:{Cookie:headers.Cookie},signal:AbortSignal.timeout(10000)})};
}
try{
    if(kind==='stock'){
        execFileSync('tar',['-xf','-','-C',scratch],{input:execFileSync('git',['archive',commit],{cwd:source,maxBuffer:128*1024*1024})});
        execFileSync('cp',['-a','--reflink=auto',path.join(source,'node_modules'),path.join(scratch,'node_modules')]);
    }else{fs.copyFileSync(binary,installed);assert.equal(digest(fs.readFileSync(installed)),binaryDigest);}
    const id='third-party/local-tea', prefs={disabledExtensions:[id],localTea:{labels:['安静','晚点'],color:'green'}};
    const manifest=JSON.stringify({display_name:'Local Tea',version:'1.0.0',author:'Synthetic',loading_order:2,requires:[],optional:[]})+'\n';
    const folder=path.join(user,'extensions','local-tea'), manifestPath=path.join(folder,'manifest.json');
    const configFor=enabled=>fs.writeFileSync(config,'enableUserAccounts: true\nskipContentCheck: true\nextensions:\n  enabled: '+enabled+'\n  autoUpdate: false\n');
    const profile={username:'茶 Visitor',extension_settings:prefs};const phases=[];
    function preserved(){assert.equal(fs.readFileSync(manifestPath,'utf8'),manifest);}
    async function observe(label,api,configEnabled){
        const settings=await api.post('/api/settings/get',{}), userSettings=JSON.parse(settings.settings);
        assert.equal(settings.enable_extensions,configEnabled);assert.equal(settings.enable_extensions_auto_update,false);
        assert.equal(userSettings.username,profile.username);assert.deepEqual(userSettings.extension_settings,profile.extension_settings);
        const discovery=await api.get('/api/extensions/discover');
        let matching=null;
        if(configEnabled){
            assert.equal(discovery.status,200);
            matching=(await discovery.json()).filter(item=>item.name===id);
            assert.deepEqual(matching,[{type:'local',name:id}]);
        }else{assert.equal(discovery.status,404);assert.equal(await discovery.text(),'Not Found');}
        const staticManifest=await api.get('/scripts/extensions/'+id+'/manifest.json');
        assert.equal(staticManifest.status,configEnabled?200:404);
        const raw=await staticManifest.text();if(configEnabled)assert.equal(raw,manifest);
        preserved();
        phases.push({label,enable:settings.enable_extensions,autoUpdate:settings.enable_extensions_auto_update,
            preferences:userSettings.extension_settings,username:userSettings.username,
            discoveryStatus:discovery.status,matching,manifestStatus:staticManifest.status,
            manifestBodyMatches:raw===manifest,manifestFileSHA256:digest(manifest)});
    }
    configFor(true);let api=await start(kind);
    fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(manifestPath,manifest);
    assert.deepEqual(await api.post('/api/settings/save',structuredClone(profile)),{result:'ok'});
    await observe('first boot: per-user disabled',api,true);await stop(true);
    configFor(false);api=await start(kind);await observe('second boot: globally disabled',api,false);
    profile.extension_settings={disabledExtensions:[],localTea:{labels:['午后'],color:'blue'}};
    assert.deepEqual(await api.post('/api/settings/save',structuredClone(profile)),{result:'ok'});
    await observe('preferences saved while globally disabled',api,false);await stop(true);
    configFor(true);api=await start(kind);await observe('third boot: global support restored',api,true);await stop(true);
    preserved();const result={baseline:{version,commit},phases};
    if(kind==='go'){
        const fixture=JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../tests/oracle/1.19.1/extension-config-restart.json',import.meta.url))));
        assert.deepEqual(result,fixture);result.subject={commit:expected,binarySHA256:binaryDigest,raceEnabled};result.cleanExits=3;
    }
    fs.writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
}finally{await stop();fs.rmSync(scratch,{recursive:true,force:true});}
