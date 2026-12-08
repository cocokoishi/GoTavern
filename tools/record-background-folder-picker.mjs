// Two ordinary authenticated read-only folder picker callbacks, not a server.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, version, output] = process.argv.slice(2);
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
assert.ok(Object.hasOwn(pins, version));
const dest=fs.realpathSync(output);
assert.deepEqual(fs.readdirSync(dest),[]);
process.chdir(fs.realpathSync(source));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version]);
assert.equal(git('status','--porcelain','--untracked-files=no','--','src','package.json','package-lock.json'),'');
assert.equal(JSON.parse(fs.readFileSync('package.json')).version,version);
assert.equal(fs.realpathSync('node_modules'),path.resolve('node_modules'));
let networkAttempts=0;
net.Server.prototype.listen=net.Socket.prototype.connect=globalThis.fetch=()=>{networkAttempts++;throw Error('offline');};
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'bg-folders-ordinary-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);
const folders = [{id:'season',name:'四季',thumbnailFile:'spring.png'},{id:'night',name:'Night',thumbnailFile:''}];
const images = {'backgrounds/spring.png':{folderIds:['season']},'backgrounds/moon.gif':{folderIds:['night','season']},'backgrounds/studio.png':{folderIds:[]},'backgrounds/day.png':{}};
const documents=[{version:1,images,folders},{version:1,images:{...images,'backgrounds/moon.gif':{folderIds:['night']}},folders:[folders[1],{...folders[0],name:'Seasons'}]}];
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml');fs.writeFileSync(cfg,'{}\n');setConfigFilePath(cfg);
    const {getUserDirectories}=await importStock('src/users.js');
    const directories=getUserDirectories('sample-user');fs.mkdirSync(directories.root,{recursive:true});
    const index=path.join(directories.root,'image-metadata.json');
    const specs=[['src/endpoints/backgrounds.js','/folders'],['src/endpoints/image-metadata.js','/folders/get']];
    const handlers=[];
    for(const [module,route] of specs){
        const {router}=await importStock(module);
        const matches=router.stack.filter(layer=>layer.route?.methods.post&&layer.route.path===route);
        assert.equal(matches.length,1);assert.equal(matches[0].route.stack.length,1);handlers.push(matches[0].route.stack[0].handle);
    }
    const cases=[];
    for(const [phase,doc] of [['new',null],['assigned',0],['repeat',0],['reopened-after-edit',1]]){
        if(phase==='assigned'||phase==='reopened-after-edit') fs.writeFileSync(index,JSON.stringify(documents[doc],null,2)+'\n');
        const before=fs.existsSync(index)?fs.readFileSync(index):null;
        const results=[];
        for(const handler of handlers){
            let calls=0,value;
            await handler({user:{directories},body:{}},{json(v){calls++;value=v;}});
            assert.equal(calls,1);results.push(value);
            assert.deepEqual(fs.existsSync(index)?fs.readFileSync(index):null,before);
        }
        assert.deepEqual(results[0].folders,results[1]);
        assert.equal(results[1].length,doc===null?0:2);
        if(doc!==null)assert.deepEqual(Object.keys(results[0].imageFolderMap).sort(),['moon.gif','spring.png']);
        cases.push({phase,doc,results});
    }
    assert.deepEqual(cases[1].results,cases[2].results);assert.notDeepEqual(cases[2].results,cases[3].results);
    assert.equal(networkAttempts,0);
    fs.writeFileSync(path.join(dest,'background-folder-picker.json'),JSON.stringify({baseline:{version,commit:pins[version]},documents,cases},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
