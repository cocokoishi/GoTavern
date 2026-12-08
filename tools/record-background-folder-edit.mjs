// Ordinary folder editing through the real stock callbacks; normalize only the fresh folder UUID.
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
const seed={version:1,images:{'backgrounds/spring.png':{width:1,folderIds:['base']}},folders:[{id:'base',name:'Home',thumbnailFile:'spring.png'}]};
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9kAAAAASUVORK5CYII=';
try {
 globalThis.DATA_ROOT=scratch;
 const {setConfigFilePath}=await importStock('src/util.js');const cfg=path.join(scratch,'config.yaml');fs.writeFileSync(cfg,'{}\n');setConfigFilePath(cfg);
 const {getUserDirectories}=await importStock('src/users.js');const directories=getUserDirectories('sample-user');
 const {router}=await importStock('src/endpoints/image-metadata.js');fs.mkdirSync(directories.backgrounds,{recursive:true});
 const pic=path.join(directories.backgrounds,'spring.png'), idx=path.join(directories.root,'image-metadata.json');fs.writeFileSync(pic,Buffer.from(png,'base64'));fs.writeFileSync(idx,JSON.stringify(seed));
 let id='';const cases=[];
 for (const [route,input] of [['create',{name:'Spring'}],['assign',{id:'@folder@',paths:['backgrounds/spring.png']}],['update',{id:'@folder@',name:'Spring 春',thumbnailFile:'spring.png'}],['get',{}],['delete',{id:'@folder@'}],['get',{}]]) {
   const body=JSON.parse(JSON.stringify(input).replaceAll('@folder@',id));const layers=router.stack.filter(l=>l.route?.methods.post&&l.route.path==='/folders/'+route);assert.equal(layers.length,1);assert.equal(layers[0].route.stack.length,1);
   let result,calls=0;await layers[0].route.stack[0].handle({user:{directories},body},{json(v){calls++;result=v;}});assert.equal(calls,1);
   if(route==='create'){id=result.id;assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);}
   const disk=fs.readFileSync(idx,'utf8');const state=JSON.parse(disk);assert.equal(state.images['backgrounds/spring.png'].width,1);assert.equal(state.images['backgrounds/spring.png'].folderIds[0],'base');
   if(route==='assign'||route==='update')assert.deepEqual(state.images['backgrounds/spring.png'].folderIds,['base',id]);if(route==='delete')assert.deepEqual(state,seed);
   assert.deepEqual(fs.readFileSync(pic),Buffer.from(png,'base64'));cases.push({route,input,response:JSON.stringify(result).replaceAll(id,'@folder@'),disk:disk.replaceAll(id,'@folder@')});
 }
 assert.equal(networkAttempts,0);fs.writeFileSync(path.join(dest,'background-folder-edit.json'),JSON.stringify({baseline:{version,commit:pins[version]},seed,png,cases},null,2)+'\n',{flag:'wx'});
}finally{fs.rmSync(scratch,{force:true,recursive:true});}
