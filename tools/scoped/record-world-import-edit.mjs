// Observe the two actual stock Express handlers directly. No listener, frontend, or model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, lstatSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,output]=process.argv.slice(2);
if(!checkout||!output||process.argv.length!==4)throw Error('usage: node record-world-import-edit.mjs STOCK OUTPUT');
const source=realpathSync(checkout);
const pins={'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const version=JSON.parse(readFileSync(path.join(source,'package.json'))).version;
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim();
assert.equal(pins[version],commit);execFileSync('git',['diff','--quiet','HEAD','--'],{cwd:source});
assert.ok(lstatSync(path.join(source,'node_modules')).isDirectory());
const temp=mkdtempSync(path.join(os.tmpdir(),'stock-world-import-'));
try{
    const config=path.join(temp,'config.yaml');writeFileSync(config,'{}');
    const {setConfigFilePath}=await import(pathToFileURL(path.join(source,'src/util.js')));
    setConfigFilePath(config);
    const {router}=await import(pathToFileURL(path.join(source,'src/endpoints/worldinfo.js')));
    const worlds=path.join(temp,'worlds'),stage=path.join(temp,'stage');mkdirSync(worlds);mkdirSync(stage);
    const name='Tea Garden',original=JSON.stringify({entries:{0:{uid:0,key:['tea'],content:'Fresh tea ☕'},1:{uid:1,key:['gate'],content:'Stone gate'}},extension_meta:{theme:'spring'}},null,2)+'\n';
    const adjacent='{"entries":{"0":{"uid":0,"content":"Different world"}}}\n',adjacentName='Island.json';
    writeFileSync(path.join(worlds,adjacentName),adjacent);const upload='staged-upload';writeFileSync(path.join(stage,upload),original);
    const invoke=(route,body,file)=>{
        const layer=router.stack.find(s=>s.route?.path===route&&s.route.methods.post);
        assert.ok(layer);assert.equal(layer.route.stack.length,1);let value;
        const res={send(x){value=x;},json(x){value=x;},sendStatus(code){throw Error('unexpected status '+code);}};
        layer.route.stack[0].handle({body,file,user:{directories:{worlds}}},res);assert.ok(value);return value;
    };
    const imported=invoke('/import',{}, {originalname:name+'.json',filename:upload,destination:stage}),onDisk=path.join(worlds,name+'.json');
    const exactImport=readFileSync(onDisk,'utf8'),initialRead=invoke('/get',{name}),consumed=!existsSync(path.join(stage,upload));
    assert.equal(exactImport,original);assert.equal(consumed,true);assert.deepEqual(initialRead,JSON.parse(original));
    const updated=structuredClone(initialRead);updated.entries[0].content='Warm tea and plum blossoms';
    const edited=invoke('/edit',{name,data:updated}),editedDisk=readFileSync(onDisk,'utf8'),reopened=invoke('/get',{name});
    assert.deepEqual(reopened,updated);assert.equal(readFileSync(path.join(worlds,adjacentName),'utf8'),adjacent);
    const tape={schemaVersion:1,scope:'stock worldinfo callbacks with staged file; no HTTP envelope',baseline:{version,commit},name,adjacent,original,imported,consumed,exactImport,initialRead,updated,edited,editedDisk,reopened};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(tape,null,2)+'\n');
}finally{rmSync(temp,{recursive:true,force:true});}
