// Record ordinary groups and group-chat routes, not authentication, full boot,
// browser behavior or backups. Only the stock Express routers are mounted;
// all requests use loopback and synthetic data in a disposable directory.
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout, out] = process.argv.slice(2);
if (!checkout || !out || process.argv.length !== 4) throw Error('usage: node tools/record-group-lifecycle.mjs <stock checkout> <output JSON>');
const root = realpathSync(checkout);
const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const commit = git('rev-parse','HEAD');
const version = new Map([['06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.0'],['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','1.19.1']]).get(commit);
if (!version || JSON.parse(readFileSync(path.join(root,'package.json'))).version !== version ||
    realpathSync(path.join(root,'node_modules')) !== path.join(root,'node_modules')) throw Error('wrong upstream checkout or nonphysical dependencies');
git('diff','--quiet','HEAD','--');
const scratch = mkdtempSync(path.join(tmpdir(),'ordinary-groups-'));
const fromStock = file => import(pathToFileURL(path.join(root,file)).href);
let server;
try {
    const config=path.join(scratch,'config.yaml');
    writeFileSync(config,'backups:\n  chat:\n    enabled: false\n');
    (await fromStock('src/util.js')).setConfigFilePath(config);
    const express=createRequire(path.join(root,'package.json'))('express');
    const directories=Object.fromEntries(['groups','groupChats','backups'].map(name=>[name,path.join(scratch,name)]));
    for(const dir of Object.values(directories)) mkdirSync(dir);
    const app=express(); app.use(express.json());
    app.use((req,res,next)=>{req.user={profile:{handle:'default-user'},directories};next();});
    app.use('/api/groups',(await fromStock('src/endpoints/groups.js')).router);
    app.use('/api/chats',(await fromStock('src/endpoints/chats.js')).router);
    server=app.listen(0,'127.0.0.1'); await once(server,'listening');
    const origin='http://127.0.0.1:'+server.address().port;
    const steps=[]; let id;
    async function post(route,input) {
        const request=JSON.stringify(input);
        const response=await fetch(origin+route,{method:'POST',headers:{'content-type':'application/json'},body:request.replaceAll('$GROUP',id??'$GROUP')});
        const body=await response.json(); if(response.status!==200) throw Error(route+': '+JSON.stringify(body));
        if(route==='/api/groups/create') {
            id=body.id;
            if(typeof id!=='string'||!/^\d{13}$/.test(id)) throw Error('expected stock generated id');
        }
        if(route==='/api/groups/all') {
            if(body.length!==1 || !Number.isFinite(body[0].date_added) || new Date(body[0].date_added).toISOString()!==body[0].create_date) throw Error('invalid group birthtime derivation');
            body[0].date_added='$BIRTH';body[0].create_date='$BIRTH_ISO';
            if(body[0].chat_size>0){if(!(body[0].date_last_chat>0)) throw Error('missing latest chat time'); body[0].date_last_chat='$MTIME';}
        }
        steps.push({route,request,status:response.status,contentType:response.headers.get('content-type'),body:JSON.parse(JSON.stringify(body).replaceAll(JSON.stringify(id),JSON.stringify('$GROUP')))});
    }
    const chatId='evening';
    await post('/api/groups/create',{name:'茶会',members:['Aya.png','Ren.png'],chat_id:chatId,chats:[chatId]});
    await post('/api/groups/all',{});
    await post('/api/groups/edit',{id:'$GROUP',name:'茶会 · 第二幕',members:['Ren.png','Aya.png'],chat_id:chatId,chats:[chatId],extension_state:{theme:'月'}});
    const chat=[{user_name:'unused',character_name:'unused',chat_metadata:{note:'夕方'}},{name:'Aya',is_user:false,mes:'おかえり ☕'}];
    await post('/api/chats/group/save',{id:chatId,chat});
    await post('/api/chats/group/get',{id:chatId});
    chat.push({name:'User',is_user:true,mes:'你好\n第二行'});
    await post('/api/chats/group/save',{id:chatId,chat});
    await post('/api/chats/group/get',{id:chatId});
    await post('/api/groups/all',{});
    const disk={group:readFileSync(path.join(directories.groups,id+'.json'),'utf8').replaceAll(id,'$GROUP'),chat:readFileSync(path.join(directories.groupChats,chatId+'.jsonl'),'utf8')};
    mkdirSync(path.dirname(out),{recursive:true});
    writeFileSync(out,JSON.stringify({schemaVersion:1,baseline:{version,commit},scope:'stock mounted routers; same-process reads from disk',steps,disk},null,2)+'\n');
} finally {
    if(server) await new Promise(resolve=>server.close(resolve));
    rmSync(scratch,{recursive:true,force:true});
}
