// Backend persistence of theme selection; this does not render the UI.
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
const temp = await fs.mkdtemp(path.join(os.tmpdir(),'theme-lifecycle-'));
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
    await fs.writeFile(path.join(data,'default-user','settings.json'),'{}');
    const steps=[];
    const a={name:'Tea Paper',blur_strength:2}, b={name:'Quiet Night',blur_strength:9};
    const configFor=theme=>({power_user:{theme},extension_settings:{sample:{keep:true}}});
    const run=[
        ['themes/save',a],['themes/save',b],['settings/save',configFor(a.name)],
        ['settings/save',configFor(b.name)],['themes/delete',{name:a.name}],
        ['settings/save',configFor('Default (Dark) 1.7.1')],
    ];
    for(const [route,body] of run) {
        const res=await post('/api/'+route,body);
        assert.equal(res.status,200); const reply=await res.text();
        const get=await post('/api/settings/get',{});assert.equal(get.status,200);
        const cat=await get.json(), raw=await fs.readFile(path.join(data,'default-user','settings.json'),'utf8');
        assert.equal(cat.settings,raw);
        const themes=cat.themes.filter(x=>[a.name,b.name].includes(x.name)).sort((a,b)=>a.name.localeCompare(b.name,'en'));
        const disk={};
        for(const {name} of [a,b]){
            try{disk[name]=await fs.readFile(path.join(data,'default-user','themes',name+'.json'),'utf8');}
            catch(e){if(e.code!=='ENOENT')throw e;disk[name]=null;}
        }
        steps.push({route,body,reply,settings:raw,themes,disk});
    }
    assert.deepEqual(steps.map(s=>JSON.parse(s.settings).power_user?.theme??null),[null,null,a.name,b.name,b.name,'Default (Dark) 1.7.1']);
    assert.deepEqual(steps[3].themes,[b,a]);assert.deepEqual(steps[4].themes,[b]);assert.equal(steps[4].disk[a.name],null);
    assert.equal(steps[3].disk[b.name],steps[5].disk[b.name]);
    await fs.writeFile(output,JSON.stringify({baseline:{version,commit:pin},steps},null,2)+'\n',{flag:'wx'});
} finally {
    if(child?.pid && child.exitCode===null && child.signalCode===null){const done=once(child,'exit');child.kill('SIGINT');const t=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(t);}}
    await fs.rm(temp,{recursive:true,force:true});
}
