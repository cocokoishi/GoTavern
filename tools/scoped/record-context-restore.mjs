// Observe the two actual stock Express handlers directly. No listener, frontend, or model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, lstatSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,output]=process.argv.slice(2);
if(!checkout||!output||process.argv.length!==4)throw Error('usage: node record-context-restore.mjs STOCK OUTPUT');
const source=realpathSync(checkout);
const pins={'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const version=JSON.parse(readFileSync(path.join(source,'package.json'))).version;
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim();
assert.equal(pins[version],commit);execFileSync('git',['diff','--quiet','HEAD','--'],{cwd:source});
assert.ok(lstatSync(path.join(source,'node_modules')).isDirectory());
const temp=mkdtempSync(path.join(os.tmpdir(),'stock-context-preview-'));
try{
    const config=path.join(temp,'config.yaml');writeFileSync(config,'{}');
    const {setConfigFilePath}=await import(pathToFileURL(path.join(source,'src/util.js')));
    setConfigFilePath(config);
    const {router}=await import(pathToFileURL(path.join(source,'src/endpoints/presets.js')));
    const folder=path.join(temp,'context');mkdirSync(folder);
    const name='Adventure',ref={apiId:'context',name},custom={name,story_string:'A quiet afternoon.',chat_start:'Tea break'};
    const file=path.join(folder,name+'.json');
    const invoke=(route,body)=>{
        const layer=router.stack.find(s=>s.route?.path===route&&s.route.methods.post);
        assert.ok(layer);assert.equal(layer.route.stack.length,1);
        let value;layer.route.stack[0].handle({body,user:{directories:{context:folder}}},{send(result){value=result;},sendStatus(code){throw Error('unexpected status '+code);}});
        assert.ok(value);return value;
    };
    const save=invoke('/save',{...ref,preset:custom}),edited=readFileSync(file,'utf8');
    const preview=invoke('/restore',ref),afterPreview=readFileSync(file,'utf8');
    assert.equal(preview.isDefault,true);
    const factory=JSON.parse(readFileSync(path.join(source,'default/content/presets/context/Adventure.json'),'utf8'));
    assert.deepEqual(preview.preset,factory);assert.equal(edited,afterPreview);
    const apply=invoke('/save',{...ref,preset:preview.preset}),afterApply=readFileSync(file,'utf8');
    assert.notEqual(afterApply,edited);assert.deepEqual(JSON.parse(afterApply),factory);
    const tape={schemaVersion:1,scope:'stock preset handlers only; JSON response values, not HTTP envelope',baseline:{version,commit},ref,custom,save,edited,preview,afterPreview,apply,afterApply};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(tape,null,2)+'\n');
}finally{rmSync(temp,{recursive:true,force:true});}
