// Real stock app, ordinary local stats lifecycle, no browser or model.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
const [sourceArg, output, version] = process.argv.slice(2);
const pins = {
    '1.19.0': ['06bde939fb1e9c4c8d8641d810f0a916b5bce127', '5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],
    '1.19.1': ['82b64a45c34facbc98ff4b9f33c067d3ccab6a17', 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'],
};
assert.ok(Object.hasOwn(pins, version) && sourceArg && output && !fs.existsSync(output));
const [commit, lock] = pins[version];
const source = fs.realpathSync(sourceArg);
const git = (...args) => execFileSync('git', args, {cwd: source, encoding: 'utf8'}).trim();
assert.equal(git('rev-parse', 'HEAD'), commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.equal(JSON.parse(fs.readFileSync(path.join(source, 'package.json'))).version, version);
assert.equal(createHash('sha256').update(fs.readFileSync(path.join(source, 'package-lock.json'))).digest('hex'), lock);
assert.equal(fs.realpathSync(path.join(source, 'node_modules')), path.join(source, 'node_modules'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-disabled-')), data = path.join(tmp, 'data'), config = path.join(tmp, 'config.yaml');
const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
const port = server.address().port; await new Promise(resolve => server.close(resolve));
const origin = 'http://127.0.0.1:' + port;
let child, exited, log = '';
try {
    fs.writeFileSync(config, 'enableUserAccounts: false\nskipContentCheck: true\nextensions:\n  enabled: false\n  autoUpdate: false\n');
    child = spawn(process.execPath, ['server.js', '--configPath', config, '--dataRoot', data, '--enableIPv4', 'true', '--enableIPv6', 'false',
        '--listen', 'false', '--listenAddressIPv4', '127.0.0.1', '--port', String(port), '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0'],
        { cwd: source, stdio: ['ignore', 'pipe', 'pipe'] });
    exited = once(child, 'exit');
    for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => log = (log + bytes).slice(-6000));
    let csrf;
    for (let i = 0; i < 240; i++) {
        assert.equal(child.exitCode, null, log);
        try {
            const r = await fetch(origin + '/csrf-token', {signal: AbortSignal.timeout(1000)});
            if (r.ok) { csrf = r; break; }
        } catch {}
        await pause(250);
    }
    assert.ok(csrf, log);
    const token = (await csrf.json()).token;
    const cookie = csrf.headers.getSetCookie().map(c => c.split(';', 1)[0]).join('; ');
    const headers = {'Cookie': cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': token};
    const call = (method, route, body) => fetch(origin + route,
        {method, headers, ...(body ? {body: JSON.stringify(body)} : {}), signal: AbortSignal.timeout(10000)});
    const discovery = await call('GET', '/api/extensions/discover');
    assert.equal(discovery.status, 404);
    const result = async () => {
        const r = await call('POST', '/api/stats/get', {});
        assert.equal(r.status, 200);
        const body = await r.json();
        assert.ok(body && typeof body === 'object' && !Array.isArray(body));
        return {status: r.status, body};
    };
    const before = await result();
    // The /update route stores the received object and adds a fresh timestamp.
    const input = {'Tea Room': {total_gen_time: 42}};
    const update = await call('POST', '/api/stats/update', input);
    assert.equal(update.status, 200); assert.equal(await update.text(), 'OK');
    const updated = await result();
    assert.deepEqual(updated.body['Tea Room'], input['Tea Room']);
    assert.ok(updated.body.timestamp > 0);
    const recreate = await call('POST', '/api/stats/recreate', {});
    assert.equal(recreate.status, 200); assert.equal(await recreate.text(), 'OK');
    const rebuilt = await result();
    assert.equal(JSON.stringify(rebuilt.body).includes('Tea Room'), false);
    fs.writeFileSync(output, JSON.stringify({baseline:{version,commit}, observations:{
        extensionsDiscoveryStatus: discovery.status, readStatus: before.status, updateStatus: update.status,
        updatedEntry: updated.body['Tea Room'], refreshedTimestamp: updated.body.timestamp>0,
        recreateStatus: recreate.status, recreatedReadStatus: rebuilt.status, recreatedRetainsOldStats: false,
    }}, null, 2) + '\n', {flag: 'wx'});
} finally {
    if (child?.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    if (child) {
        let timeout;
        try { await Promise.race([exited, new Promise(resolve => timeout=setTimeout(resolve, 12000))]); }
        finally { clearTimeout(timeout); if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await exited; }
    }
    fs.rmSync(tmp, {recursive: true, force: true});
}
