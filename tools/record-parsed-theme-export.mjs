// Record one manually exported theme through the physical stock settings/get handler, offline.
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
const input='{"name":"Evening","font_scale":1.00,"blur_strength":2e0,"swatches":{"12":"violet","2":"blue"},"label":"Caf\\u00e9"}\n';
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml');fs.writeFileSync(cfg,'enableUserAccounts: false\n');setConfigFilePath(cfg);
    const {getUserDirectories}=await importStock('src/users.js');
    const {router}=await importStock('src/endpoints/settings.js');
    const dirs=getUserDirectories('default-user');
    for (const d of Object.values(dirs)) fs.mkdirSync(d,{recursive:true});
    fs.writeFileSync(path.join(dirs.root,'settings.json'),'{}');
    const filename=path.join(dirs.themes,'Evening.json');
    fs.writeFileSync(filename,input);
    const routes=router.stack.filter(l=>l.route?.methods.post&&l.route.path==='/get');
    assert.equal(routes.length,1);assert.equal(routes[0].route.stack.length,1);
    let calls=0,wire;
    await routes[0].route.stack[0].handle({user:{directories:dirs},body:{}},{send(v){calls++;assert.equal(v.themes.length,1);wire=JSON.stringify(v.themes[0]);}});
    assert.equal(calls,1);assert.equal(networkAttempts,0);assert.equal(fs.readFileSync(filename,'utf8'),input);
    fs.writeFileSync(path.join(dest,'parsed-theme-export.json'),JSON.stringify({baseline:{version,commit:pins[version]},input,wire},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
