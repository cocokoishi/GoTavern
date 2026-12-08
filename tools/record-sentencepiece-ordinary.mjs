// Run the installed stock Express callbacks directly, not an HTTP server. No model download.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import os from 'node:os';

const [source, version, dest] = process.argv.slice(2);
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
assert.ok(Object.hasOwn(pins, version));
const output = path.resolve(dest);
assert.deepEqual(fs.readdirSync(output), []);
process.chdir(fs.realpathSync(source));
const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'), pins[version]);
assert.equal(git('status','--porcelain','--untracked-files=no','--','src','package.json','package-lock.json'), '');
const read = p => JSON.parse(fs.readFileSync(p,'utf8'));
assert.equal(read('package.json').version,version);
assert.equal(fs.realpathSync('node_modules'),path.resolve('node_modules'));
const pkg = 'node_modules/@agnai/sentencepiece-js';
assert.equal(fs.realpathSync(pkg),path.resolve(pkg));
assert.equal(read(pkg+'/package.json').version,read('package-lock.json').packages[pkg].version);
const modelSHA256 = createHash('sha256').update(fs.readFileSync('src/tokenizers/llama.model')).digest('hex');
assert.equal(modelSHA256,'9e556afd44213b6bd1be2b850ebbbd98f5481437a8021afaf58ee7fb1818d347');
let attempts=0;
net.Socket.prototype.connect = globalThis.fetch = () => { attempts++; throw Error('offline only'); };
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'spm-ordinary-'));
try {
    globalThis.DATA_ROOT=scratch;
    const stock=p=>pathToFileURL(path.resolve(p)).href;
    const {setConfigFilePath}=await import(stock('src/util.js'));
    const config=path.join(scratch,'config.yaml'); fs.writeFileSync(config,'enableDownloadableTokenizers: false\n');
    setConfigFilePath(config);
    const {router}=await import(stock('src/endpoints/tokenizers.js'));
    async function invoke(route, body, query={}) {
        const match=router.stack.filter(x=>x.route?.path===route && x.route?.methods?.post);
        assert.equal(match.length,1); assert.equal(match[0].route.stack.length,1);
        let calls=0,result;
        await match[0].route.stack[0].handle({body,query},{send(v){calls++;result=v;}});
        assert.equal(calls,1);return result;
    }
    const cases=[];
    for(const text of ['春天来了。','Café au lait','Hello world!']){
        const encode=await invoke('/llama/encode',{text});
        assert.ok(encode.count>0);assert.equal(encode.ids.length,encode.count);assert.equal(encode.chunks.length,encode.count);
        const decode=await invoke('/llama/decode',{ids:encode.ids});
        assert.ok(decode.text);assert.equal(decode.chunks.length,encode.count);
        const messages=[{role:'user',content:text}];
        const count=await invoke('/openai/count',messages,{model:'llama'});
        assert.ok(Number.isInteger(count.token_count) && count.token_count>0);
        cases.push({text,encode,decode,messages,count});
    }
    assert.equal(attempts,0);
    assert.deepEqual(fs.readdirSync(scratch),['config.yaml']);
    fs.writeFileSync(path.join(output,'sentencepiece-ordinary.json'),JSON.stringify({baseline:{version,commit:pins[version]},modelSHA256,cases}, null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{recursive:true,force:true});}
