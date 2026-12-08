// In-process handler observations, not HTTP transport evidence. No server, socket,
// credentials, token cache download, or remote-tokenizer endpoint is required.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
const [source, output] = process.argv.slice(2);
if (!source || !output || process.argv.length !== 4) throw Error('usage: node record-local-tiktoken.mjs UPSTREAM OUTPUT');
const root = path.resolve(source);
const git = (...a) => execFileSync('git', ['-C',root,...a],{encoding:'utf8'}).trim();
const version = JSON.parse(readFileSync(path.join(root,'package.json'))).version;
const commit = git('rev-parse','HEAD');
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
assert.equal(commit, pins[version]); assert.equal(git('status','--porcelain','--untracked-files=no'),'');
let attempts=0;
const deny=()=>{ attempts++; throw Error('network is not part of this local-tokenizer recorder'); };
net.Socket.prototype.connect = deny;
net.Server.prototype.listen = deny;
http.request=http.get=https.request=https.get=globalThis.fetch=deny;
syncBuiltinESMExports();
process.env.SILLYTAVERN_ENABLEDOWNLOADABLETOKENIZERS='false';
const load = file=>import(pathToFileURL(path.join(root,file)));
const util=await load('src/util.js');
util.setConfigFilePath(path.join(root,'default/config.yaml'));
const {router}=await load('src/endpoints/tokenizers.js');
const cases=[];
const record=async(name,route,body,model='')=>{
    assert.ok(['/gpt2/encode','/gpt2/decode','/openai/count'].includes(route));
    if (route==='/openai/count') assert.equal(model,'gpt-3.5-turbo');
    const endpoint=router.stack.find(layer=>layer.route?.path===route && layer.route.methods.post).route;
    let reply;
    await endpoint.stack[0].handle({body,query:{model}}, {send:value=>{reply=value;}});
    assert.ok(reply && Number.isFinite(reply.count ?? reply.token_count ?? (typeof reply.text==='string' ? 0 : NaN)));
    cases.push({name,route,model,body,reply});
    return reply;
};
for(const [name,text] of Object.entries({empty:'',ascii:'Hello, world!',mixed:'猫耳 café 🐈',combining:'e\u0301 / é',layout:' \tline\r\nline\n'})){
    const encoded=await record(name+' encode','/gpt2/encode',{text});
    assert.equal(encoded.count,encoded.ids.length);
    if(text) assert.ok(encoded.count>0);
    const decoded=await record(name+' decode','/gpt2/decode',{ids:encoded.ids});
    assert.equal(decoded.text,text);
}
for(const [name,body] of Object.entries({empty:[],user:[{role:'user',content:'你好！'}],multiple:[{role:'system',content:'Answer.'},{role:'user',name:'guest',content:'café 🐈'}]})) {
    const result=await record(name+' chat count','/openai/count',body,'gpt-3.5-turbo');
    assert.ok(result.token_count>0);
}
assert.equal(attempts,0);
writeFileSync(output, JSON.stringify({baseline:{version,commit},cases},null,2)+'\n');
