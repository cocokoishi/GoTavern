// Ordinary, local-only stock Node capture; no invalid inputs or provider calls.
// Usage: node tools/scoped/record-chats-ordinary.mjs SOURCE OUTPUT_JSON [branch-parent|branch-snapshot]
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [checkout, output, scene = 'ordinary'] = process.argv.slice(2);
if (!checkout || !output || process.argv.length > 5 || !['ordinary','branch-parent','branch-snapshot'].includes(scene))
    throw Error('expected source, output and optionally branch-parent or branch-snapshot');
const source = realpathSync(checkout);
const version = JSON.parse(readFileSync(path.join(source, 'package.json'))).version;
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: source, encoding:'utf8'}).trim();
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const dependencies = path.join(source, 'node_modules');
if (!Object.hasOwn(pins, version) || pins[version] !== commit || !lstatSync(dependencies).isDirectory()
    || realpathSync(dependencies) !== dependencies) throw Error('wrong pin or dependencies are not physically installed');
execFileSync('git', ['diff', '--quiet', 'HEAD', '--'], { cwd: source });
const reserve = createServer(); reserve.listen(0,'127.0.0.1'); await once(reserve,'listening');
const port=reserve.address().port; await new Promise(r=>reserve.close(r));
const dir=mkdtempSync(path.join(os.tmpdir(),'gotavern-ordinary-chat-'));
const config=path.join(dir,'config.yaml'), data=path.join(dir,'data');
writeFileSync(config,'enableUserAccounts: false\nskipContentCheck: true\n');
const args=['server.js','--configPath',config,'--dataRoot',data,'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--port',String(port),'--browserLaunchEnabled','false','--heartbeatInterval','0'];
const child=spawn(process.execPath,args,{cwd:source,stdio:'ignore'});
const done=once(child,'exit');
try {
    const base='http://127.0.0.1:'+port;
    let session;
    for(let i=0;i<300;i++){
        if(child.exitCode!==null) throw Error('stock server exited');
        try { session=await fetch(base+'/csrf-token',{signal:AbortSignal.timeout(2000)}); } catch {}
        if(session?.ok) break;
        await sleep(400);
    }
    if(!session?.ok) throw Error('stock server not ready');
    const token=(await session.json()).token;
    const cookie=session.headers.getSetCookie().map(c=>c.split(';',1)[0]).join('; ');
    const headers={'Content-Type':'application/json','X-CSRF-Token':token,Cookie:cookie};
    const ref={avatar_url:'Alice.png',file_name:'afternoon'};
    // Two independent persisted payloads from the branch/checkpoint wire contract.
    // This exercises save/get, not execution of bookmarks.js or cross-file navigation.
    const records = {
        ordinary: [{name:'User',is_user:true,mes:'下午好 ☕'},{name:'Alice',is_user:false,mes:'你好！\n要来杯茶吗？'}],
        'branch-parent': [
            {user_name:'User',character_name:'Alice',chat_metadata:{integrity:'0bd1ee6e-2ed7-43c4-801d-62f3bae30167'}},
            {name:'Alice',is_user:false,mes:'Tea?',swipe_id:0,swipes:['Tea?','第二个选项 ☕'],extra:{branches:['Branch 1'],bookmark_link:'Checkpoint 1'}},
        ],
        'branch-snapshot': [
            {user_name:'User',character_name:'Alice',chat_metadata:{main_chat:'afternoon',integrity:'47ce1750-fc29-4ef2-a8f2-c5ed1573b84e'}},
            {name:'Alice',is_user:false,mes:'第二个选项 ☕',swipe_id:1,swipes:['Tea?','第二个选项 ☕'],swipe_info:[{extra:{}},{extra:{display_text:'第二个选项 ☕'}}]},
        ],
    };
    const turns=records[scene];
    const saved=JSON.stringify({...ref,chat:turns}), loaded=JSON.stringify(ref);
    const request=async (route,body)=>{
        const r=await fetch(base+route,{method:'POST',headers,body,redirect:'manual',signal:AbortSignal.timeout(10000)});
        const raw=await r.text();
        if(r.status!==200) throw Error(route+' returned '+r.status+' '+raw);
        return {status:r.status,contentType:r.headers.get('content-type'),body:raw};
    };
    // Stock's save route expects the per-character directory established by the UI.
    const folder=path.join(data,'default-user','chats','Alice'); mkdirSync(folder,{recursive:true});
    const save=await request('/api/chats/save',saved), get=await request('/api/chats/get',loaded);
    const file=readFileSync(path.join(folder,'afternoon.jsonl'));
    if(JSON.stringify(JSON.parse(get.body))!==JSON.stringify(turns)) throw Error('stock readback did not match saved turns');
    const evidence={schemaVersion:1,baseline:{version,commit},requests:{save:saved,get:loaded},responses:{save,get},jsonl:{body:file.toString('utf8'),bytes:file.length,sha256:createHash('sha256').update(file).digest('hex')}};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(evidence,null,2)+'\n');
} finally {
    if(child.exitCode===null) child.kill('SIGINT');
    const timer=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(timer);rmSync(dir,{recursive:true,force:true});}
}
