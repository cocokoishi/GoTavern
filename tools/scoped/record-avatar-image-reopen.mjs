#!/usr/bin/env node
// Observe thumbnail eviction and regeneration across two real authenticated stock boots.

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, realpathSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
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
const runtimeRoot = mkdtempSync(path.join(os.tmpdir(), 'gotavern-avatar-reopen-'));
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
        || !path.basename(resolved).startsWith('gotavern-avatar-reopen-')) {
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
    const handle='default-user',name='Garden Guide.png',user=path.join(dataRoot,handle);
    seedUser('user:'+handle,{handle,name:'Admin',admin:true,enabled:true,created:1700000000000,password:'',salt:''});
    const req=createRequire(path.join(sourceRoot,'package.json'));
    const {PNG}=req('pngjs'),jpeg=req('jpeg-js');
    const parser=await import(pathToFileURL(path.join(sourceRoot,'src/character-card-parser.js')));
    const rgba=(r,g,b)=>{const data=Buffer.alloc(32*40*4);for(let i=0;i<data.length;i+=4)data.set([r,g,b,255],i);return {width:32,height:40,data};};
    const info={spec:'chara_card_v2',spec_version:'2.0',data:{name:'Garden Guide',description:'傍晚的花园',first_mes:'Welcome!',tags:['garden'],extensions:{ordinaryFlag:true}}};
    const original=parser.write(PNG.sync.write(rgba(220,30,30)),JSON.stringify(info));
    const replacement=jpeg.encode(rgba(30,30,220),90).data;
    const card=path.join(user,'characters',name),cache=path.join(user,'thumbnails','avatar',name);
    mkdirSync(path.dirname(card),{recursive:true});writeFileSync(card,original);
    const login=async()=>{
        const port=await choosePort(),origin='http://127.0.0.1:'+port;startPinnedServer(port);await waitForServer(origin);
        const token=await request(origin+'/csrf-token');const headers={'X-CSRF-Token':token.body.token,Cookie:cookieHeader(cookiesFrom(token.response))};
        const session=await request(origin+'/api/users/login','POST',{...headers,'Content-Type':'application/json'},JSON.stringify({handle}));
        assert.equal(session.response.status,200);headers.Cookie=cookieHeader(cookiesFrom(session.response));return {origin,headers};
    };
    const preview=async({origin,headers})=>{
        const response=await fetch(origin+'/thumbnail?type=avatar&file='+encodeURIComponent(name),{headers,signal:AbortSignal.timeout(15000)});
        assert.equal(response.status,200);const raw=Buffer.from(await response.arrayBuffer());
        assert.ok(raw.equals(readFileSync(cache)));const png=raw[0]===137;
        const img=png?PNG.sync.read(raw):jpeg.decode(raw), offset=(Math.floor(img.height/2)*img.width+Math.floor(img.width/2))*4;
        const [r,g,b]=img.data.subarray(offset,offset+3);
        return {format:png?'png':'jpeg',width:img.width,height:img.height,tone:r>150&&b<110&&g<110?'red':b>150&&r<110&&g<110?'blue':'other'};
    };
    const session=await login(),before=await preview(session);assert.equal(before.tone,'red');
    const upload=new FormData();upload.set('avatar_url',name);upload.set('avatar',new Blob([replacement],{type:'image/jpeg'}),'replacement.jpg');
    const result=await fetch(session.origin+'/api/characters/edit-avatar',{method:'POST',headers:session.headers,body:upload,signal:AbortSignal.timeout(20000)});
    const reply=await result.text();assert.equal(result.status,200,reply);assert.ok(!existsSync(cache));
    await stopServer();const fresh=await login(),after=await preview(fresh);assert.equal(after.tone,'blue');
    const persisted=PNG.sync.read(readFileSync(card));const geometry=[persisted.width,persisted.height];
    const cardData=JSON.parse(parser.read(readFileSync(card))).data;assert.deepEqual(cardData,info.data);
    const again=await preview(fresh);assert.deepEqual(again,after);
    writeFileSync(destination,JSON.stringify({baseline:{version,commit:pins[version][0]},name,original:original.toString('base64'),replacement:Buffer.from(replacement).toString('base64'),before,status:result.status,reply,cacheRemoved:true,after,again,geometry,cardData},null,2)+'\n',{flag:'wx'});
}finally{await stopServer();safeCleanup();}
