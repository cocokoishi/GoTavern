// Ordinary, local-only stock Node capture; no invalid inputs or provider calls.
// Usage: node tools/scoped/record-extension-metadata.mjs SOURCE OUTPUT_JSON
import { execFileSync, spawn } from 'node:child_process';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [checkout, output] = process.argv.slice(2);
if (!checkout || !output || process.argv.length !== 4) throw Error('expected source and output');
const source = realpathSync(checkout);
const version = JSON.parse(readFileSync(path.join(source, 'package.json'))).version;
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: source, encoding:'utf8'}).trim();
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const dependencies = path.join(source, 'node_modules');
if (!Object.hasOwn(pins, version) || pins[version] !== commit || !lstatSync(dependencies).isDirectory()
    || realpathSync(dependencies) !== dependencies) throw Error('wrong pin or dependencies are not physically installed');
execFileSync('git', ['diff', '--quiet', 'HEAD', '--'], { cwd: source });
const reserve = createServer(); reserve.listen(0,'127.0.0.1'); await once(reserve,'listening');
const port=reserve.address().port; await new Promise(r=>reserve.close(r));
const dir=mkdtempSync(path.join(os.tmpdir(),'gotavern-extension-metadata-'));
const config=path.join(dir,'config.yaml'), data=path.join(dir,'data');
writeFileSync(config,'enableUserAccounts: false\nskipContentCheck: true\n');
const args=['server.js','--configPath',config,'--dataRoot',data,'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--port',String(port),'--browserLaunchEnabled','false','--heartbeatInterval','0'];
const child=spawn(process.execPath,args,{cwd:source,stdio:'ignore'});
const done=once(child,'exit');
try {
    const base='http://127.0.0.1:'+port;
    let session;
    for(let i=0;i<300;i++){
        if(child.exitCode!==null) throw Error('stock server exited');
        try { session=await fetch(base+'/csrf-token',{signal:AbortSignal.timeout(2000)}); } catch {}
        if(session?.ok) break;
        await sleep(400);
    }
    if(!session?.ok) throw Error('stock server not ready');
    const token=(await session.json()).token;
    const cookie=session.headers.getSetCookie().map(c=>c.split(';',1)[0]).join('; ');
    const headers={'Content-Type':'application/json','X-CSRF-Token':token,Cookie:cookie};
    // Metadata only: no JavaScript, stylesheets, network URLs or installation requests.
    const id='third-party/local-metadata', user=path.join(data,'default-user');
    const manifest=JSON.stringify({display_name:'Local Metadata',author:'Fixture',version:'1.0.0',loading_order:5,requires:[],optional:[]},null,2);
    const folder=path.join(user,'extensions','local-metadata');
    const route='/api/extensions/discover', manifestURL='/scripts/extensions/'+id+'/manifest.json';
    const read=async (url,body)=>{
        const r=await fetch(base+url,{method:body===undefined?'GET':'POST',headers,body,redirect:'manual',signal:AbortSignal.timeout(10000)});
        if(r.status!==200) throw Error(url+' returned '+r.status);
        return {status:r.status,contentType:r.headers.get('content-type'),body:await r.text()};
    };
    const discover=async()=>{
        const r=await read(route), list=JSON.parse(r.body);
        return {status:r.status,contentType:r.contentType,matches:list.filter(item=>item.name===id)};
    };
    const before=await discover();
    mkdirSync(folder,{recursive:true});writeFileSync(path.join(folder,'manifest.json'),manifest);
    const found=await discover(), staticManifest=await read(manifestURL);
    const preference=async disabled=>{
        const request=JSON.stringify({extension_settings:{disabledExtensions:disabled}});
        const save=await read('/api/settings/save',request);
        const get=await read('/api/settings/get','{}');
        const stored=JSON.parse(JSON.parse(get.body).settings).extension_settings.disabledExtensions;
        if(JSON.stringify(stored)!==JSON.stringify(disabled))throw Error('preference not retained');
        return {request,save,read:{status:get.status,contentType:get.contentType,disabledExtensions:stored},discovery:await discover()};
    };
    const off=await preference([id]), on=await preference([]);
    if(before.matches.length!==0||found.matches.length!==1||found.matches[0].type!=='local'||staticManifest.body!==manifest||JSON.stringify(off.discovery)!==JSON.stringify(found)||JSON.stringify(on.discovery)!==JSON.stringify(found)) throw Error('unexpected local metadata behavior');
    const evidence={schemaVersion:1,baseline:{version,commit},id,manifest,before,found,staticManifest,off,on};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(evidence,null,2)+'\n');
} finally {
    if(child.exitCode===null) child.kill('SIGINT');
    const timer=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(timer);rmSync(dir,{recursive:true,force:true});}
}
