// Ordinary, local-only stock Node capture; no invalid inputs or provider calls.
// Usage: node tools/scoped/record-presets-ordinary.mjs SOURCE OUTPUT_JSON
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const dir=mkdtempSync(path.join(os.tmpdir(),'gotavern-ordinary-preset-'));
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
    const name='Afternoon Tea', ref={apiId:'openai',name};
    const input=JSON.stringify({...ref,preset:{temperature:0.72,marker:'茶 ☕',custom:{labels:['calm','quiet']}}});
    const user=path.join(data,'default-user');
    writeFileSync(path.join(user,'settings.json'),'{}');
    const file=path.join(user,'OpenAI Settings',name+'.json');
    const post=async(route,body,h=headers)=>{
        const r=await fetch(base+route,{method:'POST',headers:h,body,redirect:'manual',signal:AbortSignal.timeout(10000)});
        const raw=await r.text();
        if(r.status!==200) throw Error(route+' returned '+r.status);
        return {status:r.status,contentType:r.headers.get('content-type'),body:raw};
    };
    // Settings/get is how the original UI lists presets and reads their contents.
    // Keep only the specified entry; bundled defaults and unrelated settings are not asserted.
    const entry=async h=>{
        const r=await post('/api/settings/get','{}',h), catalog=JSON.parse(r.body);
        const names=catalog.openai_setting_names, contents=catalog.openai_settings;
        if(!Array.isArray(names)||!Array.isArray(contents)||names.length!==contents.length) throw Error('invalid preset catalog');
        const matches=names.flatMap((label,i)=>label===name?[contents[i]]:[]);
        return {status:r.status,contentType:r.contentType,matches};
    };
    const before=await entry(headers);
    const save=await post('/api/presets/save',input);
    const bytes=readFileSync(file), listed=await entry(headers);
    const fresh=await fetch(base+'/csrf-token',{signal:AbortSignal.timeout(10000)});
    if(!fresh.ok) throw Error('could not reopen session');
    const freshHeaders={...headers,'X-CSRF-Token':(await fresh.json()).token,Cookie:fresh.headers.getSetCookie().map(c=>c.split(';',1)[0]).join('; ')};
    const reopened=await entry(freshHeaders);
    const remove=await post('/api/presets/delete',JSON.stringify(ref),freshHeaders);
    const after=await entry(freshHeaders);
    if(before.matches.length||after.matches.length||existsSync(file)||listed.matches.length!==1||JSON.stringify(listed)!==JSON.stringify(reopened)) throw Error('preset lifecycle incomplete');
    const evidence={schemaVersion:1,baseline:{version,commit},name,requests:{save:input,remove:JSON.stringify(ref)},before,save,listed,reopened,remove,after,
        disk:{utf8:bytes.toString('utf8'),sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,existsAfterDelete:existsSync(file)}};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(evidence,null,2)+'\n');
} finally {
    if(child.exitCode===null) child.kill('SIGINT');
    const timer=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(timer);rmSync(dir,{recursive:true,force:true});}
}
