// Ordinary, local-only stock Node capture; no invalid inputs or provider calls.
// Usage: node tools/scoped/record-gallery-ordinary.mjs SOURCE OUTPUT_JSON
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
const dir=mkdtempSync(path.join(os.tmpdir(),'gotavern-ordinary-gallery-'));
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
    // A generated 1x1 RGB PNG. Only this file in the temporary user's gallery is created/deleted.
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQWHUJAAKiAaVF7u1IAAAAAElFTkSuQmCC','base64');
    const folder='GalleryFixture',name='Sky.png',uri='/user/images/'+folder+'/'+name;
    const listBody=JSON.stringify({folder,sortField:'name',sortOrder:'asc'});
    const uploadBody=JSON.stringify({format:'png',image:png.toString('base64'),filename:name,ch_name:folder});
    const deleteBody=JSON.stringify({path:uri});
    const post=async(route,body)=>{
        const r=await fetch(base+route,{method:'POST',headers,body,redirect:'manual',signal:AbortSignal.timeout(10000)});
        if(r.status!==200) throw Error(route+' returned '+r.status);
        return {status:r.status,contentType:r.headers.get('content-type'),body:await r.text()};
    };
    const before=await post('/api/images/list',listBody);
    const upload=await post('/api/images/upload',uploadBody);
    if(JSON.parse(upload.body).path!==uri) throw Error('unexpected stock image path');
    const listed=await post('/api/images/list',listBody);
    const get=await fetch(base+uri,{headers:{Cookie:cookie},redirect:'manual',signal:AbortSignal.timeout(10000)});
    const raw=Buffer.from(await get.arrayBuffer());
    const file=path.join(data,'default-user','user','images',folder,name);
    if(get.status!==200||!raw.equals(png)||!readFileSync(file).equals(png)) throw Error('gallery or persisted PNG bytes differ');
    const read={status:get.status,contentType:get.headers.get('content-type'),bytes:raw.length,sha256:createHash('sha256').update(raw).digest('hex')};
    const remove=await post('/api/images/delete',deleteBody);
    const after=await post('/api/images/list',listBody);
    if(JSON.parse(before.body).length||JSON.parse(after.body).length||JSON.stringify(JSON.parse(listed.body))!==JSON.stringify([name])||existsSync(file)) throw Error('gallery lifecycle incomplete');
    const evidence={schemaVersion:1,baseline:{version,commit},uri,requests:{list:listBody,upload:uploadBody,remove:deleteBody},before,upload,listed,read,remove,after,disk:{equalsUploaded:true,existsAfterDelete:false}};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(evidence,null,2)+'\n');
} finally {
    if(child.exitCode===null) child.kill('SIGINT');
    const timer=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(timer);rmSync(dir,{recursive:true,force:true});}
}
