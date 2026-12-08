// Verify the optional terminal slash through each actual stock Express preset router, offline.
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
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'profile-catalog-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml');fs.writeFileSync(cfg,'enableUserAccounts: false\n');setConfigFilePath(cfg);
    const {getUserDirectories}=await importStock('src/users.js');
    const dirs=getUserDirectories('default-user');fs.mkdirSync(dirs.context,{recursive:true});
    const {router}=await importStock('src/endpoints/presets.js');
    const name='Evening Walk',file=path.join(dirs.context,name+'.json');
    const cases=[];
    for (const [i,url] of ['/save','/save/'].entries()){
        const body={apiId:'context',name,preset:{name,story_string:i?'A moonlit walk.':'An evening walk.'}};
        const response=await new Promise((resolve,reject)=>router.handle({url,method:'POST',user:{directories:dirs},body},{send:r=>resolve(r)},e=>reject(e||new Error('not matched'))));
        assert.deepEqual(response,{name});const saved=fs.readFileSync(file,'utf8');assert.deepEqual(JSON.parse(saved),body.preset);
        cases.push({url,body,response,saved});
    }
    assert.equal(networkAttempts,0);
    fs.writeFileSync(path.join(dest,'preset-save-slash.json'),JSON.stringify({baseline:{version,commit:pins[version]},cases},null,2)+'\n',{flag:'wx'});
}finally{fs.rmSync(scratch,{force:true,recursive:true});}
