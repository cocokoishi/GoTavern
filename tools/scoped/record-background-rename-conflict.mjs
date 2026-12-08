// Observe non-destructive filename conflicts, a successful retry, and stale-source retry with stock background rename.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, output, version] = process.argv.slice(2); // STOCK NEW_OUTPUT_FILE VERSION
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
assert.ok(Object.hasOwn(pins, version));
const destination=path.resolve(output);
assert.ok(!fs.existsSync(destination), 'capture output already exists');
process.chdir(fs.realpathSync(source));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version]);
assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(fs.readFileSync('package.json')).version,version);
assert.equal(fs.realpathSync('node_modules'),path.resolve('node_modules'));
const locks={'1.19.0':'5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888','1.19.1':'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'};
const digest=b=>createHash('sha256').update(b).digest('hex');
assert.equal(digest(fs.readFileSync('package-lock.json')),locks[version]);
let networkAttempts=0;
net.Server.prototype.listen=net.Socket.prototype.connect=globalThis.fetch=()=>{networkAttempts++;throw Error('offline');};
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'background-name-conflict-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);

const files={'Garden.png': 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgTRYBAADtAH0vAK9eAAAAAElFTkSuQmCC', 'Meadow.png': 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNYtW8VAAQoAhP36vo/AAAAAElFTkSuQmCC'};
try {
    const dirs={root:scratch,backgrounds:path.join(scratch,'backgrounds'),thumbnailsBg:path.join(scratch,'thumbs')};
    const config=path.join(scratch,'config.yaml');fs.writeFileSync(config,'{}');
    const {setConfigFilePath}=await importStock('src/util.js');setConfigFilePath(config);
    const {router}=await importStock('src/endpoints/backgrounds.js');
    const routes=router.stack.filter(x=>x.route?.methods.post&&x.route.path==='/rename');
    assert.equal(routes.length,1);assert.equal(routes[0].route.stack.length,1);
    const seed={version:1,images:{'backgrounds/Garden.png':{folderIds:['a'],caption:'Garden'},'backgrounds/Meadow.png':{folderIds:['b'],caption:'Meadow'}},folders:[{id:'a',name:'Garden',thumbnailFile:'Garden.png'},{id:'b',name:'Meadow',thumbnailFile:'Meadow.png'}]};
    const index=path.join(scratch,'image-metadata.json');fs.writeFileSync(index,JSON.stringify(seed));
    for(const dir of [dirs.backgrounds,dirs.thumbnailsBg]){
        fs.mkdirSync(dir);for(const [name,b64] of Object.entries(files))fs.writeFileSync(path.join(dir,name),Buffer.from(b64,'base64'));
    }
    const sums=dir=>Object.fromEntries(fs.readdirSync(dir).sort().map(name=>[name,digest(fs.readFileSync(path.join(dir,name)))]));
    const state=()=>({files:sums(dirs.backgrounds),thumbs:sums(dirs.thumbnailsBg),metadata:JSON.parse(fs.readFileSync(index))});
    const before=state(),steps=[];
    for(const [old_bg,new_bg] of [['Garden.png','Meadow.png'],['Garden.png','Evening.png'],['Garden.png','Evening.png']]){
        const body={old_bg,new_bg},results=[];
        await routes[0].route.stack[0].handle({user:{directories:dirs},body},{sendStatus:status=>results.push({status}),send:body=>results.push({status:200,response:body})});
        assert.equal(results.length,1);steps.push({body,...results[0],state:state()});
    }
    assert.deepEqual(steps.map(x=>x.status),[400,200,400]);assert.deepEqual(steps[0].state,before);assert.deepEqual(steps[2].state,steps[1].state);
    assert.equal(steps[1].state.files['Evening.png'],before.files['Garden.png']);assert.deepEqual(steps[1].state.thumbs,{'Meadow.png':before.thumbs['Meadow.png']});
    assert.equal(networkAttempts,0);
    fs.writeFileSync(destination,JSON.stringify({baseline:{version,commit:pins[version]},files,seed,before,steps},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
