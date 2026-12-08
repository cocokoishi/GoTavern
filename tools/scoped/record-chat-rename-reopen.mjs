// Observe the two actual stock Express handlers directly. No listener, frontend, or model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, lstatSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,output]=process.argv.slice(2);
if(!checkout||!output||process.argv.length!==4)throw Error('usage: node record-chat-rename-reopen.mjs STOCK OUTPUT');
const source=realpathSync(checkout);
const pins={'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const version=JSON.parse(readFileSync(path.join(source,'package.json'))).version;
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim();
assert.equal(pins[version],commit);execFileSync('git',['diff','--quiet','HEAD','--'],{cwd:source});
assert.ok(lstatSync(path.join(source,'node_modules')).isDirectory());
const temp=mkdtempSync(path.join(os.tmpdir(),'stock-chat-rename-'));
try{
    const config=path.join(temp,'config.yaml');writeFileSync(config,'{}');
    const {setConfigFilePath}=await import(pathToFileURL(path.join(source,'src/util.js')));
    setConfigFilePath(config);
    const {router}=await import(pathToFileURL(path.join(source,'src/endpoints/chats.js')));
    const chats=path.join(temp,'chats'),folder=path.join(chats,'Alice');mkdirSync(folder,{recursive:true});
    const old='Morning', renamed='Tea Break', neighbor='Evening';
    const original=[{user_name:'Guest',character_name:'Alice',chat_metadata:{note:'first meeting'}},{name:'Guest',is_user:true,mes:'Hello ☕'},{name:'Alice',is_user:false,mes:'Good morning!'}].map(row=>JSON.stringify(row)).join('\n');
    const unrelated=JSON.stringify({name:'Alice',is_user:false,mes:'Different conversation.'});
    const file=n=>path.join(folder,n+'.jsonl');writeFileSync(file(old),original);writeFileSync(file(neighbor),unrelated);
    const invoke=async(route,body)=>{
        const layer=router.stack.find(s=>s.route?.path===route&&s.route.methods.post);
        assert.ok(layer);assert.equal(layer.route.stack.length,2);
        const req={body,user:{directories:{chats},profile:{handle:'default-user'}}};let value,allowed=false;
        const res={send(x){value=x;},sendStatus(code){throw Error('unexpected status '+code);}};
        await layer.route.stack[0].handle(req,res,()=>{allowed=true;});assert.ok(allowed);
        await layer.route.stack[1].handle(req,res);assert.ok(value);return value;
    };
    const renameRequest={avatar_url:'Alice.png',is_group:false,original_file:old+'.jsonl',renamed_file:renamed+'.jsonl'};
    const read=n=>invoke('/get',{avatar_url:'Alice.png',file_name:n});
    const before=await read(old),result=await invoke('/rename',renameRequest),reopened=await read(renamed),neighborRows=await read(neighbor);
    const after=readFileSync(file(renamed),'utf8'),neighborAfter=readFileSync(file(neighbor),'utf8'),oldExists=existsSync(file(old));
    assert.equal(oldExists,false);assert.equal(after,original);assert.equal(neighborAfter,unrelated);assert.deepEqual(before,reopened);assert.deepEqual(reopened,original.split('\n').map(JSON.parse));
    const tape={schemaVersion:1,scope:'stock handler and route middleware; no HTTP envelope or frontend',baseline:{version,commit},old,renamed,neighbor,original,unrelated,renameRequest,before,result,reopened,neighborRows,after,neighborAfter,oldExists};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(tape,null,2)+'\n');
}finally{rmSync(temp,{recursive:true,force:true});}
