// Observe the two actual stock Express handlers directly. No listener, frontend, or model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, lstatSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,output]=process.argv.slice(2);
if(!checkout||!output||process.argv.length!==4)throw Error('usage: node record-background-rename-roundtrip.mjs STOCK OUTPUT');
const source=realpathSync(checkout);
const pins={'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const version=JSON.parse(readFileSync(path.join(source,'package.json'))).version;
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim();
assert.equal(pins[version],commit);execFileSync('git',['diff','--quiet','HEAD','--'],{cwd:source});
assert.ok(lstatSync(path.join(source,'node_modules')).isDirectory());
const temp=mkdtempSync(path.join(os.tmpdir(),'stock-bg-rename-roundtrip-'));
try{
    const config=path.join(temp,'config.yaml');writeFileSync(config,'{}');
    const {setConfigFilePath}=await import(pathToFileURL(path.join(source,'src/util.js')));
    setConfigFilePath(config);
    const {router}=await import(pathToFileURL(path.join(source,'src/endpoints/backgrounds.js')));
    const dirs={root:temp,backgrounds:path.join(temp,'backgrounds'),thumbnailsBg:path.join(temp,'thumbs')};
    mkdirSync(dirs.backgrounds);mkdirSync(dirs.thumbnailsBg);
    const a='Forest.png',b='Forest2.png',png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQWHUJAAKiAaVF7u1IAAAAAElFTkSuQmCC';
    const seed={version:1,images:{['backgrounds/'+a]:{folderIds:['nature'],caption:'Forest'},'backgrounds/Meadow.png':{folderIds:['meadow'],caption:'Meadow'}},folders:[{id:'nature',name:'Nature',thumbnailFile:a},{id:'meadow',name:'Meadow',thumbnailFile:'Meadow.png'}]};
    const index=path.join(temp,'image-metadata.json');writeFileSync(index,JSON.stringify(seed));for(const name of [a,'Meadow.png'])writeFileSync(path.join(dirs.backgrounds,name),Buffer.from(png,'base64'));
    const invoke=async(route,body)=>{
        const layer=router.stack.find(s=>s.route?.path===route&&s.route.methods.post);
        assert.ok(layer);let result;const res={send(v){result=v;},json(v){result=v;},sendStatus(code){throw Error('unexpected status '+code);}};
        await layer.route.stack[0].handle({body,user:{directories:dirs}},res);return result;
    };
    const steps=[];
    for(const [old_bg,new_bg] of [[a,b],[b,a]]){
        const request={old_bg,new_bg},response=await invoke('/rename',request),folders=await invoke('/folders',{});
        const metadata=JSON.parse(readFileSync(index,'utf8'));
        const image=readFileSync(path.join(dirs.backgrounds,new_bg)).toString('base64');
        assert.equal(image,png);assert.equal(existsSync(path.join(dirs.backgrounds,old_bg)),false);
        assert.equal(folders.folders[0].thumbnailFile,new_bg);assert.deepEqual(folders.imageFolderMap[new_bg],['nature']);
        assert.deepEqual(metadata.images['backgrounds/'+new_bg],seed.images['backgrounds/'+a]);assert.deepEqual(metadata.images['backgrounds/Meadow.png'],seed.images['backgrounds/Meadow.png']);
        steps.push({request,response,folders,metadata});
    }
    assert.deepEqual(steps[1].metadata,seed);
    const tape={schemaVersion:1,scope:'actual stock callbacks; no HTTP envelope or browser',baseline:{version,commit},png,seed,steps};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(tape,null,2)+'\n');
}finally{rmSync(temp,{recursive:true,force:true});}
