// Observe the two actual stock Express handlers directly. No listener, frontend, or model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, lstatSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,output]=process.argv.slice(2);
if(!checkout||!output||process.argv.length!==4)throw Error('usage: node record-quick-reply-v2.mjs STOCK OUTPUT');
const source=realpathSync(checkout);
const pins={'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const version=JSON.parse(readFileSync(path.join(source,'package.json'))).version;
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim();
assert.equal(pins[version],commit);execFileSync('git',['diff','--quiet','HEAD','--'],{cwd:source});
assert.ok(lstatSync(path.join(source,'node_modules')).isDirectory());
const temp=mkdtempSync(path.join(os.tmpdir(),'stock-quickreply-v2-'));
try{
    const config=path.join(temp,'config.yaml');writeFileSync(config,'{}');
    const {setConfigFilePath}=await import(pathToFileURL(path.join(source,'src/util.js')));
    setConfigFilePath(config);
    const {router}=await import(pathToFileURL(path.join(source,'src/endpoints/quick-replies.js')));
    const quickreplies=path.join(temp,'QuickReplies');mkdirSync(quickreplies);
    const original={version:2,name:'Greetings',disableSend:true,placeBeforeInput:false,injectInput:false,color:'transparent',onlyBorderColor:false,qrList:[{id:1,label:'Hello',message:'Good morning!'},{id:2,label:'Thanks',message:'Thank you ☕'}],idIndex:2};
    const renamed={...structuredClone(original),name:'Daily Greetings'};
    const edited=structuredClone(renamed);edited.qrList.reverse();edited.qrList[0].message='谢谢你！';
    const file=n=>path.join(quickreplies,n+'.json'),snapshot=()=>Object.fromEntries([original.name,renamed.name].map(n=>[n,existsSync(file(n))?readFileSync(file(n),'utf8'):null]));
    const steps=[];
    for(const [route,body] of [['save',original],['save',renamed],['save',edited],['delete',edited]]){
        const layer=router.stack.find(s=>s.route?.path==='/'+route&&s.route.methods.post);
        assert.ok(layer);assert.equal(layer.route.stack.length,1);
        let status;layer.route.stack[0].handle({body,user:{directories:{quickreplies}}},{sendStatus(code){status=code;}});
        assert.equal(status,200);steps.push({route,body,status,files:snapshot()});
    }
    const oldBytes=JSON.stringify(original,null,4);
    for(const step of steps)assert.equal(step.files[original.name],oldBytes);
    assert.deepEqual(JSON.parse(steps[2].files[renamed.name]).qrList,edited.qrList);
    assert.equal(steps[3].files[renamed.name],null);
    const tape={schemaVersion:1,scope:'stock save/delete callbacks with current v2 payloads, not frontend set-list state',baseline:{version,commit},steps};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(tape,null,2)+'\n');
}finally{rmSync(temp,{recursive:true,force:true});}
