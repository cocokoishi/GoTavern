#!/usr/bin/env node
// Observe real, authenticated loopback admin deletions across stock process restarts.

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const [sourceArg,output,version]=process.argv.slice(2);
const sourceRoot=realpathSync(sourceArg),destination=path.resolve(output);
const pins={'1.19.0':['06bde939fb1e9c4c8d8641d810f0a916b5bce127','5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],'1.19.1':['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877']};
assert.ok(Object.hasOwn(pins,version));assert.ok(!existsSync(destination), 'capture output already exists');
const git=(...args)=>execFileSync('git',args,{cwd:sourceRoot,encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version][0]);assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(readFileSync(path.join(sourceRoot,'package.json'))).version,version);
assert.equal(sha256(readFileSync(path.join(sourceRoot,'package-lock.json'))),pins[version][1]);
assert.equal(realpathSync(path.join(sourceRoot,'node_modules')),path.join(sourceRoot,'node_modules'));
const COOKIE_SECRET='dot-synthetic-admin-delete-lifecycle-only';
const runtimeRoot = mkdtempSync(path.join(os.tmpdir(), 'gotavern-account-admin-oracle-'));
const dataRoot = path.join(runtimeRoot, 'data');
const configPath = path.join(runtimeRoot, 'config.yaml');
const logs = [];
let child;

function sha256(value) {
    return createHash('sha256').update(value).digest('hex');
}

function safeCleanup() {
    const resolved = path.resolve(runtimeRoot);
    const parent = path.resolve(os.tmpdir());
    if (path.dirname(resolved).toLowerCase() !== parent.toLowerCase()
        || !path.basename(resolved).startsWith('gotavern-account-admin-oracle-')) {
        throw new Error(`refusing to remove unexpected runtime path: ${resolved}`);
    }
    rmSync(resolved, { recursive: true, force: true });
}

async function choosePort() {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    return port;
}

async function stopServer() {
    if (!child || child.exitCode !== null) return;
    child.kill('SIGINT');
    await Promise.race([
        new Promise(resolve => child.once('exit', resolve)),
        new Promise(resolve => setTimeout(resolve, 5000)),
    ]);
    if (child.exitCode === null) child.kill();
}

async function request(url, method = 'GET', headers = {}, body) {
    const response = await fetch(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(10000) });
    let parsedBody = Buffer.from(await response.arrayBuffer()).toString('utf8');
    try {
        parsedBody = parsedBody ? JSON.parse(parsedBody) : null;
    } catch {
        // Retain non-JSON response bodies.
    }
    return { response, body: parsedBody };
}

function cookiesFrom(response) {
    if (typeof response.headers.getSetCookie !== 'function') throw new Error('Node fetch does not expose getSetCookie()');
    return response.headers.getSetCookie();
}

function cookieHeader(cookies) {
    return cookies.map(cookie => cookie.split(';', 1)[0]).join('; ');
}

function seedUser(key, value) {
    const file = path.join(dataRoot, '_storage', sha256(key));
    writeFileSync(file, JSON.stringify({ key, value }));
}

function startPinnedServer(port) {
    child = spawn(process.execPath, [
        'server.js', '--configPath', configPath, '--dataRoot', dataRoot,
        '--listenAddressIPv4', '127.0.0.1', '--enableIPv4', 'true', '--enableIPv6', 'false',
        '--listen', 'false', '--port', String(port), '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0',
    ], { cwd: sourceRoot, env: { ...process.env, NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => logs.push(chunk));
    child.stderr.on('data', chunk => logs.push(chunk));
}

async function waitForServer(origin) {
    const deadline = Date.now() + 180000;
    let lastError;
    while (Date.now() < deadline) {
        if (child.exitCode !== null) throw new Error(`pinned server exited before readiness:\n${logs.join('').slice(-10000)}`);
        try {
            const result = await request(`${origin}/login?noauto=1`);
            if (result.response.status === 200 && result.response.headers.get('content-type')?.includes('text/html')) return;
            lastError = new Error(`login page returned ${result.response.status}`);
        } catch (error) {
            lastError = error;
        }
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error(`pinned server at ${origin} did not become ready: ${lastError?.stack ?? 'none'}\n${logs.join('').slice(-10000)}`);
}

try {
    mkdirSync(path.join(dataRoot,'_storage'),{recursive:true});
    writeFileSync(path.join(dataRoot,'cookie-secret.txt'),COOKIE_SECRET);
    writeFileSync(configPath,'enableUserAccounts: true\nskipContentCheck: true\n');
    const handles=['retain-user','purge-user','sibling-user'];
    for(const handle of ['default-user',...handles]){
        seedUser('user:'+handle,{handle,name:handle,created:1700000000000,password:'',admin:handle==='default-user',enabled:true,salt:''});
        const dir=path.join(dataRoot,handle,'notes');mkdirSync(dir,{recursive:true});writeFileSync(path.join(dir,'sentinel.txt'),'Synthetic retained bytes: '+handle+'\n');
    }
    const observe=()=>Object.fromEntries(handles.map(handle=>{
        const file=path.join(dataRoot,handle,'notes','sentinel.txt');
        return [handle,{account:existsSync(path.join(dataRoot,'_storage',sha256('user:'+handle))),directory:existsSync(path.join(dataRoot,handle)),sentinel:existsSync(file)?sha256(readFileSync(file)):null}];
    }));
    const login=async()=>{
        const port=await choosePort(),origin='http://127.0.0.1:'+port;
        startPinnedServer(port);await waitForServer(origin);
        const csrf=await request(origin+'/csrf-token');const headers={'Content-Type':'application/json','X-CSRF-Token':csrf.body.token,Cookie:cookieHeader(cookiesFrom(csrf.response))};
        const session=await request(origin+'/api/users/login','POST',headers,JSON.stringify({handle:'default-user'}));assert.equal(session.response.status,200);
        headers.Cookie=cookieHeader(cookiesFrom(session.response));
        return body=>request(origin+'/api/users/delete','POST',headers,JSON.stringify(body));
    };
    let post=await login();const before=observe(),steps=[];
    for(const [i,body] of [{handle:'retain-user'},{handle:'retain-user',purge:false},{handle:'purge-user',purge:true},{handle:'purge-user',purge:false}].entries()){
        if(i===1||i===3){await stopServer();post=await login();assert.deepEqual(observe(),steps[i-1].state);}
        const res=await post(body),state=observe();steps.push({body,status:res.response.status,reply:res.body,state});
        assert.deepEqual(state['sibling-user'],before['sibling-user']);assert.equal(state['retain-user'].account,false);assert.equal(state['retain-user'].sentinel,before['retain-user'].sentinel);
    }
    assert.deepEqual(steps.map(x=>x.status),version==='1.19.1'?[204,404,204,404]:[204,204,204,204]);assert.equal(steps[2].state['purge-user'].directory,false);
    writeFileSync(destination,JSON.stringify({baseline:{version,commit:pins[version][0]},before,steps},null,2)+'\n',{flag:'wx'});
} finally {await stopServer();safeCleanup();}
