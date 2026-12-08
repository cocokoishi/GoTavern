// Call the genuine stock router functions in-process with synthetic inputs.
// No socket is needed, and the only store is created under mkdtemp below.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,out]=process.argv.slice(2);
if (!checkout || !out || process.argv.length!==4) throw Error('usage: node tools/record-secret-lifecycle.mjs <stock checkout> <output JSON>');
const root=realpathSync(checkout);
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD');
const version=new Map([['06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.0'],['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','1.19.1']]).get(commit);
assert.equal(JSON.parse(readFileSync(path.join(root,'package.json'))).version,version);
assert.ok(version);
assert.equal(realpathSync(path.join(root,'node_modules')),path.join(root,'node_modules'));
git('diff','--quiet','HEAD','--');
const noNetwork=()=>{throw Error('network is disabled in the synthetic store recorder');};
Socket.prototype.connect=noNetwork;
globalThis.fetch=noNetwork;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const scratch=mkdtempSync(path.join(tmpdir(),'stock-synthetic-secret-'));
try {
    const config=path.join(scratch,'config.yaml');
    writeFileSync(config,'allowKeysExposure: false\n');
    const fromStock=file=>import(pathToFileURL(path.join(root,file)).href);
    (await fromStock('src/util.js')).setConfigFilePath(config);
    const {router}=await fromStock('src/endpoints/secrets.js');
    const key='api_key_generic';
    const ids=[];
    const steps=[];
    const normalize=str=>ids.reduce((s,id,i)=>s.replaceAll(id,'$ID'+(i+1)),str);
    function record(route,request={}) {
        const layer=router.stack.find(l=>l.route?.path===route && l.route?.methods.post)?.route.stack;
        assert.equal(layer?.length,1,'revisit this recorder if upstream adds middleware');
        let status=200, payload;
        const req={user:{directories:{root:scratch}},body:request};
        const res={send(body){payload=body;return this;},sendStatus(code){status=code;payload=null;return this;},status(code){status=code;return this;}};
        layer[0].handle(req,res);
        if(route==='/write'){
            assert.match(payload.id,uuid);
            assert.ok(!ids.includes(payload.id));
            ids.push(payload.id);
        } else if(route==='/read') {
            assert.ok(Object.hasOwn(payload,key));
            payload=payload[key]; // other providers' key inventories are out of scope
            assert.ok(!JSON.stringify(payload).includes('NOT-A-CREDENTIAL'));
        }
        assert.equal(status,route==='/delete'?204:200);
        steps.push({route,request:JSON.parse(normalize(JSON.stringify(request))),status,
            observed:JSON.parse(normalize(JSON.stringify(payload))),disk:normalize(readFileSync(path.join(scratch,'secrets.json'),'utf8'))});
    }
    record('/read');
    record('/write',{key,value:'NOT-A-CREDENTIAL-ONE',label:'本地演示 A'});
    record('/read');
    record('/write',{key,value:'NOT-A-CREDENTIAL-TWO',label:'本地演示 B'});
    record('/read');
    record('/delete',{key,id:ids[1]});
    record('/read');
    record('/delete',{key,id:ids[0]});
    record('/read');
    mkdirSync(path.dirname(out),{recursive:true});
    writeFileSync(out,JSON.stringify({schemaVersion:1,baseline:{version,commit},scope:'in-process stock route handlers; synthetic generic slot only; masked state, ID correspondence and disk bytes',key,steps},null,2)+'\n');
} finally {rmSync(scratch,{recursive:true,force:true});}
