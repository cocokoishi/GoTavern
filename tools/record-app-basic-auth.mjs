// node tools/record-app-basic-auth.mjs <stock release checkout> <output.json>
// Synthetic account, ordinary loopback requests only. No forwarded headers.
import {execFileSync, spawn} from 'node:child_process';
import {createHash, scryptSync} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFile, mkdtemp, writeFile, mkdir, rm, lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

const [src, output] = process.argv.slice(2,4).map(x => path.resolve(x));
const scope = process.argv[4] === '--scope';
if (process.argv.length !== (scope ? 5 : 4)) throw Error('expected CHECKOUT OUTFILE [--scope]');
const git = (...args) => execFileSync('git', args, {cwd:src,encoding:'utf8'}).trim();
const version = JSON.parse(await readFile(path.join(src,'package.json'))).version;
const commit = git('rev-parse','HEAD');
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
if (pins[version] !== commit || git('branch','--show-current') !== 'release' ||
    !(await lstat(path.join(src,'node_modules'))).isDirectory()) throw Error('expected stock release with its own installed dependencies');
// A partial object graph can make upstream's git.show fail silently and return a null date.
const expectedDate = git('show','-s','--format=%ci','HEAD');
const hash = body => createHash('sha256').update(body).digest('hex');
const outputData = {baseline:{version,commit}, observations:{}};
async function measure(mode) {
    const tmp = await mkdtemp(path.join(tmpdir(),'gotavern-auth-'));
    let child, stopped;
    try {
        const data = path.join(tmp,'data');
        const config = path.join(tmp,'config.yaml');
        await mkdir(data);
        const perUser = mode === 'perUser';
        if (perUser) {
            const storage = createRequire(path.join(src,'package.json'))('node-persist');
            await storage.init({dir:path.join(data,'_storage'),ttl:false,expiredInterval:0,writeQueue:false});
            const password = scryptSync('local-only','fixture-salt',64).toString('base64');
            await storage.setItem('user:alice',{handle:'alice',name:'Alice',admin:true,enabled:true,created:1700000000000,salt:'fixture-salt',password});
        }
        await writeFile(config, `listen: true\nlistenAddress:\n  ipv4: 127.0.0.1\nprotocol:\n  ipv4: true\n  ipv6: false\nwhitelistMode: true\nbasicAuthMode: ${mode !== 'off'}\nbasicAuthUser:\n  username: fixture\n  password: local-only\nenableUserAccounts: ${perUser}\nperUserBasicAuth: ${perUser}\n`);
        const listener = net.createServer();
        listener.listen(0,'127.0.0.1'); await once(listener,'listening');
        const {port} = listener.address(); await new Promise(done=>listener.close(done));
        child = spawn(process.execPath,['server.js','--port',String(port),'--configPath',config,'--dataRoot',data,'--browserLaunchEnabled','false','--heartbeatInterval','0'],{
            cwd:src,stdio:'ignore',env:{...process.env,GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'core.abbrev',GIT_CONFIG_VALUE_0:'9'}
        });
        stopped = once(child,'exit');
        for(let i=0;;i++){
            if(child.exitCode !== null || i >= 1200) throw Error('server failed to start');
            const socket = net.connect(port,'127.0.0.1');
            try { await once(socket,'connect'); break; } catch { await delay(100); } finally { socket.destroy(); }
        }
        const origin = 'http://127.0.0.1:'+port;
        const headers = {Authorization:'Basic '+Buffer.from((perUser?'alice':'fixture')+':local-only').toString('base64')};
        if(perUser){
            const login = await fetch(origin+'/login',{headers,redirect:'manual'});
            const cookies = login.headers.getSetCookie();
            if(login.status!==302 || cookies.length!==2) throw Error('expected ordinary account session');
            headers.Cookie = cookies.map(c=>c.split(';')[0]).join('; ');
        }
        for(const [name,h,expected] of mode==='global'?[['valid',headers,200],['missing',{},401]]:[[perUser?'afterLogin':'anonymous',perUser?headers:{},200]]){
            const r = await fetch(origin+'/version',{headers:h,redirect:'manual'});
            const bytes = Buffer.from(await r.arrayBuffer());
            if(r.status!==expected) throw Error(name+': '+r.status);
            if(expected === 200) {
                const identity = JSON.parse(bytes);
                if(identity.commitDate !== expectedDate || identity.gitBranch !== 'release' ||
                   identity.gitRevision !== commit.slice(0,9) || identity.pkgVersion !== version) throw Error(name+': noncanonical stock identity');
            }
            const stable = Object.fromEntries([...r.headers].filter(([k])=>!['connection','date','keep-alive','x-response-time'].includes(k)));
            outputData.observations[name]={headers:stable,status:r.status,contentType:r.headers.get('content-type'),bytes:bytes.length,sha256:hash(bytes),body:bytes.toString()};
        }
    } finally {
        if(child){ child.kill(); await stopped; }
        await rm(tmp,{recursive:true,force:true});
    }
}
if (scope && version !== '1.19.1') throw Error('the scoped recording requires 1.19.1');
for (const mode of scope ? ['global','off'] : ['global','off','perUser']) await measure(mode);
let result = outputData;
if (scope) {
    // The earlier scope records the unmodified HTTP bytes and the challenge
    // separately. Both are measured on this boot, with no saved capture as input.
    const observed = ({status,contentType,headers,bytes,sha256,body}) => ({
        status, type: contentType, challenge: headers['www-authenticate'] ?? null, bytes, sha256, body,
    });
    const { valid, missing, anonymous } = outputData.observations;
    result = {
        upstream: commit,
        node: process.version,
        lock: hash(await readFile(path.join(src, 'package-lock.json'))),
        scope: 'Loopback GET /version, stock SillyTavern 1.19.1, synthetic credentials, no forwarded headers. Not the active Go version oracle. Canonical release checkout with core.abbrev=9.',
        observations: {
            'node-enabled': { valid: observed(valid), missing: observed(missing) },
            'node-off': { ordinary: observed(anonymous) },
        },
    };
}
await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
