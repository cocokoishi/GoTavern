// Ordinary, local-only stock Node capture; no invalid inputs or provider calls.
// Usage: node tools/scoped/record-reasoning-recreate.mjs SOURCE NEW_OUTPUT_FILE VERSION
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [checkout, outFile, expectedVersion] = process.argv.slice(2);
if (!checkout || !outFile || process.argv.length !== 5) throw Error('expected source and output');
const source = realpathSync(checkout);
const version = JSON.parse(readFileSync(path.join(source, 'package.json'))).version;
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: source, encoding:'utf8'}).trim();
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
if (version !== expectedVersion || existsSync(outFile)) throw Error('wrong version or output exists');
const output=path.resolve(outFile);
const locks={'1.19.0':'5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888','1.19.1':'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'};
if(createHash('sha256').update(readFileSync(path.join(source,'package-lock.json'))).digest('hex')!==locks[version])throw Error('wrong package lock');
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
    const name='Quiet reasoning 夜', ref={apiId:'reasoning',name};
    const user=path.join(data,'default-user');
    writeFileSync(path.join(user,'settings.json'),'{}');
    const file=path.join(user,'reasoning',name+'.json');
    const post=async(route,body)=>{
        const r=await fetch(base+route,{method:'POST',headers,body:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(10000)});
        if(r.status!==200)throw Error(route+' returned '+r.status);
        return r.text();
    };
    const v1={name,prefix:'First: ',suffix:' ✓'}, v2={name,prefix:'第二行：',suffix:'\nDone.'};
    const tape=[];
    for(const [route,body,want] of [['before',{},null],['save',{...ref,preset:v1},v1],['delete',ref,null],['save',{...ref,preset:v2},v2]]){
        const reply=route==='before'?null:await post('/api/presets/'+route,body);
        const catalog=JSON.parse(await post('/api/settings/get',{})).reasoning;
        if(!Array.isArray(catalog))throw Error('missing reasoning catalog');
        const listed=catalog.filter(p=>p.name===name);
        const bytes=existsSync(file)?readFileSync(file,'utf8'):null;
        if(JSON.stringify(listed)!==JSON.stringify(want?[want]:[]) || (bytes===null)!==(want===null) || (bytes!==null&&JSON.stringify(JSON.parse(bytes))!==JSON.stringify(want))) throw Error('unexpected stock preset state');
        tape.push({route,body,reply,listed,bytes});
    }
    writeFileSync(output,JSON.stringify({baseline:{version,commit},name,tape},null,2)+'\n',{flag:'wx'});
} finally {
    if(child.exitCode===null) child.kill('SIGINT');
    const timer=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(timer);rmSync(dir,{recursive:true,force:true});}
}
