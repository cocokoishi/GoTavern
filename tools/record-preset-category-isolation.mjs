// Same-named presets in two categories. Direct offline stock callbacks, not a server.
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
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'preset-isolation-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);
const name='Evening 夜';
const steps=[
    ['save',{apiId:'instruct',name,preset:{name,input_sequence:'User: ',output_sequence:'Assistant: ',enabled:true}}],
    ['save',{apiId:'sysprompt',name,preset:{name,content:'A quiet evening.\n第二行。'}}],
    ['save',{apiId:'instruct',name,preset:{name,input_sequence:'Speaker: ',output_sequence:'Reply: ',enabled:false}}],
    ['delete',{apiId:'instruct',name}],['delete',{apiId:'sysprompt',name}],
];
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml');fs.writeFileSync(cfg,'{}\n');setConfigFilePath(cfg);
    const {getUserDirectories}=await importStock('src/users.js');
    const directories=getUserDirectories('sample-user');
    for(const type of ['instruct','sysprompt'])fs.mkdirSync(directories[type],{recursive:true});
    const {router}=await importStock('src/endpoints/presets.js');
    const tape=[];
    for(const [route,body] of steps){
        const matches=router.stack.filter(layer=>layer.route?.methods.post&&layer.route.path==='/'+route);
        assert.equal(matches.length,1);assert.equal(matches[0].route.stack.length,1);
        let result,calls=0;
        const reply={send(value){calls++;result={kind:'json',value};},sendStatus(status){calls++;result={kind:'status',status};}};
        await matches[0].route.stack[0].handle({user:{directories},body},reply);
        assert.equal(calls,1);if(route==='save')assert.deepEqual(result,{kind:'json',value:{name}});else assert.deepEqual(result,{kind:'status',status:200});
        const files={};
        for(const type of ['instruct','sysprompt']){
            const entries=fs.readdirSync(directories[type]).sort();
            assert.ok(entries.length===0 || (entries.length===1&&entries[0]===name+'.json'));
            files[type]=entries.length?fs.readFileSync(path.join(directories[type],entries[0]),'utf8'):null;
        }
        tape.push({route,body,result,files});
    }
    assert.ok(tape[0].files.instruct);assert.equal(tape[0].files.sysprompt,null);
    assert.equal(tape[0].files.instruct,tape[1].files.instruct);
    assert.notEqual(tape[1].files.instruct,tape[2].files.instruct);
    assert.ok(tape[1].files.sysprompt);assert.equal(tape[1].files.sysprompt,tape[2].files.sysprompt);
    assert.equal(tape[2].files.sysprompt,tape[3].files.sysprompt);
    assert.equal(tape[3].files.instruct,null);assert.deepEqual(tape[4].files,{instruct:null,sysprompt:null});
    assert.equal(networkAttempts,0);
    fs.writeFileSync(path.join(dest,'preset-category-isolation.json'),JSON.stringify({baseline:{version,commit:pins[version]},name,tape},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
