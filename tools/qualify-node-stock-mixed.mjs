// Optional bounded qualification of a real 4–32 account Node -> Go -> Node -> Go hand-back.
// This is not a timed soak, a browser test, or a substitute for a required release gate.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PINNED_COMMIT, PinnedSession, choosePort, startPinnedServer, sha256, pinnedCheckoutStatus } from './node-stock-tree/lib.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const USAGE = 'node tools/qualify-node-stock-mixed.mjs --pinned DIR --binary FILE --work NEW_DIR [--users 4..32] [--waves 1..64] [--inject-disk-mismatch]';

function positiveInt(value, name, min, max) {
    const number = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < min || number > max) {
        throw Error(`${name} must be an integer between ${min} and ${max}`);
    }
    return number;
}

function readOptions(args) {
    const { values } = parseArgs({
        args,
        options: {
            help: { type: 'boolean' },
            pinned: { type: 'string' },
            binary: { type: 'string' },
            work: { type: 'string' },
            users: { type: 'string', default: '32' },
            waves: { type: 'string', default: '24' },
            'inject-disk-mismatch': { type: 'boolean' },
        },
        strict: true,
    });
    if (values.help) return null;
    if (!values.pinned || !values.binary || !values.work) throw Error('--pinned, --binary and a new --work directory are required');
    return { pinned: path.resolve(values.pinned), binary: path.resolve(values.binary), base: path.resolve(values.work),
        users: positiveInt(values.users, '--users', 4, 32), waves: positiveInt(values.waves, '--waves', 1, 64),
        injectDiskMismatch: values['inject-disk-mismatch'] ?? false };
}

