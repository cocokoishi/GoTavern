// Ordinary local attachment existence only; directly calls the stock authenticated route callback.
// No server, login middleware, outside-user cases, upload, or downloads are exercised here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { pathToFileURL } from 'node:url';

const [stock, version, output] = process.argv.slice(2);
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
assert.ok(Object.hasOwn(pins,version));
const dest=path.resolve(output);
assert.deepEqual(fs.readdirSync(dest),[]);
process.chdir(fs.realpathSync(stock));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version]);
assert.equal(git('status','--porcelain','--untracked-files=no','--','src','package.json','package-lock.json'),'');
assert.equal(JSON.parse(fs.readFileSync('package.json')).version, version);
assert.equal(fs.realpathSync('node_modules'),path.resolve('node_modules'));
let attempts=0;
net.Socket.prototype.connect=globalThis.fetch=()=>{attempts++;throw Error('offline');};
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'attachment-existence-'));
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await import(pathToFileURL(path.resolve("src/util.js")));
    const config=path.join(scratch,"config.yaml"); fs.writeFileSync(config,"enableDownloadableTokenizers: false\n");setConfigFilePath(config);
    const {router}=await import(pathToFileURL(path.resolve('src/endpoints/files.js')));
    const matches=router.stack.filter(x=>x.route?.methods.post && x.route.path==='/verify');
    assert.equal(matches.length,1);assert.equal(matches[0].route.stack.length,1);
    const { getUserDirectories } = await import(pathToFileURL(path.resolve('src/users.js')));
    const directories = getUserDirectories('sample-user');
    const {files} = directories;
    fs.mkdirSync(files,{recursive:true});
    const content='A synthetic attachment.\n';
    fs.writeFileSync(path.join(files,'notes.txt'),content,{flag:'wx'});
    const urls=['user/files/notes.txt','user/files/tomorrow.txt'];
    const results=[];
    for(let i=0;i<2;i++){
        let calls=0, result;
        await matches[0].route.stack[0].handle({user:{profile:{handle:'sample-user'},directories},body:{urls}},
            {send(body){calls++;result=body;}});
        assert.equal(calls,1);
        assert.deepEqual(result,{'user/files/notes.txt':true,'user/files/tomorrow.txt':false});
        assert.deepEqual(fs.readdirSync(files),['notes.txt']);
        assert.equal(fs.readFileSync(path.join(files,'notes.txt'),'utf8'),content);
        results.push(result);
    }
    assert.equal(attempts,0);
    fs.writeFileSync(path.join(dest,'owned-attachments.json'),JSON.stringify({baseline:{version,commit:pins[version]},urls,content,results},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{recursive:true,force:true});}
