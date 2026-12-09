// Run only AFTER copiedStock.noNpmDependencies has been recorded, Go has
// exited and locked native Windows ARM64 dependencies have been staged in this
// disposable installation. This helper neither downloads nor installs anything.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {offlineStockConfig} from './prepare-windows-stock-copy.mjs';
const pin='82b64a45c34facbc98ff4b9f33c067d3ccab6a17', lock='a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877';
const goMarker='ARM64 原版设置 ✓',nodeMarker='Node 回接 ✓',digest=b=>createHash('sha256').update(b).digest('hex');
export function validateReceipt(r,candidate){
    assert.match(candidate,/^[a-f0-9]{40}$/);assert.equal(r?.commit,candidate);
    assert.equal(r.platform,'native Windows ARM64');assert.equal(r.hostArchitecture,'Arm64');assert.equal(r.processArchitecture,'Arm64');
    const c=r.copiedStock;assert.equal(c?.upstream.commit,pin);assert.equal(c.upstream.version,'1.19.1');
    for(const k of ['allTrackedFilesUntouched','stockLauncherUntouched','noNpmDependencies'])assert.equal(c[k],true,k);
    assert.equal(c.checks.unicodeSettingsServedAndOnDisk,true);assert.match(c.configSHA256,/^[a-f0-9]{64}$/);assert.match(r.binarySha256,/^[a-f0-9]{64}$/);
    return c;
}
export function checkVersion(v,revision){assert.equal(v.pkgVersion,'1.19.1');assert.equal(v.gitRevision,revision);assert.ok(pin.startsWith(revision)&&revision.length>=7);}
export async function settingsRoundtrip(request,mode){
    const token=await request('GET','/csrf-token');assert.ok(token.token);
    const get=async()=>JSON.parse((await request('POST','/api/settings/get',{},token.token)).settings);
    const s=await get();assert.equal(s.goTavernArmSmokeMarker,goMarker);
    if(mode==='readback'){assert.equal(s.goTavernNodeHandbackMarker,nodeMarker);return;}
    assert.equal(mode,'save');assert.equal(s.goTavernNodeHandbackMarker,undefined,'expected first Node handback');
    s.goTavernNodeHandbackMarker=nodeMarker;
    assert.equal((await request('POST','/api/settings/save',s,token.token)).result,'ok');
    assert.equal((await get()).goTavernNodeHandbackMarker,nodeMarker);
}
async function freePort(){const s=net.createServer();await new Promise((ok,no)=>s.once('error',no).listen(0,'127.0.0.1',ok));const port=s.address().port;await new Promise((ok,no)=>s.close(e=>e?no(e):ok()));return port;}
export async function runStockSettingsLeg(root,revision,mode){
    const port=await freePort();const env={...process.env};for(const k of Object.keys(env))if(/^(NODE_OPTIONS|NODE_PATH|HTTPS?_PROXY|ALL_PROXY|NODE_USE_ENV_PROXY)$/i.test(k))delete env[k];
    const child=spawn(process.execPath,['server.js','--port',String(port),'--configPath',path.join(root,'config.yaml'),'--dataRoot',path.join(root,'data'),'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0'],{cwd:root,env,stdio:['ignore','pipe','pipe'],windowsHide:true});
    let tail='',ended=false;for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{tail=(tail+b).slice(-2400);});
    const closed=new Promise(resolve=>{child.once('error',e=>{tail+=e.message;});child.once('close',(code,signal)=>{ended=true;resolve({code,signal});});});
    const cookies=new Map();
    async function request(method,route,payload,csrf){
        const response=await fetch('http://127.0.0.1:'+port+route,{method,redirect:'error',signal:AbortSignal.timeout(4000),headers:{...(payload?{'Content-Type':'application/json'}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...(cookies.size?{Cookie:[...cookies.values()].join('; ')}:{})},body:payload===undefined?undefined:JSON.stringify(payload)});
        for(const c of response.headers.getSetCookie()){const pair=c.split(';')[0];cookies.set(pair.split('=')[0],pair);}
        assert.equal(response.status,200,route);return response.json();
    }
    try{
        const deadline=Date.now()+60000;let version;
        while(Date.now()<deadline&&!ended){try{version=await request('GET','/version');break;}catch(e){if(e.cause?.code!=='ECONNREFUSED')throw e;await delay(150);}}
        assert.ok(version&&!ended,'Node did not become ready: '+tail);checkVersion(version,revision);
        await settingsRoundtrip(request,mode);
    }finally{
        if(!ended){child.kill('SIGKILL');let timeout;try{await Promise.race([closed,new Promise((_,no)=>{timeout=setTimeout(()=>no(Error('could not confirm process cleanup')),10000);})]);}finally{clearTimeout(timeout);}}
    }
}
export async function run(rootArg,receipt,candidate){
    assert.equal(process.platform,'win32');assert.equal(process.arch,'arm64');
    const c=validateReceipt(receipt,candidate),root=await fs.realpath(rootArg);
    const parent=path.dirname(root);assert.equal(path.dirname(parent).toLowerCase(),(await fs.realpath(os.tmpdir())).toLowerCase());
    assert.match(path.basename(parent),/^GoTavern 茶室 ARM64 [a-f0-9]{32}$/);assert.equal(path.basename(root),'SillyTavern 原版');
    const read=n=>fs.readFile(path.join(root,n)),git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
    const clean=()=>assert.equal(git('status','--porcelain','--untracked-files=no'),'');
    clean();assert.equal(git('rev-parse','HEAD'),pin);
    const revision=git('rev-parse','--short','HEAD');
    const unchanged=async()=>{assert.equal(digest(await read('package-lock.json')),lock);assert.equal(digest(await read('gotavern.exe')),receipt.binarySha256);assert.equal(digest(await read('config.yaml')),c.configSHA256);assert.equal((await read('config.yaml')).toString(),offlineStockConfig((await read('default/config.yaml')).toString()));clean();};
    await unchanged();assert.ok((await fs.lstat(path.join(root,'node_modules'))).isDirectory(),'expected physically installed native dependencies');
    const settings=async()=>JSON.parse(await read('data/default-user/settings.json'));
    assert.equal((await settings()).goTavernArmSmokeMarker,goMarker);await runStockSettingsLeg(root,revision,'save');
    assert.equal((await settings()).goTavernNodeHandbackMarker,nodeMarker);await runStockSettingsLeg(root,revision,'readback');await unchanged();
    return {candidate,upstream:pin,platform:process.platform,arch:process.arch,node:process.version,goMarkerReadByNode:true,nodeMarkerReopened:true,stockTrackedFilesUnchanged:true,stopMode:'disposable process cleanup; no graceful-stop assertion'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){const [root,receipt,candidate,...extra]=process.argv.slice(2);assert.equal(extra.length,0);console.log(JSON.stringify(await run(root,JSON.parse(await fs.readFile(receipt)),candidate)));}
