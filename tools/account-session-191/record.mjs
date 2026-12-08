// Ordinary 1.19.1 account session only. Does not exercise/relabel the historical
// full account-session oracle. No providers, browser, or external traffic.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { choosePort, startPinnedServer } from '../node-stock-tree/lib.mjs';

const [upstream, outputRoot] = process.argv.slice(2);
assert.ok(upstream && outputRoot && process.argv.length === 4, 'usage: node tools/account-session-191/record.mjs <official-1.19.1-release-checkout> <output-root>');
const git = (...args) => execFileSync('git', args, { cwd: upstream, encoding:'utf8' }).trim();
const pin = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
assert.equal(git('rev-parse','HEAD'), pin);
assert.equal(git('rev-parse','--abbrev-ref','HEAD'), 'release');
assert.equal(git('status','--porcelain','--untracked-files=no'), '');
Object.assign(process.env,{ GIT_CONFIG_COUNT:'1', GIT_CONFIG_KEY_0:'core.abbrev', GIT_CONFIG_VALUE_0:'9' });
const root = await mkdtemp(path.join(os.tmpdir(),'gotavern-account191-'));
let server;
try {
    const dataRoot = path.join(root,'data'), configPath = path.join(root,'config.yaml');
    await mkdir(dataRoot); await writeFile(configPath,'enableUserAccounts: true\nskipContentCheck: true\n');
    const port = await choosePort(), origin = 'http://127.0.0.1:'+port;
    server = await startPinnedServer({ sourceRoot:path.resolve(upstream), runtimeRoot:root, dataRoot, configPath, port });
    const steps = {};
    const jar = new Map();
    let token;
    async function request(name, route, method='GET', body) {
        const headers={'Accept-Encoding':'identity'};
        if(jar.size) headers.Cookie=[...jar].map(([k,v])=>k+'='+v).join('; ');
        if(token && method==='POST') headers['X-CSRF-Token']=token;
        if(body!==undefined) headers['Content-Type']='application/json';
        const res=await fetch(origin+route,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(10000)});
        const bytes=Buffer.from(await res.arrayBuffer()), cookies=res.headers.getSetCookie();
        for (const value of cookies) {
            const pair=value.split(';',1)[0], i=pair.indexOf('=');
            jar.set(pair.slice(0,i),pair.slice(i+1));
        }
        const step=steps[name]={status:res.status, contentType:res.headers.get('content-type')??'', location:res.headers.get('location')??'', cookies:cookies.length};
        if (name==='csrf') {
            token=JSON.parse(bytes).token; assert.match(token,/^[a-f0-9]{64}$/); step.tokenBytes=Buffer.byteLength(token);
        } else if(name==='userList') {
            const list=JSON.parse(bytes);assert.ok(Array.isArray(list) && list.length>0);
            for(const user of list) {assert.ok(Number.isFinite(user.created));user.created='<timestamp>';}
            step.json=list;
        } else if(name==='signedInVersion') {
            step.json=JSON.parse(bytes); assert.equal(step.json.pkgVersion,'1.19.1'); assert.equal(step.json.gitRevision,pin.slice(0,9)); assert.equal(step.json.gitBranch,'release');
        } else { step.bytes=bytes.length;step.sha256=createHash('sha256').update(bytes).digest('hex'); }
        return res.status;
    }
    assert.equal(await request('anonymousRoot','/'),302);
    assert.equal(await request('anonymousVersion','/version'),403);
    assert.equal(await request('loginPage','/login?noauto=1'),200);
    assert.equal(await request('csrf','/csrf-token'),200);
    assert.equal(await request('userList','/api/users/list','POST',{}),200);
    assert.equal(await request('login','/api/users/login','POST',{handle:'default-user'}),200);
    assert.equal(await request('signedInVersion','/version'),200);
    assert.equal(await request('ping','/api/ping','POST'),204);
    const folder=path.join(outputRoot,'tests','oracle','1.19.1');await mkdir(folder,{recursive:true});
    await writeFile(path.join(folder,'account-session-ordinary.json'),JSON.stringify({schemaVersion:1,baseline:{version:'1.19.1',commit:pin},steps},null,2)+'\n');
} finally { try { if(server) await server.stop(); } finally { await rm(root,{recursive:true,force:true}); } }
