// Compare ordinary world-book reads on the actual pinned stock Express router.
// Route matching is real; the synthetic user and res.send are not a live HTTP session.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const fixture = JSON.parse(fs.readFileSync(new URL('../../internal/server/testdata/world-read-aliases-bookset.json', import.meta.url)));
assert.equal(process.argv.length, 3, 'usage: node check-world-read-aliases.mjs STOCK');
process.chdir(fs.realpathSync(process.argv[2]));
const version = JSON.parse(fs.readFileSync('package.json')).version;
assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), pins[version]);
assert.equal(execFileSync('git',['status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim(),'');
assert.ok(fs.lstatSync('node_modules').isDirectory());
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stock-world-read-aliases-'));
try {
    const config=path.join(tmp,'config.yaml'), worlds=path.join(tmp,'worlds');
    fs.writeFileSync(config,'{}'); fs.mkdirSync(worlds);
    const {setConfigFilePath}=await import(pathToFileURL(path.resolve('src/util.js')));
    setConfigFilePath(config);
    const {router}=await import(pathToFileURL(path.resolve('src/endpoints/worldinfo.js')));
    const originals=Object.entries(fixture.books).map(([id,book])=>[path.join(worlds,id+'.json'),JSON.stringify(book,null,2)+'\n']);
    for(const [file,raw] of originals) fs.writeFileSync(file, raw);
    for(const [route,body,expected] of [['list',{},fixture.catalog],['get',{name:'Atlas'},fixture.books.Atlas]]) {
        for(const slash of ['', '/']) {
            const url='/'+route+slash;
            const result=await new Promise((resolve,reject)=>router.handle({url,method:'POST',body,user:{directories:{worlds}}},
                {send:resolve},err=>reject(err??new Error('not matched: '+url))));
            assert.deepEqual(result,expected,url);
        }
    }
    for(const [file,raw] of originals) assert.equal(fs.readFileSync(file,'utf8'),raw);
    console.log(version+': 4/4 read paths returned the stock catalog or requested book; both files unchanged');
} finally { fs.rmSync(tmp,{recursive:true,force:true}); }
