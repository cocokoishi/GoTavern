// Observe ordinary metadata assignment, unassignment, and the background picker on real PNG files.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs, {readFileSync,realpathSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const sha256=b=>createHash('sha256').update(b).digest('hex');
const [sourceArg,output,version]=process.argv.slice(2);
const sourceRoot=realpathSync(sourceArg),destination=path.resolve(output);
const pins={'1.19.0':['06bde939fb1e9c4c8d8641d810f0a916b5bce127','5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],'1.19.1':['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877']};
assert.ok(Object.hasOwn(pins,version));assert.ok(!fs.existsSync(destination), 'capture output already exists');
const git=(...args)=>execFileSync('git',args,{cwd:sourceRoot,encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version][0]);assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(readFileSync(path.join(sourceRoot,'package.json'))).version,version);
assert.equal(sha256(readFileSync(path.join(sourceRoot,'package-lock.json'))),pins[version][1]);
assert.equal(realpathSync(path.join(sourceRoot,'node_modules')),path.join(sourceRoot,'node_modules'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'folder-membership-'));
try{
    const asset='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQWHUJAAKiAaVF7u1IAAAAAElFTkSuQmCC';
    const names=['backgrounds/Garden.png','backgrounds/Meadow.png'],[garden,meadow]=names;
    const seed={version:1,images:{[garden]:{caption:'Garden 🌿',folderIds:['favorites']}},folders:[{id:'favorites',name:'Favorites',thumbnailFile:'Garden.png'},{id:'nature',name:'Nature'}]};
    const index=path.join(temp,'image-metadata.json'),dirs={root:temp,backgrounds:path.join(temp,'backgrounds')};
    fs.mkdirSync(dirs.backgrounds);for(const name of names)fs.writeFileSync(path.join(temp,name),Buffer.from(asset,'base64'));
    fs.writeFileSync(index,JSON.stringify(seed));
    const stockImport=p=>import(pathToFileURL(path.join(sourceRoot,p)));
    const cfg=path.join(temp,'config.yaml');fs.writeFileSync(cfg,'{}');(await stockImport('src/util.js')).setConfigFilePath(cfg);
    const metadata=await stockImport('src/endpoints/image-metadata.js'),backgrounds=await stockImport('src/endpoints/backgrounds.js');
    const invoke=async(router,route,body)=>{
        const layers=router.stack.filter(x=>x.route?.path===route&&x.route.methods.post);
        assert.equal(layers.length,1);assert.equal(layers[0].route.stack.length,1);
        const values=[];const send=v=>values.push(v);await layers[0].route.stack[0].handle({body,user:{directories:dirs}},{send,json:send});
        assert.equal(values.length,1);return values[0];
    };
    const steps=[];
    for(const [action,id,paths] of [['assign','nature',names],['assign','nature',[garden]],['unassign','favorites',[garden]],['unassign','nature',[meadow]],['unassign','nature',[meadow]]]){
        const body={id,paths},reply=await invoke(metadata.router,'/folders/'+action,body);
        assert.deepEqual(reply,{ok:true});
        steps.push({action,body,reply,index:JSON.parse(fs.readFileSync(index)),picker:await invoke(backgrounds.router,'/folders',{})});
        for(const name of names)assert.equal(fs.readFileSync(path.join(temp,name)).toString('base64'),asset);
    }
    assert.deepEqual(steps[0].index,steps[1].index);assert.deepEqual(steps[3].index,steps[4].index);
    assert.deepEqual(steps[4].index.images[garden],{caption:'Garden 🌿',folderIds:['nature']});
    assert.deepEqual(steps[4].index.images[meadow],{folderIds:[]});
    fs.writeFileSync(destination,JSON.stringify({baseline:{version,commit:pins[version][0]},asset,names,seed,steps},null,2)+'\n',{flag:'wx'});
}finally{fs.rmSync(temp,{recursive:true,force:true});}
