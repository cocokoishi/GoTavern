// Normal deletion of a synthetic character's Expressions, using the stock route callback.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, output, version] = process.argv.slice(2);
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
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'sprites-delete-ordinary-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const gif='R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const seeds = [
    ['Aster/Joy.png', png], ['Aster/Joy.gif', gif], ['Aster/Joy-1.png', png],
    ['Aster/Winter/Joy.gif', gif], ['Aster/Winter/Snow.png', png], ['Birch/Joy.png', png],
];
const requests = [
    {name:'Aster', label:'Joy'},
    {name:'Aster', label:'Joy'},
    {name:'Aster/Winter', label:'Snow', spriteName:'Joy'},
    {name:'Aster/Winter', label:'Snow'},
];
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml'); fs.writeFileSync(cfg,'{}\n'); setConfigFilePath(cfg);
    const {getUserDirectories}=await importStock('src/users.js');
    const directories=getUserDirectories('sample-user');
    for(const [name,b64] of seeds){
        const dest=path.join(directories.characters,name);
        fs.mkdirSync(path.dirname(dest),{recursive:true});
        fs.writeFileSync(dest,Buffer.from(b64,'base64'));
    }
    const snapshot=()=>Object.fromEntries(fs.readdirSync(directories.characters,{recursive:true,withFileTypes:true})
        .map(d=>[path.relative(directories.characters,path.join(d.parentPath,d.name)).split(path.sep).join('/'),d])
        .sort(([a],[b])=>a<b?-1:a>b?1:0)
        .map(([rel,d])=>[rel,d.isDirectory()?'directory':digest(fs.readFileSync(path.join(d.parentPath,d.name)))]));
    const {router}=await importStock('src/endpoints/sprites.js');
    const routes=router.stack.filter(x=>x.route?.methods.post&&x.route.path==='/delete');
    assert.equal(routes.length,1);assert.equal(routes[0].route.stack.length,1);
    const before=snapshot(), steps=[];
    for(const body of requests){
        const codes=[];
        await routes[0].route.stack[0].handle({user:{directories},body},{sendStatus:s=>codes.push(s)});
        assert.deepEqual(codes,[200]);
        steps.push({body,status:codes[0],tree:snapshot()});
    }
    assert.deepEqual(steps.map(step=>Object.keys(step.tree).length),[7,7,6,5]);
    assert.deepEqual(steps[0].tree,steps[1].tree);
    assert.deepEqual(Object.keys(steps.at(-1).tree),['Aster','Aster/Joy-1.png','Aster/Winter','Birch','Birch/Joy.png']);
    assert.equal(networkAttempts,0);
    fs.writeFileSync(destination,JSON.stringify({baseline:{version,commit:pins[version]},seeds,before,steps},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
