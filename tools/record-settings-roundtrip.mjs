// Read only the genuine stock settings router; no providers, browser, real
// accounts or remote peers. A second process reopens the same temporary data.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [checkout, out, phase, workspace] = process.argv.slice(2);
if (!checkout || !out || ![4, 6].includes(process.argv.length)) throw Error('usage: node tools/record-settings-roundtrip.mjs <stock checkout> <output JSON>');
const root = realpathSync(checkout);
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
const commit = git('rev-parse', 'HEAD');
const version = new Map([['06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.0'],['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','1.19.1']]).get(commit);
if (!version || JSON.parse(readFileSync(path.join(root,'package.json'))).version !== version ||
    realpathSync(path.join(root,'node_modules')) !== path.join(root,'node_modules')) throw Error('expected genuine checkout and physical dependencies');
git('diff','--quiet','HEAD','--');
const seed = '{"userName":"Initial","unknown_extension":{"keep":true}}\n';
const first = { userName:'椰子 ☕', extension_settings:{future_plugin:{enabled:false, sequence:[3,null,'初雪'], text:'line one\nline two'}}, untouched:{tag:'unknown'} };
const second = { ...first, userName:'Ren', extension_settings:{future_plugin:{...first.extension_settings.future_plugin,enabled:true}}, added:'★' };
if (phase === undefined) {
    const scratch = mkdtempSync(path.join(tmpdir(),'stock-settings-roundtrip-'));
    try {
        const steps = [];
        for (const stage of ['write','reopen']) {
            const result=path.join(scratch,stage+'.json');
            execFileSync(process.execPath,[fileURLToPath(import.meta.url),root,result,stage,scratch],{stdio:['ignore','ignore','inherit']});
            steps.push(...JSON.parse(readFileSync(result,'utf8')));
        }
        mkdirSync(path.dirname(out),{recursive:true});
        writeFileSync(out,JSON.stringify({schemaVersion:1,baseline:{version,commit},scope:'settings member and saved file; separate stock router processes; no preset or snapshot comparison',seed,steps},null,2)+'\n');
    } finally { rmSync(scratch,{recursive:true,force:true}); }
} else {
    assert.ok(['write','reopen'].includes(phase));
    const stock = file => import(pathToFileURL(path.join(root,file)).href);
    globalThis.DATA_ROOT=path.join(workspace,'data');
    const config = path.join(workspace,'config.yaml'); writeFileSync(config,'{}\n');
    (await stock('src/util.js')).setConfigFilePath(config);
    const directories = (await stock('src/users.js')).getUserDirectories('default-user');
    for (const dir of Object.values(directories)) mkdirSync(dir,{recursive:true});
    const settings=path.join(directories.root,'settings.json');
    if (phase==='write') writeFileSync(settings,seed);
    const express=createRequire(path.join(root,'package.json'))('express');
    const app=express(); app.use(express.json()); app.use((req,res,next)=>{req.user={profile:{handle:'default-user'},directories};next();});
    app.use('/api/settings',(await stock('src/endpoints/settings.js')).router);
    const server=app.listen(0,'127.0.0.1'); await once(server,'listening');
    const steps=[];
    async function post(route,input) {
        const request=JSON.stringify(input);
        const r=await fetch('http://127.0.0.1:'+server.address().port+route,{method:'POST',headers:{'content-type':'application/json'},body:request});
        const body=await r.json(); assert.equal(r.status,200);
        const observed=route.endsWith('/get') ? body.settings : body;
        const disk=readFileSync(settings,'utf8');
        if (route.endsWith('/get')) assert.equal(observed,disk); else {assert.deepEqual(observed,{result:'ok'});assert.deepEqual(JSON.parse(disk),input);}
        steps.push({phase,route,request,status:r.status,contentType:r.headers.get('content-type'),observed,disk});
    }
    try {
        await post('/api/settings/get',{});
        await post('/api/settings/save',phase==='write'?first:second);
        await post('/api/settings/get',{});
        writeFileSync(out,JSON.stringify(steps));
    } finally {await new Promise(resolve=>server.close(resolve));}
    // Stock's throttled autosave need not keep a dedicated recording process alive.
    process.exit(0);
}
