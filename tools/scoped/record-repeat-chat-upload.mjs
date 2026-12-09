// Offline actual stock callbacks, with staged uploads; no server listener or model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const [source, output, version] = process.argv.slice(2);
const pins = {
    '1.19.0': ['06bde939fb1e9c4c8d8641d810f0a916b5bce127', '5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],
    '1.19.1': ['82b64a45c34facbc98ff4b9f33c067d3ccab6a17', 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'],
};
assert(Object.hasOwn(pins, version) && source && output, 'usage: node recorder STOCK EMPTY_OUTPUT VERSION');
const [commit, lock] = pins[version];
const root = realpathSync(source);
const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
assert.equal(git('rev-parse', 'HEAD'), commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.equal(JSON.parse(readFileSync(path.join(root, 'package.json'))).version, version);
assert.equal(createHash('sha256').update(readFileSync(path.join(root, 'package-lock.json'))).digest('hex'), lock);
assert.equal(realpathSync(path.join(root, 'node_modules')), path.join(root, 'node_modules'));
assert.ok(!existsSync(output), 'capture output already exists');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'stock-repeat-chat-'));
try {
    const dir = path.join(tmp, 'chats'), name = '茶 Room', upload = '旅途 记录.jsonl';
    const config = path.join(tmp,'config.yaml');
    writeFileSync(config,'{}'); mkdirSync(path.join(dir,name),{recursive:true});
    const { setConfigFilePath } = await import(pathToFileURL(path.join(root,'src/util.js')));
    setConfigFilePath(config);
    const {router} = await import(pathToFileURL(path.join(root,'src/endpoints/chats.js')));
    const req = (body,file) => ({body,file,user:{directories:{chats:dir}}});
    function post(route, request) {
        const stack = router.stack.find(layer=>layer.route?.path===route&&layer.route.methods.post).route.stack;
        assert.equal(stack.length,2);
        let reply;
        const res={send(x){reply=x},sendStatus(code){throw Error('HTTP '+code)}};
        let passed=false;stack[0].handle(request,res,()=>{passed=true});assert.equal(passed,true);
        stack[1].handle(request,res); assert.ok(reply);return reply;
    }
    const cases=[], filenames=[];
    const body={avatar_url:name+'.png',character_name:name,user_name:'Visitor',file_type:'jsonl'};
    for (const [i,msg] of ['第一段：在车站见。','第二段：去看海。'].entries()) {
        const records=[{user_name:'Visitor',character_name:name,chat_metadata:{}},{name:'Visitor',is_user:true,mes:msg}];
        const raw=records.map(x=>JSON.stringify(x)).join('\n')+'\n';
        const stage='staged'+i; writeFileSync(path.join(tmp,stage),raw);
        const reply=post('/import',req(body,{destination:tmp,filename:stage,originalname:upload}));
        assert.equal(reply.res,true);assert.equal(reply.fileNames.length,1);
        const filename=reply.fileNames[0];
        assert.match(filename,/^茶 Room - \d{4}-\d\d-\d\d@\d\dh\d\dm\d\ds\d{3}ms imported\.jsonl$/u);
        assert.ok(!filenames.includes(filename));filenames.push(filename);
        assert.equal(existsSync(path.join(tmp,stage)),false);
        cases.push({raw,records});
        // Each import occurs after the user opens the previous result. No synthetic clock.
        for(const [j,f] of filenames.entries()){
            assert.equal(readFileSync(path.join(dir,name,f),'utf8'),cases[j].raw);
            assert.deepEqual(post('/get',req({avatar_url:body.avatar_url,file_name:f.slice(0,-6)})),cases[j].records);
        }
        if (!i) await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.equal(readdirSync(path.join(dir,name)).length,2);
    writeFileSync(output,JSON.stringify({baseline:{version,commit},name,upload,cases,
        filenameTemplate:'茶 Room - <local-ms> imported.jsonl',distinctFiles:2},null,2)+'\n',{flag:'wx'});
} finally { rmSync(tmp,{recursive:true,force:true}); }
