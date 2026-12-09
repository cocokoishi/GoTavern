// Test the running preview, not only the repository's version strings.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';

const [stockPath, binaryPath, candidate, ...extra] = process.argv.slice(2);
assert.ok(stockPath && binaryPath && /^[a-f0-9]{40}$/.test(candidate ?? '') && !extra.length,
    'usage: node check-active-runtime-pin.mjs EXACT_STOCK_CHECKOUT PACKAGED_BINARY EXPECTED_GO_SHA');
const repo = path.resolve(import.meta.dirname, '../..');
const stock = await fs.realpath(stockPath);
const binary = await fs.realpath(binaryPath);
const pin = readUpstreamPin(repo);
const read = name => fs.readFile(path.join(repo, name));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (location, ...args) => execFileSync('git', args, { cwd: location, encoding: 'utf8' });
assert.equal(git(repo, 'rev-parse', 'HEAD').trim(), candidate);
assert.equal(git(repo, 'status', '--porcelain', '--untracked-files=no').trim(), '');
assert.equal(git(stock, 'rev-parse', 'HEAD').trim(), pin.commit);
assert.equal(git(stock, 'status', '--porcelain', '--untracked-files=no').trim(), '');
assert.equal(JSON.parse(await fs.readFile(path.join(stock, 'package.json'))).version, pin.version);

const info = JSON.parse(await read('upstream/generated/build-info.json'));
assert.equal(info.version, pin.version);
assert.equal(info.packageVersion, pin.version);
assert.equal(info.commit, pin.commit);
const metadata = execFileSync('go', ['version', '-m', binary], { encoding: 'utf8' });
assert.ok(metadata.includes('vcs.revision=' + candidate + '\n') && metadata.includes('vcs.modified=false\n'));
const version = JSON.parse(execFileSync(binary, ['version', '--json'], { encoding: 'utf8' }));
assert.equal(version.sillytavern_version, pin.version);
assert.equal(version.sillytavern_commit, pin.commit);
const assets = execFileSync(binary, ['assets', 'verify'], { encoding: 'utf8' });
assert.match(assets, /verified installed tokenizers/);
const byTree = {};
for (const dir of ['public', 'default']) {
    const records = String(await read(`upstream/manifests/${dir}.sha256`)).trimEnd().split('\n')
        .map(line => {
            const m = line.match(/^([a-f0-9]{64})  (.+)$/);
            assert.ok(m, `invalid ${dir} manifest row`);
            return { sum: m[1], rel: m[2] };
        });
    const stockPaths = git(stock, 'ls-tree', '-r', '--name-only', '-z', 'HEAD', '--', dir)
        .split('\x00').filter(Boolean).sort();
    assert.deepEqual(records.map(({ rel }) => `${dir}/${rel}`).sort(), stockPaths);
    for (const { sum, rel } of records) {
        const member = path.join(dir, rel);
        assert.equal(sha(await read(path.join('upstream', member))), sum, member);
        assert.equal(sha(await fs.readFile(path.join(stock, member))), sum, member);
    }
    byTree[dir] = records.length;
}

const fixture = JSON.parse(await read(`tests/oracle/${pin.version}/version-wire.json`));
assert.deepEqual(fixture.baseline, { version: pin.version, commit: pin.commit });
assert.equal(fixture.get.status, 200);
assert.equal(sha(fixture.get.body), fixture.get.sha256);
assert.equal(JSON.parse(fixture.get.body).pkgVersion, pin.version);
assert.ok(pin.commit.startsWith(JSON.parse(fixture.get.body).gitRevision));
const bundle = await read('upstream/generated/lib.js');

const work = await fs.mkdtemp(path.join(os.tmpdir(), 'gotavern-runtime-pin-'));
let child, exited;
try {
    const config = path.join(work, 'config.yaml');
    await fs.writeFile(config, 'listen: false\nenableUserAccounts: false\nextensions:\n  enabled: false\n  autoUpdate: false\n');
    const socket = net.createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const port = socket.address().port;
    await new Promise((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
    const origin = 'http://127.0.0.1:' + port;
    child = spawn(binary, ['start', '--configPath', config, '--dataRoot', path.join(work, 'data'),
        '--port', String(port), '--listen', 'false', '--enableIPv4', 'true', '--enableIPv6', 'false',
        '--listenAddressIPv4', '127.0.0.1', '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0'],
    { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] });
    exited = once(child, 'exit');
    let logs = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
        logs = (logs + chunk).slice(-8000);
    });
    async function request(endpoint, method = 'GET') {
        return fetch(origin + endpoint, { method, headers: { 'Accept-Encoding': 'identity' }, signal: AbortSignal.timeout(3000) });
    }
    let resp;
    for (let i = 0; i < 100; i++) {
        assert.equal(child.exitCode, null, logs);
        try {
            resp = await request('/version');
            break;
        } catch {
            await sleep(100);
        }
    }
    assert.equal(resp?.status, 200, logs);
    assert.equal(await resp.text(), fixture.get.body, 'running /version differs from the exact stock capture');
    resp = await request('/lib.js');
    assert.equal(resp.status, 200);
    assert.equal(sha(Buffer.from(await resp.arrayBuffer())), sha(bundle));
    resp = await request('/lib.js', 'HEAD');
    assert.equal(resp.status, 200);
    assert.equal(Number(resp.headers.get('content-length')), (await read('upstream/public/lib.js')).length);
    assert.equal((await resp.arrayBuffer()).byteLength, 0);
    console.log(JSON.stringify({ preview: candidate, upstream: pin, trackedStockFiles: byTree,
        versionResponseSha256: fixture.get.sha256, generatedBundleSha256: sha(bundle), checkedDiskTokenizers: true }));
} finally {
    try {
        if (child && child.exitCode === null && child.signalCode === null) {
            child.kill('SIGTERM');
            let timer;
            try {
                const state = await Promise.race([exited, new Promise(resolve => {
                    timer = setTimeout(() => resolve(null), 8000);
                })]);
                if (state === null) {
                    child.kill('SIGKILL');
                    await exited;
                    throw Error('preview did not stop cleanly');
                }
                assert.deepEqual(state, [0, null]);
            } finally {
                clearTimeout(timer);
            }
        }
    } finally {
        await fs.rm(work, { recursive: true, force: true });
    }
}