async function runProbe({ pinned, binary, base, users, waves, injectDiskMismatch }) {
    assert.equal(process.platform, 'linux', 'this probe requires Linux process shutdown semantics');
    // No providers or proxy requests. The only clients and servers in this probe use loopback.
    for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']) delete process.env[name];
    process.env.NODE_USE_ENV_PROXY = '0';
    process.env.NO_PROXY = '127.0.0.1,localhost,::1,.invalid';
    const git = (work, ...args) => execFileSync('git', ['-C', work, ...args], { encoding: 'utf8' }).trim();
    const commit = git(ROOT, 'rev-parse', 'HEAD');
    const cleanTree = () => git(ROOT, 'status', '--porcelain', '--untracked-files=no');
    assert.equal(cleanTree(), '', 'GoTavern checkout has tracked modifications');
    assert.equal(git(pinned, 'rev-parse', 'HEAD'), PINNED_COMMIT, 'wrong SillyTavern revision');
    assert.deepEqual(await pinnedCheckoutStatus(pinned), [], 'pinned checkout is not pristine');
    const build = execFileSync('go', ['version', '-m', binary], { encoding: 'utf8' });
    const buildSettings = new Map([...build.matchAll(/^\s*build\t([^=\r\n]+)=([^\r\n]+)$/gm)]
        .map(([, key, value]) => [key, value]));
    assert.equal(buildSettings.get('vcs'), 'git');
    assert.equal(buildSettings.get('vcs.revision'), commit, 'binary is from a different revision');
    assert.equal(buildSettings.get('vcs.modified'), 'false', 'binary was built from a modified checkout');
    const binarySha256 = sha256(await fs.readFile(binary));
    await fs.mkdir(base); // Refuses existing directories; never takes an existing data tree as input.
    const tree = path.join(base, 'tree');
    const dataRoot = path.join(tree, 'data');
    const configPath = path.join(tree, 'config.yaml');
    const fixtureUser = path.join(dataRoot, 'node-origin');
    const handles = Array.from({ length: users }, (_, i) => 'roundtrip' + i);
    const report = path.join(base, 'mixed-roundtrip.json');
    const out = { schema: 1, qualification: 'bounded-mixed-round-trip', ok: false, commit, pinned: PINNED_COMMIT,
        binarySha256, accounts: users, requestedWaves: waves, injectDiskMismatch,
        acknowledgements: { go: 0, node: 0, nodeSeed: 0 }, readChecks: { firstGo: 0, duringGo: 0, node: 0, rebootedGo: 0 },
        staticChecks: 0, staticModes: {}, originalFiles: 0, diskChecks: 0, waves: 0, workSeconds: 0,
        startsAt: new Date().toISOString(), fixture: null, phase: 'fixture' };
    let node, go;
    function saveReport() {
        return fs.writeFile(report, JSON.stringify(out, null, 2) + '\n', { flag: 'wx' });
    }
    async function all(tasks) {
        const settled = await Promise.allSettled(tasks);
        const rejected = settled.find(result => result.status === 'rejected');
        if (rejected) throw rejected.reason;
    }
    try {
        // Start with a fresh stock tree written by the real pinned Node server, not a Go-only fixture.
        execFileSync(process.execPath, [path.join(ROOT, 'tools/build-node-stock-tree.mjs'), '--pinned', pinned,
            '--out', tree, '--report', path.join(base, 'fixture.json'), '--manifest', path.join(base, 'manifest.json')],
        { cwd: ROOT, encoding: 'utf8', timeout: 160_000, maxBuffer: 2 ** 20, stdio: ['ignore', 'ignore', 'pipe'] });
        const fixture = JSON.parse(await fs.readFile(path.join(base, 'fixture.json'), 'utf8'));
        assert.equal(fixture.ok, true, 'stock fixture did not pass');
        out.fixture = { files: fixture.tree.fileCount, sha256: fixture.tree.sha256,
            normalisedSha256: fixture.tree.normalisedSha256 };
        return await roundTrip();
    } catch (error) {
        out.ok = false;
        out.failure = { name: error.name, message: String(error.message).slice(0, 600) };
        out.finishedAt = new Date().toISOString();
        await saveReport();
        throw error;
    } finally {
        if (go) { go.child.kill('SIGKILL'); await go.exit; }
        if (node) await node.stop();
    }

    async function roundTrip() {
        const password = 'fixture-loopback-roundtrip';
        const card = 'Roundtrip Card';
        const file_name = '同名聊天 📖';
        const endpoint = {avatar_url:card+'.png',file_name};
        const digest = async file => sha256(await fs.readFile(file));
        async function originalState(){
            const found = [];
            async function walk(dir){
                const entries = await fs.readdir(dir,{withFileTypes:true});
                for (const e of entries){
                    const file=path.join(dir,e.name);
                    if(e.isDirectory()) await walk(file);
                    if(e.isFile() && (e.name.endsWith('.png') || e.name.endsWith('.jsonl') || e.name.endsWith('.json'))) {
                        found.push([path.relative(fixtureUser,file),await digest(file)]);
                    }
                }
            }
            for(const name of ['characters','chats','worlds','groups','group chats']) await walk(path.join(fixtureUser,name));
            found.sort(([a],[b])=>a.localeCompare(b));
            return found;
        }
        const original=await originalState();
        assert.ok(original.length>=10);
        async function startNode(port=0){
            if(!port) port=await choosePort();
            return startPinnedServer({sourceRoot:pinned,runtimeRoot:tree,dataRoot,configPath,port,readinessSeconds:40});
        }
        async function startGo(port) {
            const origin = 'http://127.0.0.1:' + port;
            let logs = '';
            let spawnError;
            const child = spawn(binary, ['start', '--port', String(port), '--dataRoot', dataRoot, '--configPath', configPath,
                '--browserLaunchEnabled', 'false', '--listen', 'false', '--enableIPv4', 'true', '--enableIPv6', 'false',
                '--listenAddressIPv4', '127.0.0.1', '--heartbeatInterval', '0'], { cwd: tree, stdio: ['ignore', 'pipe', 'pipe'] });
            const exit = once(child, 'close').catch(error => {
                spawnError = error;
                return [null, null];
            });
            const appendLog = chunk => { logs = (logs + String(chunk)).slice(-8000); };
            child.stdout.on('data', appendLog);
            child.stderr.on('data', appendLog);
            const deadline = performance.now() + 40_000;
            while (performance.now() < deadline) {
                if (spawnError || child.exitCode !== null || child.signalCode) break;
                if (logs.includes('Ready: GoTavern is serving at ' + origin + '/')) {
                    try {
                        const response = await fetch(origin + '/login?noauto=1', { signal: AbortSignal.timeout(1000) });
                        const ready = response.status === 200 && response.headers.get('content-type')?.includes('text/html');
                        await response.arrayBuffer();
                        if (ready) return { child, origin, exit };
                    } catch { /* retry within the startup deadline */ }
                }
                await sleep(100);
            }
            if (!spawnError && child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
            await exit;
            throw Error('Go did not boot: ' + (spawnError?.message ?? logs.slice(-1200)));
        }
        const assets = await Promise.all(['/style.css','/script.js'].map(async route =>
            [route, await fs.readFile(path.join(tree,'public',route.slice(1)))]));
        async function compareStatic(session, h, wave){
            const seq = Number(h.slice('roundtrip'.length)) + wave;
            const [route, fixture] = assets[seq % assets.length];
            const mode = ['GET','HEAD','RANGE'][Math.floor(seq / assets.length) % 3];
            const response = await fetch(session.origin + route, {
                method: mode === 'HEAD' ? 'HEAD' : 'GET',
                headers:{cookie: session.cookieHeader(), 'accept-encoding':'identity',
                    ...(mode === 'RANGE' ? {range:'bytes=16-111'} : {})},
                signal:AbortSignal.timeout(20_000),
            });
            const got=Buffer.from(await response.arrayBuffer());
            const expected=mode==='HEAD' ? Buffer.alloc(0) : mode==='RANGE' ? fixture.subarray(16,112) : fixture;
            assert.equal(response.status,mode==='RANGE'?206:200,mode+' '+route);
            assert.ok(got.equals(expected),mode+' '+route+' bytes');
            assert.equal(response.headers.get('content-length'),String(mode==='HEAD'?fixture.length:expected.length));
            if(mode==='RANGE') assert.equal(response.headers.get('content-range'),'bytes 16-111/'+fixture.length);
            out.staticChecks++;
            const key=mode+' '+route;
            out.staticModes[key]=(out.staticModes[key]??0)+1;
        }
        const WORLD='共享 世界';
        async function loginAll(origin){
            const sessions=[];
            for (const handle of handles) {
                const s=new PinnedSession(origin,handle);
                assert.equal((await s.login(handle,password)).status,200);
                assert.equal((await s.getJSON('/api/users/me')).handle,handle);
                sessions.push([handle,s]);
            }
            return sessions;
        }
        const expect = new Map();
        function payload(handle,wave){
            const id=handle+'-wave-'+wave;
            const settings={username:handle,roundtrip:{id,scale:wave,unicode:'灯🌙',text:(id+'!').repeat(5000)},
                extension_settings:{roundtrip:{enabled:true,modes:['read','write']}}};
            const metadata={user_name:handle,character_name:card,chat_metadata:{integrity:'fixture-'+handle,id,unicode:'灯🌙'}};
            const messages=Array.from({length:128},(_,i)=>({
                name:i%2 ? card:handle,is_user:i%2===0,is_system:false,
                send_date:'2026-10-01T12:00:00.000Z',
                mes:id+'/row/'+i+' '+('记录-'+i+' ').repeat(96),extra:{ordinaryFlag:i%3===0},
            }));
            messages[127].swipes=[messages[127].mes,'alternative '+id];
            messages[127].swipe_id=0;
            const world={name:WORLD,entries:{0:{uid:0,key:['灯',handle],content:id+' 世界书🌸',disable:false,position:0,extensions:{owner:handle}}}, unknown:{type:'third-party',id}};
            return {settings,chat:[metadata,...messages],world};
        }
        async function save(s,values,subject){
            const rsp=await s.post('/api/settings/save',values.settings);
            assert.equal(rsp.status,200);assert.equal(rsp.json?.result,'ok');
            const chat=await s.post('/api/chats/save',{...endpoint,chat:values.chat});
            assert.equal(chat.status,200);assert.equal(chat.json?.ok,true);
            const world=await s.post('/api/worldinfo/edit',{name:WORLD,data:values.world});
            assert.equal(world.status,200);
            out.acknowledgements[subject]+=3;
        }
        async function check(s,values,phase){
            const actual=await s.postJSON('/api/settings/get',{});
            assert.deepEqual(JSON.parse(actual.settings),values.settings,'settings data '+s.label);
            const rows=await s.postJSON('/api/chats/get',endpoint);
            assert.deepEqual(rows,values.chat,'chat data '+s.label);
            const world=await s.postJSON('/api/worldinfo/get',{name:WORLD});
            assert.deepEqual(world,values.world,'world data '+s.label);
            out.readChecks[phase]+=3;
        }
        async function cleanGoStop(){
            assert.equal(go.child.kill('SIGTERM'),true);
            const result = await Promise.race([go.exit, sleep(8000, null, { ref: false })]);
            assert.deepEqual(result, [0, null], 'Go did not stop gracefully');
            go = null;
        }
        async function checkDisk(h,values){
            const userDir=path.join(dataRoot,h);
            const settings=JSON.parse(await fs.readFile(path.join(userDir,'settings.json'),'utf8'));
            const chat=(await fs.readFile(path.join(userDir,'chats',card,file_name+'.jsonl'),'utf8')).trim().split('\n').map(row=>JSON.parse(row));
            const world=JSON.parse(await fs.readFile(path.join(userDir,'worlds',WORLD+'.json'),'utf8'));
            assert.deepEqual(settings,values.settings,'disk settings '+h);
            assert.deepEqual(chat,values.chat,'disk chat '+h);
            assert.deepEqual(world,values.world,'disk world '+h);
            out.diskChecks+=3;
        }
        out.phase = 'node-seed';
            node=await startNode();
            const port=node.port;
            const admin=new PinnedSession(node.origin,'synthetic administrator');
            await admin.login('default-user','');
            for(const handle of handles){
                const created=await admin.postJSON('/api/users/create',{handle,name:handle,password});
                assert.equal(created.handle,handle);
                await fs.mkdir(path.join(dataRoot,handle,'chats',card),{recursive:true});
            }
            await all((await loginAll(node.origin)).map(async ([h,s])=>{
                const values=payload(h,0); await all([save(s,values,'nodeSeed'),compareStatic(s,h,0)]);
                expect.set(h,values);
            }));
            assert.deepEqual(await node.stop(),{signal:'SIGINT',exitCode:0});node=null;
            out.phase = 'go-workload';
            go=await startGo(port);
            const goSessions=await loginAll(go.origin);
            await all(goSessions.map(([h,s])=>check(s,expect.get(h),'firstGo')));
            const started=performance.now();
            for(let wave=1;wave<=waves;wave++){
                await all(goSessions.map(async ([h,s])=>{
                    const values=payload(h,wave); await all([save(s,values,'go'),compareStatic(s,h,wave)]);
                    await check(s,values,'duringGo');
                    expect.set(h,values);
                }));
                out.waves=wave;
                if(wave%6===0) console.log('WAVE',wave,'writes',out.acknowledgements.go,'reads',out.readChecks.duringGo,'static',out.staticChecks);
            }
            out.workSeconds=(performance.now()-started)/1000;
            await cleanGoStop();
            out.phase = 'after-go-disk';
            if (injectDiskMismatch) {
                // Negative control: modify a single synthetic file only after the server has fully stopped.
                const filename = path.join(dataRoot, handles[0], 'worlds', WORLD + '.json');
                const mutation = JSON.parse(await fs.readFile(filename, 'utf8'));
                mutation.unknown.id = 'deliberately-wrong-account-marker';
                await fs.writeFile(filename, JSON.stringify(mutation));
            }
            await all(handles.map(h=>checkDisk(h,expect.get(h))));
            assert.equal(injectDiskMismatch, false, 'negative control was not caught by the disk comparator');
            out.phase = 'node-reads-go';
            node=await startNode(port);
            const nodeSessions=await loginAll(node.origin);
            await all(nodeSessions.map(([h,s])=>check(s,expect.get(h),'node')));
            await all(nodeSessions.map(async([h,s])=>{
                const old=expect.get(h), id=h+'-written-by-node';
                old.settings.roundtrip.nodeContinuation=id;
                old.world.unknown.nodeContinuation=id;
                old.chat.push({name:h,is_user:true,mes:id,send_date:'2026-10-01T12:01:00.000Z',extra:{}});
                await all([save(s,old,'node'),compareStatic(s,h,waves+1)]);
            }));
            assert.deepEqual(await node.stop(),{signal:'SIGINT',exitCode:0});node=null;
            out.phase = 'go-reads-node';
            go=await startGo(port);
            await all((await loginAll(go.origin)).map(async ([h,s])=>{
                await all([check(s,expect.get(h),'rebootedGo'),compareStatic(s,h,waves+2)]);
            }));
            await cleanGoStop();
            await all(handles.map(h=>checkDisk(h,expect.get(h))));
            assert.equal(Object.keys(out.staticModes).length, 6);
            assert.equal(out.staticChecks, users * (waves + 3));
            assert.equal(out.diskChecks, users * 6);
            assert.deepEqual(out.acknowledgements, { go: users * waves * 3, node: users * 3, nodeSeed: users * 3 });
            assert.deepEqual(out.readChecks, { firstGo: users * 3, duringGo: users * waves * 3, node: users * 3, rebootedGo: users * 3 });
            const after=await originalState();
            assert.deepEqual(after,original);
            assert.deepEqual(await pinnedCheckoutStatus(pinned),[]);
            assert.equal(git(ROOT, 'rev-parse', 'HEAD'), commit, 'GoTavern revision changed during the probe');
            assert.equal(cleanTree(), '', 'GoTavern checkout changed during the probe');
            assert.equal(sha256(await fs.readFile(binary)), binarySha256, 'GoTavern binary changed during the probe');
            out.originalFiles=original.length;
            out.finishedAt=new Date().toISOString();
            out.ok=true;
            out.phase = 'complete';
            await saveReport();
            console.log(JSON.stringify(out));
    }
}

let options;
try {
    options = readOptions(process.argv.slice(2));
} catch (error) {
    console.error(error.message);
    console.error(USAGE);
    process.exitCode = 2;
}
if (options === null) console.log(USAGE);
if (options) {
    try {
        await runProbe(options);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
