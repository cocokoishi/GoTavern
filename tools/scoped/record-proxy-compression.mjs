// Reproduce the enabled stock /proxy mount, including its actual body parser,
// CSRF session and node-fetch transport. Run only in an isolated namespace.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { networkInterfaces, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';

const [checkout, output] = process.argv.slice(2);
assert.equal(process.argv.length, 4, 'expected stock checkout and a new output path');
assert.deepEqual(Object.keys(networkInterfaces()), ['lo'], 'proxy recorder requires only the loopback interface');
const stock = realpathSync(checkout);
const pin = readUpstreamPin(fileURLToPath(new URL('../../', import.meta.url)));
assert.equal(pin.version, '1.19.1');
const git = (...args) => execFileSync('git', ['-C', stock, ...args], { encoding: 'utf8' }).trim();
assert.equal(git('rev-parse', 'HEAD'), pin.commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.equal(realpathSync(path.join(stock, 'node_modules')), path.join(stock, 'node_modules'));
assert.equal(JSON.parse(readFileSync(path.join(stock, 'package.json'))).version, pin.version);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const host = '127.0.0.1';
const listen = async server => {
    server.listen(0, host);
    await once(server, 'listening');
    return server.address().port;
};

const requests = [];
let reply;
const peer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    assert.equal(req.headers.host, host + ':' + peer.address().port);
    assert.equal(req.headers['accept-encoding'], 'gzip, deflate, br');
    assert.ok(!req.headers.cookie && !req.headers['x-csrf-token'], 'session must stop at the proxy');
    requests.push({
        method: req.method, target: req.url,
        headers: { ...req.headers, host: '<peer-authority>' },
        bodyLength: body.length, bodySha256: digest(body),
    });
    res.writeHead(reply.status, {
        'Content-Encoding': 'br', 'Content-Type': 'application/octet-stream', 'X-Peer-Only': 'fixture',
    });
    res.end(reply.bytes);
});
const peerPort = await listen(peer);
const reserve = http.createServer();
const port = await listen(reserve);
await new Promise(resolve => reserve.close(resolve));
const base = 'http://' + host + ':' + port;
const tmp = mkdtempSync(path.join(tmpdir(), 'stock-proxy-'));
const config = path.join(tmp, 'config.yaml');
writeFileSync(config, 'enableUserAccounts: false\nskipContentCheck: true\nenableCorsProxy: true\n');
const child = spawn(process.execPath, [
    'server.js', '--configPath', config, '--dataRoot', path.join(tmp, 'data'),
    '--listen', 'false', '--enableIPv4', 'true', '--enableIPv6', 'false', '--port', String(port),
    '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0',
], { cwd: stock, stdio: 'ignore' });
const done = once(child, 'exit');

try {
    let login;
    for (let i = 0; i < 300; i++) {
        if (child.exitCode !== null) throw Error('stock server exited before readiness');
        try {
            login = await fetch(base + '/csrf-token', { redirect: 'error', signal: AbortSignal.timeout(2000) });
        } catch {}
        if (login?.ok) break;
        await sleep(400);
    }
    assert.ok(login?.ok, 'stock server readiness');
    const cookie = login.headers.getSetCookie().map(c => c.split(';', 1)[0]).join('; ');
    const token = (await login.json()).token;
    assert.ok(cookie && token);
    const cases = [];
    for (const [method, status, text] of [
        ['GET', 200, '界面 / café\n'.repeat(240)],
        ['POST', 201, '{"saved":"雪"}'],
        ['GET', 401, 'unauthorized — 测试'],
        ['POST', 429, '稍后重试'],
        ['HEAD', 200, ''],
        ['GET', 204, ''],
        ['GET', 304, ''],
    ]) {
        const name = method + '-' + status;
        const target = '/fixtures/' + name + '?value=a%2Fb%3Fx%3D1&literal=%2520';
        const input = method === 'POST' ? '{"z":"茶","a":2,"unknown":true}' : '';
        reply = { status, bytes: text ? brotliCompressSync(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }) : Buffer.alloc(0) };
        const headers = { 'Accept-Encoding': 'identity', 'User-Agent': 'compression-fixture', Connection: 'close' };
        if (input) headers['Content-Type'] = 'application/json';
        const addr = 'http://' + host + ':' + peerPort + target;
        const response = await new Promise((resolve, reject) => {
            const request = http.request(base + '/proxy/' + encodeURIComponent(addr), {
                method, headers: { ...headers, Cookie: cookie, 'X-CSRF-Token': token },
                signal: AbortSignal.timeout(10000),
            }, resolve);
            request.on('error', reject);
            request.end(input || undefined);
        });
        const data = [];
        for await (const chunk of response) data.push(chunk);
        const bytes = Buffer.concat(data);
        assert.equal(requests.length, cases.length + 1, name + ' peer request count');
        assert.equal(requests.at(-1).target, target, name);
        assert.deepEqual(bytes, Buffer.from(text), name + ' decoded response');
        assert.equal(response.headers['x-peer-only'], undefined);
        assert.equal(response.headers['content-encoding'], undefined);
        assert.equal(response.headers['content-type'], undefined);
        cases.push({
            name, method, target, headers, input, peer: requests.at(-1),
            status, encoded: reply.bytes.toString('base64'),
            browser: { status: response.statusCode, bytes: bytes.length, sha256: digest(bytes) },
        });
    }
    assert.equal(requests.length, 7);
    writeFileSync(output, JSON.stringify({ baseline: pin, cases }, null, 2) + '\n', { flag: 'wx' });
} finally {
    peer.closeAllConnections();
    await new Promise(resolve => peer.close(resolve));
    if (child.exitCode === null) child.kill('SIGINT');
    const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
    try { await done; } finally { clearTimeout(timer); rmSync(tmp, { recursive: true, force: true }); }
}
