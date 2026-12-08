// Ordinary authenticated save -> list -> download; no manually seeded backup.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {startPinnedProviderServer} from './lib/pinned-outbound.mjs';

const [checkout,output]=process.argv.slice(2);
const root=path.resolve(checkout);
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD');
const version=new Map([['06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.0'],['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','1.19.1']]).get(commit);
assert.ok(version); git('diff','--quiet','HEAD','--');
assert.equal(JSON.parse(readFileSync(path.join(root,'package.json'))).version,version);
const server=await startPinnedProviderServer({sourceRoot:root,prefix:'gotavern-chat-backup-retrieval-'});
try {
    assert.deepEqual(server.bootOutbound,[]);
    const chat=[{user_name:'User',character_name:'Alice',chat_metadata:{}},{name:'Alice',mes:'Hello, 合成 🍐',send_date:'2025-03-04T12:00:00.000Z'}];
    const post=(url,body)=>server.post(url,JSON.stringify(body));
    const list=async()=>{const r=await post('/api/backups/chat/get',{});assert.equal(r.response.status,200);return r.body;};
    assert.deepEqual(await list(),[]);
    mkdirSync(path.join(server.userRoot,'chats','Alice'),{recursive:true});
    const save=await post('/api/chats/save',{avatar_url:'Alice.png',file_name:'Afternoon',chat});
    assert.equal(save.response.status,200);assert.deepEqual(save.body,{ok:true});
    const listing=await list();assert.equal(listing.length,1);
    const name=listing[0].file_name;
    assert.match(name,/^chat_alice_\d{8}-\d{6}\.jsonl$/);
    assert.equal(listing[0].file_id,name.slice(0,-6));
    const result=await post('/api/backups/chat/download',{name});
    assert.equal(result.response.status,200);
    const disposition=result.response.headers.get('content-disposition');
    assert.equal(disposition,'attachment; filename="'+name+'"');
    assert.equal(result.bytes.toString('utf8'),chat.map(x=>JSON.stringify(x)).join('\n'));
    assert.deepEqual(await list(),listing);
    assert.deepEqual(server.outbound(),[]);
    mkdirSync(path.dirname(output),{recursive:true});
    writeFileSync(output,JSON.stringify({baseline:{version,commit},chat,entry:{...listing[0],file_name:'$BACKUP',file_id:'$ID'},contentType:result.response.headers.get('content-type'),disposition:disposition.replace(name,'$BACKUP'),download:result.bytes.toString('utf8')},null,2)+'\n');
}finally{await server.stop();}
