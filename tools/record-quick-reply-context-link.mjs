// Stock quick-reply context links across target removal/recreation. No button or message execution.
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
const temp = await fs.mkdtemp(path.join(os.tmpdir(),'qr-link-'));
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
    const parent='Travel notes',target='Cafe choices';
    const template=(name,qrList)=>({version:2,name,disableSend:true,qrList,idIndex:qrList.length});
    const owner=template(parent,[{id:1,label:'Menu',message:'Choose a drink:',contextList:[{set:target,isChained:true}]}]);
    const first=template(target,[{id:1,label:'Coffee',message:'Coffee please.'}]);
    const replacement=template(target,[{id:1,label:'Tea',message:'红茶，谢谢。'}]);
    const operations=[['save',first],['save',owner],['delete',{name:target}],['save',replacement]];
    const steps=[];
    for(const [index,[action,body]] of operations.entries()){
        const res=await post('/api/quick-replies/'+action,body),reply=await res.text();assert.equal(res.status,200);assert.equal(reply,'OK');
        const listing=await post('/api/settings/get',{});assert.equal(listing.status,200);
        const state=(await listing.json()).quickReplyPresets.filter(x=>x.name===parent||x.name===target);
        assert.deepEqual(state,[[first],[first,owner],[owner],[replacement,owner]][index]);
        const disk={};
        for(const name of [parent,target]){
            try{const b=await fs.readFile(path.join(data,'default-user','QuickReplies',name+'.json'));
                assert.deepEqual(JSON.parse(b),state.find(x=>x.name===name));disk[name]=createHash('sha256').update(b).digest('hex');}
            catch(e){if(e.code!=='ENOENT')throw e;disk[name]=null;}
        }
        steps.push({action,body,reply,catalog:state,disk});
    }
    assert.equal(steps[1].disk[parent],steps[2].disk[parent]); assert.equal(steps[2].disk[parent],steps[3].disk[parent]);
    assert.equal(steps[2].disk[target],null);assert.notEqual(steps[0].disk[target],steps[3].disk[target]);
    await fs.writeFile(output,JSON.stringify({baseline:{version,commit:pin},parent,target,steps},null,2)+'\n',{flag:'wx'});
} finally {
    if(child?.pid && child.exitCode===null && child.signalCode===null){const done=once(child,'exit');child.kill('SIGINT');const t=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(t);}}
    await fs.rm(temp,{recursive:true,force:true});
}
