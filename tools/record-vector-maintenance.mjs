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
if (!checkout || !out || process.argv.length!==4) throw Error('usage: node tools/record-vector-maintenance.mjs <stock checkout> <output JSON>');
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
const scratch=mkdtempSync(path.join(tmpdir(),'stock-fixed-vectors-'));
try {
    const config=path.join(scratch,'config.yaml');
    writeFileSync(config,'{}\n');
    const stock=file=>import(pathToFileURL(path.join(root,file)).href);
    (await stock('src/util.js')).setConfigFilePath(config);
    const {router}=await stock('src/endpoints/vectors.js');
    const collectionId='synthetic-books';
    const model='fixture-axes';
    const steps=[];
    async function record(route,extra={}) {
        const body={source:'webllm',collectionId,model,...extra};
        const layers=router.stack.find(l=>l.route?.path===route && l.route?.methods.post)?.route.stack;
        assert.equal(layers?.length,1);
        let result,status;
        const res={json(v){status=200;result=v;},sendStatus(code){status=code;result=null;}};
        await layers[0].handle({user:{directories:{vectors:scratch}},body},res);
        assert.equal(status,200);
        steps.push({route,body,status,result});
    }
    await record('/list');
    await record('/insert',{items:[{hash:102,text:'apple',index:4},{hash:103,text:'pear',index:5}],embeddings:{apple:[1,0],pear:[0,1]}});
    await record('/list');
    await record('/query',{searchText:'orchard',topK:1,threshold:0.5,embeddings:{orchard:[0,1]}});
    await record('/delete',{hashes:[103]});
    await record('/list');
    await record('/query',{searchText:'orchard',topK:1,threshold:0.5,embeddings:{orchard:[0,1]}});
    await record('/list',{collectionId:'other-books'});
    mkdirSync(path.dirname(out),{recursive:true});
    writeFileSync(out,JSON.stringify({baseline:{version,commit},steps},null,2)+'\n');
} finally {rmSync(scratch,{recursive:true,force:true});}
