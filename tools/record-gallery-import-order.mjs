// Stock HTTP gallery chronology after importing several images stamped within one millisecond.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { awaitStockCsrf } from './lib/stock-csrf-readiness.mjs';
const [source, outFile, expected] = process.argv.slice(2);
const pin = execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const version = ({'06bde939fb1e9c4c8d8641d810f0a916b5bce127':'1.19.0','82b64a45c34facbc98ff4b9f33c067d3ccab6a17':'1.19.1'})[pin];
assert.ok(version); assert.equal(version,expected);
const output=path.resolve(outFile);
assert.equal(JSON.parse(await fs.readFile(path.join(source,'package.json'))).version,version);
assert.equal(await fs.realpath(path.join(source,'node_modules')),path.join(await fs.realpath(source),'node_modules'));
execFileSync('git',['-C',source,'diff','--quiet','HEAD','--']);
const locks={'1.19.0':'5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888','1.19.1':'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'};
assert.equal(createHash('sha256').update(await fs.readFile(path.join(source,'package-lock.json'))).digest('hex'),locks[version]);
const temp = await fs.mkdtemp(path.join(os.tmpdir(),'gallery-order-'));
let child;
try {
    const listener=net.createServer();
    listener.listen(0,'127.0.0.1'); await once(listener,'listening');
    const port=listener.address().port;
    await new Promise(resolve=>listener.close(resolve));
    const data=path.join(temp,'data'), config=path.join(temp,'config.yaml');
    await fs.writeFile(config,'enableUserAccounts: false\nskipContentCheck: true\n');
    child=spawn(process.execPath,['server.js','--configPath',config,'--dataRoot',data,'--listen','false','--listenAddressIPv4','127.0.0.1','--enableIPv4','true','--enableIPv6','false','--port',String(port),'--browserLaunchEnabled','false','--heartbeatInterval','0'],{cwd:source,stdio:['ignore','pipe','pipe']});
    let log=''; for (const stream of [child.stdout,child.stderr]) stream.on('data',b=>{log=(log+b).slice(-5000);});
    const origin='http://127.0.0.1:'+port;
    const csrf=await awaitStockCsrf({child,origin,tail:()=>log});
    const cookie=csrf.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
    const {token}=await csrf.json();
    const post=(route,body)=>fetch(origin+route,{method:'POST',redirect:'error',headers:{Cookie:cookie,'X-CSRF-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
    const actualVersion=await (await fetch(origin+'/version')).json();assert.equal(actualVersion.pkgVersion,version);
    const folder='Afternoon album';
    const album=path.join(data,'default-user','user','images',folder);
    await fs.mkdir(album,{recursive:true});
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQWHUJAAKiAaVF7u1IAAAAAElFTkSuQmCC','base64');
    const files=[['Amber.png',800],['Cedar.png',100],['Blue.png',400]];
    for(const [name,micros] of files){const file=path.join(album,name);await fs.writeFile(file,png);const t=1700000000+micros/1e6;await fs.utimes(file,t,t);}
    const steps=[];
    for(const phase of ['imported','touched','equal-times']){
        const moved=phase==='touched';
        if(phase==='equal-times'){const t=1700000000+500/1e6;for(const [name] of files)await fs.utimes(path.join(album,name),t,t);}
        if(moved){const t=1700000000+950/1e6;await fs.utimes(path.join(album,'Cedar.png'),t,t);}
        for(const sort of [{},{sortField:'date',sortOrder:'desc'},{sortField:'name',sortOrder:'asc'}]){
            const body={folder,...sort};
            const res=await post('/api/images/list',body);
            assert.equal(res.status,200);const list=await res.json();
            const chronological=phase==='equal-times'?['Amber.png','Blue.png','Cedar.png']:moved?['Blue.png','Amber.png','Cedar.png']:['Cedar.png','Blue.png','Amber.png'];
            assert.deepEqual(list,sort.sortField==='name'?['Amber.png','Blue.png','Cedar.png']:sort.sortOrder==='desc'?chronological.reverse():chronological);
            steps.push({phase,body,list});
        }
    }
    for(const [name] of files)assert.deepEqual(await fs.readFile(path.join(album,name)),png);
    await fs.writeFile(output,JSON.stringify({baseline:{version,commit:pin},folder,png:png.toString('base64'),files,steps},null,2)+'\n',{flag:'wx'});
} finally {
    if(child?.pid && child.exitCode===null && child.signalCode===null){const done=once(child,'exit');child.kill('SIGINT');const t=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(t);}}
    await fs.rm(temp,{recursive:true,force:true});
}
