import http from 'node:http';
import { gunzipSync } from 'node:zlib';
// Ordinary, local-only stock Node capture; no invalid inputs or provider calls.
// Usage: node tools/scoped/record-compression-ordinary.mjs SOURCE OUTPUT_JSON
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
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
const dir=mkdtempSync(path.join(os.tmpdir(),'gotavern-ordinary-gzip-'));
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
    // Raw http (not fetch): the client must not transparently decode gzip.
    const digest=b=>createHash('sha256').update(b).digest('hex');
    const settings=JSON.stringify({name:'Compression fixture',note:'ordinary '.repeat(256)});
    writeFileSync(path.join(data,'default-user','settings.json'),settings);
    async function measure(route,method,encoding){
        return new Promise((resolve,reject)=>{
            const req=http.request(base+route,{method,agent:false,headers:{...headers,'accept-encoding':encoding},signal:AbortSignal.timeout(10000)},res=>{
                const chunks=[];res.on('data',b=>chunks.push(b));res.on('error',reject);res.on('end',()=>{
                    try{
                        const wire=Buffer.concat(chunks), enc=res.headers['content-encoding']??null;
                        if(res.statusCode!==200 || enc!==(encoding==='gzip'?'gzip':null))throw Error('unexpected '+route+' '+res.statusCode+' '+enc);
                        const body=enc===null?wire:gunzipSync(wire);
                        const expected=route==='/script.js'?readFileSync(path.join(source,'public/script.js')):Buffer.from(settings);
                        const projection=route==='/script.js'?body:Buffer.from(JSON.parse(body.toString()).settings);
                        if(!projection.equals(expected))throw Error('incorrect decoded contents');
                        const vary=String(res.headers.vary).split(',').map(v=>v.trim().toLowerCase());
                        if(!vary.includes('accept-encoding'))throw Error('missing Vary: Accept-Encoding');
                        resolve({body,row:{status:res.statusCode,contentType:res.headers['content-type'],contentEncoding:enc,varyAcceptEncoding:true,projectionBytes:projection.length,projectionSHA256:digest(projection)}});
                    }catch(e){reject(e);}
                });
            });req.on('error',reject);req.end(method==='POST'?'{}':undefined);
        });
    }
    const observations={};
    for(const [key,route,method] of [['script','/script.js','GET'],['settings','/api/settings/get','POST']]){
        const identity=await measure(route,method,'identity'), gzip=await measure(route,method,'gzip');
        if(!identity.body.equals(gzip.body))throw Error(key+' changed when gzip was requested');
        observations[key]={identity:identity.row,gzip:gzip.row,sameDecodedBody:true};
    }
    const evidence={schemaVersion:1,baseline:{version,commit},settings,observations};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(evidence,null,2)+'\n');
} finally {
    if(child.exitCode===null) child.kill('SIGINT');
    const timer=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(timer);rmSync(dir,{recursive:true,force:true});}
}
