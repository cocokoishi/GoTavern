// Isolated replay of stock's express.static middleware on an actual upstream
// chats.js file. No application startup, provider, browser or external socket.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const pins = new Map([
    ['1.19.0', ['06bde939fb1e9c4c8d8641d810f0a916b5bce127','5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888']],
    ['1.19.1', ['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877']],
]);
const [checkout, output, version] = process.argv.slice(2);
if (process.argv.length !== 5 || !pins.has(version)) throw Error('expected physical stock checkout, new output file, and version');
const [commit, lock] = pins.get(version);
const src = realpathSync(checkout);
const git = (...args) => execFileSync('git', args, { cwd: src, encoding: 'utf8' }).trim();
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(git('rev-parse', 'HEAD'), commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.equal(JSON.parse(readFileSync(path.join(src, 'package.json'), 'utf8')).version, version);
assert.equal(digest(readFileSync(path.join(src, 'package-lock.json'))), lock);
const modules = path.join(src, 'node_modules');
assert(lstatSync(modules).isDirectory() && realpathSync(modules) === modules);
const require = createRequire(path.join(src, 'package.json'));
const moduleFile = require.resolve('express');
assert(moduleFile.startsWith(modules + path.sep), 'expected the installed stock Express');
const express = require(moduleFile);

const assetPath = '/scripts/chats.js';
const headers = ['accept-ranges','cache-control','content-type','content-length','content-range','etag','last-modified'];
const modifiedSeconds = 1700000000;
const work = mkdtempSync(path.join(os.tmpdir(), 'gotavern-chats-static-'));
let server;
try {
    const file = path.join(work, assetPath.slice(1));
    mkdirSync(path.dirname(file), { recursive: true });
    copyFileSync(path.join(src, 'public', assetPath.slice(1)), file);
    utimesSync(file, modifiedSeconds, modifiedSeconds);
    const app = express();
    app.use(express.static(work));
    server = http.createServer(app);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    const request = (method, sent) => new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port, path: assetPath, method, headers: sent }, response => {
            const chunks = [];
            response.on('data', chunk => chunks.push(chunk));
            response.on('error', reject);
            response.on('end', () => {
                const body = Buffer.concat(chunks);
                resolve({ status: response.statusCode, bytes: body.length, sha256: digest(body),
                    headers: Object.fromEntries(headers.flatMap(name => response.headers[name] === undefined ? [] : [[name, response.headers[name]]])) });
            });
        });
        req.setTimeout(5000, () => req.destroy(Error('local static response timed out')));
        req.once('error', reject);
        req.end();
    });
    const full = await request('GET', {});
    assert.equal(full.status, 200);
    assert.equal(full.sha256, digest(readFileSync(file)));
    const tag = full.headers.etag;
    const date = full.headers['last-modified'];
    assert.match(tag, /^W\/"[a-f0-9]+-[a-f0-9]+"$/);
    assert.equal(date, new Date(modifiedSeconds * 1000).toUTCString());
    const cases = [];
    for (const [name, method, sent, expectedStatus] of [
        ['full', 'GET', {}, 200],
        ['head', 'HEAD', {}, 200],
        ['tag-hit', 'GET', { 'If-None-Match': tag }, 304],
        ['tag-miss', 'GET', { 'If-None-Match': '"another-version"' }, 200],
        ['head-date-hit', 'HEAD', { 'If-Modified-Since': date }, 304],
        ['range-current-date', 'GET', { Range: 'bytes=0-7', 'If-Range': date }, 206],
        ['range-older-date', 'GET', { Range: 'bytes=0-7', 'If-Range': new Date(0).toUTCString() }, 200],
    ]) {
        const response = name === 'full' ? full : await request(method, sent);
        assert.equal(response.status, expectedStatus, name);
        if (method === 'HEAD' || expectedStatus === 304) assert.equal(response.bytes, 0);
        if (expectedStatus === 206) assert.equal(response.sha256, digest(readFileSync(file).subarray(0, 8)));
        cases.push({ name, method, headers: sent, response });
    }
    mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
    writeFileSync(output, JSON.stringify({ baseline: { version, commit }, assetPath, modifiedSeconds, cases }, null, 2) + '\n', { flag: 'wx' });
} finally {
    if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    rmSync(work, { recursive: true, force: true });
}
