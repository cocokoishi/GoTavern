// Real stock statistics update, fetch and flush; normalize only the observed current timestamp.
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
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'stats-replace-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);
const revisions=[
    '{"Zinnia.png":{"user_word_count":12,"non_user_word_count":20},"Aster.png":{"total_gen_time":150,"user_word_count":3}}',
    '{"Zinnia.png":{"non_user_word_count":25,"user_word_count":15},"timestamp":0,"Moon.png":{"user_word_count":8,"total_gen_time":100}}',
];
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml');fs.writeFileSync(cfg,'{}\n');setConfigFilePath(cfg);
    const {initUserStorage,getUserDirectories}=await importStock('src/users.js');await initUserStorage(scratch);
    const handle='default-user',directories=getUserDirectories(handle);fs.mkdirSync(directories.root,{recursive:true});
    const user={profile:{handle},directories};
    const {router,onExit}=await importStock('src/endpoints/stats.js');
    const handler=route=>{const m=router.stack.filter(l=>l.route?.methods.post&&l.route.path===route);assert.equal(m.length,1);assert.equal(m[0].route.stack.length,1);return m[0].route.stack[0].handle;};
    const file=path.join(directories.root,'stats.json'),tape=[];
    for(const request of revisions){
        const lo=Date.now();let code,calls=0;await handler('/update')({user,body:JSON.parse(request)},{sendStatus(v){calls++;code=v;}});
        assert.equal(calls,1);assert.equal(code,200);
        let memory;await handler('/get')({user},{send(v){memory=JSON.stringify(v);}});
        await onExit();const disk=fs.readFileSync(file,'utf8');assert.equal(disk,memory);
        const stamp=JSON.parse(disk).timestamp;assert.ok(Number.isSafeInteger(stamp)&&stamp>=lo&&stamp<=Date.now());
        const expected=JSON.parse(request);expected.timestamp=stamp;assert.equal(disk,JSON.stringify(expected));
        const normalized=disk.replace('"timestamp":'+stamp,'"timestamp":"<server-ms>"');
        assert.notEqual(normalized,disk);tape.push({request,code,normalized});
        // Do not conflate the stock millisecond timestamp's equality edge with this ordinary separate-save case.
        await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.ok(!Object.hasOwn(JSON.parse(tape[1].normalized),'Aster.png'));
    assert.equal(networkAttempts,0);
    fs.writeFileSync(path.join(dest,'stats-replacement.json'),JSON.stringify({baseline:{version,commit:pins[version]},tape},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
process.exit(0); // node-persist owns a cleanup timer; the observed stats flush has completed.
