// Linux preview only: boot the full stock and packaged Go processes in serial
// over existing legacy group files, in both directions, with no model calls.
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {offlineStockConfig} from './prepare-windows-stock-copy.mjs';

const [sourceArg, binaryArg, goSHA, report] = process.argv.slice(2);
assert.equal(process.platform, 'linux');
assert.match(goSHA, /^[a-f0-9]{40}$/);
const source = await fs.realpath(sourceArg), binary = await fs.realpath(binaryArg);
const version = '1.19.1', commit = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
const git = (...args) => execFileSync('git', ['-C', source, ...args], {encoding: 'utf8'}).trim();
const sha = b => createHash('sha256').update(b).digest('hex');
assert.equal(git('rev-parse', 'HEAD'), commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.equal(await fs.realpath(path.join(source, 'node_modules')), path.join(source, 'node_modules'));
assert.equal(sha(await fs.readFile(path.join(source, 'package-lock.json'))), 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
const goMeta = execFileSync('go', ['version', '-m', binary], {encoding: 'utf8'});
assert.ok(goMeta.includes('vcs.revision=' + goSHA + '\n') && goMeta.includes('vcs.modified=false'));
assert.match(execFileSync(binary, ['assets', 'verify'], {encoding: 'utf8'}), /verified installed tokenizers/);

const fixture = JSON.parse(await fs.readFile(new URL('../../tests/oracle/1.19.1/group-metadata-migration.json', import.meta.url)));
assert.deepEqual(fixture.baseline, {version, commit});
const legacy = fixture.scenarios.legacy;
const ownedPaths = new Set(['groups', 'group chats', 'backups/_group_metadata_update']);
const files = legacy.tree.filter(row => row.type === 'file').map(({path: name, bytes, sha256}) => ({path: name, bytes, sha256}));
const base = await fs.mkdtemp(path.join(os.tmpdir(), 'gotavern-group-migration-handoff-'));
const phases = [];
const cannedConfig = Buffer.from(offlineStockConfig(await fs.readFile(path.join(source, 'default/config.yaml'), 'utf8')));

async function summarize(data) {
    const observed = [];
    for (const dir of ownedPaths) {
        const dirPath = path.join(data, 'default-user', dir);
        for (const f of (await fs.readdir(dirPath)).sort()) {
            const rel = 'default-user/' + dir + '/' + f;
            const b = await fs.readFile(path.join(data, rel));
            observed.push({path: rel, bytes: b.length, sha256: sha(b)});
        }
    }
    const sort = rows => [...rows].sort((a, b) => a.path.localeCompare(b.path, 'en'));
    assert.deepEqual(sort(observed), sort(files));
    return sha(JSON.stringify(sort(observed)));
}

async function boot(actor, work, data, config, leg) {
    const socket = net.createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const port = socket.address().port;
    await new Promise(r => socket.close(r));
    const origin = 'http://127.0.0.1:' + port;
    const args = ['--configPath',config,'--dataRoot',data,'--port',String(port),
        '--listen','false','--enableIPv4','true','--enableIPv6','false',
        '--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0'];
    const process = spawn(actor === 'stock' ? processExec : binary,
        [actor === 'stock' ? 'server.js' : 'start', ...args], {cwd: work});
    const exited = once(process, 'exit');
    let tail = '';
    for (const pipe of [process.stdout, process.stderr]) pipe.on('data', b => tail = (tail + b).slice(-4500));
    try {
        let reply;
        for (let i = 0; i < 200; i++) {
            assert.equal(process.exitCode, null, tail);
            const r = await fetch(origin + '/csrf-token', {signal: AbortSignal.timeout(1200), redirect: 'error'}).catch(() => null);
            if (r?.ok) { reply = r; break; }
            await sleep(150);
        }
        assert.ok(reply, tail);
        const ident = await (await fetch(origin + '/version', {signal: AbortSignal.timeout(3000), redirect: 'error'})).json();
        assert.equal(ident.pkgVersion, version);
        const headers = {'Content-Type':'application/json', 'X-CSRF-Token':(await reply.json()).token,
            Cookie:reply.headers.getSetCookie().map(x => x.split(';')[0]).join('; ')};
        assert.ok(headers['X-CSRF-Token']);
        const ids = ['chat-current', 'chat-existing', 'chat-old'];
        for (const id of ids) {
            const response = await fetch(origin + '/api/chats/group/get', {method:'POST', headers,
                body:JSON.stringify({id}), signal:AbortSignal.timeout(5000), redirect:'error'});
            assert.equal(response.status, 200, id);
            const filename = path.join(data, 'default-user', 'group chats', id + '.jsonl');
            const rows = (await fs.readFile(filename, 'utf8')).split('\n').filter(Boolean).map(JSON.parse);
            assert.deepEqual(await response.json(), rows, id);
        }
        return {leg, actor, chatReads: ids.length, digest: await summarize(data)};
    } finally {
        if (process.exitCode === null && process.signalCode === null) process.kill('SIGTERM');
        const t = setTimeout(() => process.kill('SIGKILL'), 12000);
        try { assert.deepEqual(await exited, [0, null], tail); } finally { clearTimeout(t); }
    }
}

const processExec = process.execPath;
try {
    execFileSync('tar', ['-xf','-','-C',base], {input:execFileSync('git', ['-C',source,'archive',commit], {maxBuffer:128*1024*1024})});
    execFileSync('cp', ['-a','--reflink=auto',path.join(source,'node_modules'),path.join(base,'node_modules')]);
    for (const order of [['stock', 'go'], ['go', 'stock']]) {
        const config = path.join(base, order[0] + '-config.yaml'), data = path.join(base, order[0] + '-data');
        await fs.writeFile(config, cannedConfig, {flag: 'wx'});
        for (const [relative, body] of Object.entries(legacy.inputs)) {
            assert.ok([...ownedPaths].some(dir => relative.startsWith(dir + '/')));
            const dest = path.join(data, 'default-user', relative);
            await fs.mkdir(path.dirname(dest), {recursive: true});
            await fs.writeFile(dest, body, {flag: 'wx'});
        }
        for (const actor of order) {
            const entry = await boot(actor, base, data, config, order.join('-to-'));
            assert.equal(entry.digest, await summarize(data));
            assert.deepEqual(await fs.readFile(config), cannedConfig);
            phases.push(entry);
        }
    }
    assert.equal(new Set(phases.map(p => p.digest)).size, 1);
    await fs.writeFile(report, JSON.stringify({scope:'ordinary legacy group boot/handback', stock:{version,commit}, goSHA,
        binarySHA256:sha(await fs.readFile(binary)), fileChecks:files.length, phases}, null, 2) + '\n', {flag:'wx'});
} finally { await fs.rm(base, {recursive: true, force: true}); }
