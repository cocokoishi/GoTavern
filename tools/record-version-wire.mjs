// Record ordinary raw GET/HEAD /version on a loopback-only stock server.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [checkout, out] = process.argv.slice(2);
if (!checkout || !out || process.argv.length !== 4) {
    throw new Error('usage: node tools/record-version-wire.mjs <physical-stock-checkout> <output-file>');
}
const root = realpathSync(checkout);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD');
const version = new Map([
    ['06bde939fb1e9c4c8d8641d810f0a916b5bce127', '1.19.0'],
    ['82b64a45c34facbc98ff4b9f33c067d3ccab6a17', '1.19.1'],
]).get(commit);
if (!version || git('rev-parse', '--abbrev-ref', 'HEAD') !== 'release'
    || realpathSync(path.join(root, 'node_modules')) !== path.join(root, 'node_modules')
    || JSON.parse(readFileSync(path.join(root, 'package.json'))).version !== version) {
    throw new Error('expected a known clean release-branch checkout with physical dependencies');
}
git('diff', '--quiet', 'HEAD', '--');
const date = git('show', '-s', '--format=%ci', 'HEAD');
if (!date) throw new Error('stock Git commit metadata is missing');

const portHolder = createServer().listen(0, '127.0.0.1');
await once(portHolder, 'listening');
const { port } = portHolder.address();
await new Promise((resolve, reject) => portHolder.close(error => error ? reject(error) : resolve()));
const runtime = mkdtempSync(path.join(tmpdir(), 'gotavern-version-wire-'));
let child;
let stderr = '';
try {
    const config = path.join(runtime, 'config.yaml');
    writeFileSync(config, 'skipContentCheck: true\n');
    child = spawn(process.execPath, [
        'server.js', '--configPath', config, '--dataRoot', path.join(runtime, 'data'),
        '--listen', 'false', '--enableIPv4', 'true', '--enableIPv6', 'false',
        '--listenAddressIPv4', '127.0.0.1', '--port', String(port),
        '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0',
    ], {
        cwd: root,
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...process.env, NODE_ENV: 'test', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.abbrev', GIT_CONFIG_VALUE_0: '9' },
    });
    child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-8192); });
    const endpoint = 'http://127.0.0.1:' + port + '/version';
    const observe = async method => {
        const response = await fetch(endpoint, { method, headers: { 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(1000) });
        const raw = Buffer.from(await response.arrayBuffer());
        const headers = Object.fromEntries([...response.headers]
            .filter(([key]) => !['connection', 'date', 'keep-alive', 'x-response-time'].includes(key)));
        return { status: response.status, headers, bytes: raw.length, sha256: createHash('sha256').update(raw).digest('hex'), body: raw.toString('utf8') };
    };
    const deadline = Date.now() + 150000;
    let get;
    while (child.exitCode === null && Date.now() < deadline) {
        try { get = await observe('GET'); } catch {}
        if (get?.status === 200) break;
        await delay(250);
    }
    if (get?.status !== 200) throw new Error('stock version endpoint did not start: ' + stderr);
    const identity = JSON.parse(get.body);
    if (identity.pkgVersion !== version || identity.gitRevision !== commit.slice(0, 9)
        || identity.gitBranch !== 'release' || identity.commitDate !== date || !get.headers.etag) {
        throw new Error('stock HTTP version identity did not match checkout');
    }
    const head = await observe('HEAD');
    if (head.status !== get.status || head.bytes !== 0 || head.headers.etag !== get.headers.etag
         || head.headers['content-length'] !== get.headers['content-length']) {
        throw new Error('unexpected stock HEAD observation');
    }
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ schemaVersion: 1, baseline: { version, commit }, get, head }, null, 2) + '\n');
} finally {
    if (child && child.exitCode === null && child.signalCode === null) {
        const stopped = once(child, 'exit');
        child.kill('SIGINT');
        await Promise.race([stopped, delay(5000)]);
        if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
            await stopped;
        }
    }
    rmSync(runtime, { recursive: true, force: true });
}
