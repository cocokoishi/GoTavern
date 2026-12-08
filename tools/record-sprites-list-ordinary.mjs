// Ordinary Expressions listings only. Calls stock's authenticated GET callback, not a server.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'sprites-list-ordinary-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);
const time=1700000000;
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const gif='R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const seeds=[['Aster/Joy-1.png',png],['Aster/calm.soft.gif',gif],['Aster/notes.txt',Buffer.from('Synthetic note.').toString('base64')],['Aster/Winter/SURPRISE.png',png]];
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml'); fs.writeFileSync(cfg,'{}\n'); setConfigFilePath(cfg);
    const {getUserDirectories}=await importStock('src/users.js');
    const directories=getUserDirectories('sample-user');
    for (const rel of ['Aster/Winter','Quiet']) fs.mkdirSync(path.join(directories.characters,rel),{recursive:true});
    for(const [rel,b64] of seeds){const p=path.join(directories.characters,rel);fs.writeFileSync(p,Buffer.from(b64,'base64'));fs.utimesSync(p,time,time);}
    const snapshot=()=>fs.readdirSync(directories.characters,{recursive:true,withFileTypes:true}).map(d=>{
        const full=path.join(d.parentPath,d.name);const rel=path.relative(directories.characters,full).split(path.sep).join('/');
        return d.isDirectory()?[rel,'dir']:[rel,createHash('sha256').update(fs.readFileSync(full)).digest('hex'),fs.statSync(full).mtimeMs];
    }).sort((a,b)=>a[0].localeCompare(b[0],'en'));
    const before=snapshot();
    const {router}=await importStock('src/endpoints/sprites.js');
    const routes=router.stack.filter(x=>x.route?.methods.get&&x.route.path==='/get');
    assert.equal(routes.length,1);assert.equal(routes[0].route.stack.length,1);
    const cases=[];
    for(const name of ['Aster','Aster/Winter','Quiet','Absent','Aster']){
        let calls=0,rows;
        await routes[0].route.stack[0].handle({user:{directories},query:{name}},{send(value){calls++;rows=value;}});
        assert.equal(calls,1);assert.ok(Array.isArray(rows));
        // Filesystem enumeration order varies; compare the entire observed set.
        rows.sort((a,b)=>a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
        cases.push({name,rows});assert.deepEqual(snapshot(),before);
    }
    assert.deepEqual(cases.map(c=>c.rows.length),[2,1,0,0,2]);assert.deepEqual(cases[0],cases[4]);
    assert.equal(networkAttempts,0);
    fs.writeFileSync(path.join(dest,'sprites-list-ordinary.json'),JSON.stringify({baseline:{version,commit:pins[version]},time,seeds,cases},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
