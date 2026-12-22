// Drive stock -> (stock | Go) -> stock on disposable copies of one Node tree.
// The pinned Jimp plugin produces the input. Only stock HTTP and disk supply expectations.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { awaitStockCsrf } from '../lib/stock-csrf-readiness.mjs';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';

const [stockArg, exeArg, output, ...rest] = process.argv.slice(2);
assert.ok(stockArg && exeArg && output && !rest.length && !fs.existsSync(output));
const root = path.resolve(import.meta.dirname, '../..');
const stock = fs.realpathSync(stockArg), exe = fs.realpathSync(exeArg);
const pin = readUpstreamPin(root);
const hash = data => createHash('sha256').update(data).digest('hex');
const git = (...args) => execFileSync('git', ['-C', stock, ...args], { encoding: 'utf8' }).trim();
assert.equal(git('rev-parse', 'HEAD'), pin.commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.equal(hash(fs.readFileSync(path.join(stock, 'package-lock.json'))), 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
const version = JSON.parse(execFileSync(exe, ['version', '--json']));
assert.equal(version.sillytavern_commit, pin.commit);
assert.equal(version.sillytavern_version, pin.version);
const req = createRequire(path.join(stock, 'package.json'));
const { PNG } = req('pngjs');
const card = await import(pathToFileURL(path.join(stock, 'src/character-card-parser.js')));
// server-main.js:22 enables file: loading for the bundled WASM only.
await import(pathToFileURL(path.join(stock, 'src/fetch-patch.js')));
const { default: avif } = await import(pathToFileURL(path.join(stock, 'node_modules/@jimp/wasm-avif/dist/esm/index.js')));
const width = 32, height = 24;
const data = Buffer.alloc(width * height * 4);
const colors = [[224, 20, 60, 255], [50, 180, 90, 127], [35, 60, 214, 255], [209, 160, 35, 64]];
for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(colors[Number(x >= 16) + 2 * Number(y >= 12)], (y * width + x) * 4);
}
const input = await avif().encode({ width, height, data });
assert.equal(input.toString('ascii', 4, 12), 'ftypavif');
const crop = { x: 4, y: 4, width: 20, height: 16, want_resize: false };
const cropQuery = '?crop=' + encodeURIComponent(JSON.stringify(crop));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gotavern-avif-'));
const report = { candidate: process.env.GITHUB_SHA, binary: hash(fs.readFileSync(exe)), phases: [] };
fs.mkdirSync(output);

async function boot(tree, subject, visit) {
    const socket = net.createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    const port = socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    const origin = 'http://127.0.0.1:' + port;
    const isNode = subject === 'stock';
    const proc = spawn(isNode ? process.execPath : exe, [
        isNode ? 'server.js' : 'start', '--configPath', path.join(tree, 'config.yaml'), '--dataRoot', path.join(tree, 'data'),
        '--port', String(port), '--listen', 'false', '--listenAddressIPv4', '127.0.0.1',
        '--enableIPv4', 'true', '--enableIPv6', 'false', '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0',
    ], { cwd: isNode ? stock : tree, stdio: ['ignore', 'pipe', 'pipe'] });
    const exit = once(proc, 'exit');
    let tail = '';
    for (const stream of [proc.stdout, proc.stderr]) stream.on('data', b => { tail = (tail + b).slice(-4000); });
    const phase = { subject, calls: [] };
    report.phases.push(phase);
    try {
        const csrf = await awaitStockCsrf({ child: proc, origin, tail: () => tail });
        const Cookie = csrf.headers.getSetCookie().map(v => v.split(';')[0]).join('; ');
        const { token } = await csrf.json();
        assert.ok(Cookie && token);
        async function post(route, body) {
            const headers = { Cookie, 'X-CSRF-Token': token };
            if (!(body instanceof FormData)) {
                headers['Content-Type'] = 'application/json';
                body = JSON.stringify(body);
            }
            const res = await fetch(origin + '/api/' + route, {
                method: 'POST', headers, body, signal: AbortSignal.timeout(30000), redirect: 'error',
            });
            phase.calls.push([route.split('?')[0], res.status]);
            return { status: res.status, type: res.headers.get('content-type'), body: await res.text() };
        }
        async function get(route) {
            const res = await fetch(origin + route, {
                headers: { Cookie }, signal: AbortSignal.timeout(30000), redirect: 'error',
            });
            phase.calls.push([route.split('?')[0], res.status]);
            return { status: res.status, type: res.headers.get('content-type'), body: Buffer.from(await res.arrayBuffer()) };
        }
        return await visit(post, get);
    } finally {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGINT');
        const timer = setTimeout(() => proc.kill('SIGKILL'), 10000);
        const [code, signal] = await exit;
        clearTimeout(timer);
        assert.ok(code === 0 || signal === 'SIGINT', 'unexpected server exit ' + subject + ' ' + code + ' ' + signal);
    }
}

const file = (tree, name) => path.join(tree, 'data/default-user', name === 'Profile' ? 'User Avatars' : 'characters', name + '.png');
const fields = name => ({ ch_name: name, description: 'AVIF · 茶 ' + name, first_mes: 'Hello ' + name });
function upload(values, bytes = input, name = 'client.png') {
    const form = new FormData();
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    form.set('avatar', new Blob([bytes], { type: 'image/avif' }), name);
    return form;
}
function picture(tree, name) {
    const filename = file(tree, name);
    if (!fs.existsSync(filename)) return null;
    const bytes = fs.readFileSync(filename);
    const image = PNG.sync.read(bytes);
    if (name !== 'Profile') {
        const info = JSON.parse(card.read(bytes));
        assert.equal(info.data.name, name);
        assert.equal(info.data.description, fields(name).description);
        assert.equal(info.data.first_mes, fields(name).first_mes);
        if (name === 'Existing') assert.deepEqual(info.data.extensions.synthetic, { extra: ['雪', 7] });
    }
    return { width: image.width, height: image.height, rgba: image.data.toString('base64') };
}
// multer uses random names. Compare every staged payload with multiplicity.
function uploads(tree) {
    const dir = path.join(tree, 'data/_uploads');
    return fs.readdirSync(dir, { withFileTypes: true }).map(entry => {
        assert.ok(entry.isFile() && /^[a-f0-9]{32}$/.test(entry.name), 'unexpected upload entry');
        const bytes = fs.readFileSync(path.join(dir, entry.name));
        return { length: bytes.length, sha256: hash(bytes) };
    }).sort((a, b) => a.sha256.localeCompare(b.sha256));
}

async function background(tree, post, get) {
    const user = path.join(tree, 'data/default-user');
    const relative = 'backgrounds/Preview.avif';
    const file = path.join(user, relative);
    const cache = path.join(user, 'thumbnails/bg/Preview.avif');
    assert.ok(!fs.existsSync(file) && !fs.existsSync(cache));
    fs.writeFileSync(file, input);
    fs.utimesSync(file, 1710000000, 1710000000);
    const { birthtimeMs, mtimeMs } = fs.statSync(file);
    const metadata = await post('image-metadata', { path: relative, type: 'bg' });
    const second = await post('image-metadata', { path: relative, type: 'bg' });
    assert.deepEqual(second, metadata, 'reading the same metadata from the index');
    if (metadata.status === 200) {
        const disk = JSON.parse(fs.readFileSync(path.join(user, 'image-metadata.json'), 'utf8'));
        const body = JSON.parse(metadata.body);
        assert.deepEqual(disk.images[relative], body);
        assert.equal(body.hash, hash(input));
        assert.equal(body.mtime, mtimeMs);
        // image-metadata.js:140-146 takes the creation time of each independent copy.
        assert.equal(body.addedTimestamp, Math.floor(birthtimeMs || mtimeMs));
        assert.ok(body.addedTimestamp !== body.mtime, 'fixture must distinguish birthtime from mtime');
        metadata.body = metadata.body.replace('"addedTimestamp":' + body.addedTimestamp, '"addedTimestamp":null');
        assert.equal(JSON.parse(metadata.body).addedTimestamp, null);
    }
    const route = '/thumbnail?type=bg&file=Preview.avif';
    const first = await get(route);
    const cached = fs.existsSync(cache) && fs.readFileSync(cache);
    const before = cached && fs.statSync(cache, { bigint: true });
    assert.deepEqual(await get(route), first, 'thumbnail cold vs warm');
    if (cached) {
        assert.deepEqual(cached, first.body);
        const after = fs.statSync(cache, { bigint: true });
        assert.deepEqual([after.ino, after.mtimeNs], [before.ino, before.mtimeNs]);
    }
    assert.deepEqual(fs.readFileSync(file), input);
    const thumb = { status: first.status, type: first.type, cached: !!cached, original: first.body.equals(input) };
    if (first.status === 200 && !thumb.original) {
        const jpeg = first.body.readUInt16BE(0) === 0xffd8;
        const decoded = jpeg ? req('jpeg-js').decode(first.body) : PNG.sync.read(first.body);
        Object.assign(thumb, { encoding: jpeg ? 'jpeg' : 'png', width: decoded.width, height: decoded.height });
    }
    return { metadata, thumb };
}

async function exercise(tree, subject, media) {
    return boot(tree, subject, async (post, get) => {
        assert.deepEqual(uploads(tree), []);
        assert.ok(!fs.existsSync(file(tree, 'New')) && !fs.existsSync(file(tree, 'Profile')));
        const old = picture(tree, 'Existing');
        const calls = [
            await post('characters/create', upload(fields('New'))),
            await post('characters/edit-avatar' + cropQuery, upload({ avatar_url: 'Existing.png' }, input, 'avatar.avif')),
            await post('avatars/upload', upload({ overwrite_name: 'Profile.png' })),
        ];
        media.afterSuccess = uploads(tree);
        const portraits = () => fs.readdirSync(path.dirname(file(tree, 'Profile'))).sort();
        const saved = portraits();
        calls.push(await post('avatars/upload', upload({ overwrite_name: 'Rejected.png' }, input.subarray(0, 16))));
        media.afterInvalid = uploads(tree);
        media.refused = [];
        for (const name of ['folder/avatar.png', 'CON.png']) {
            const response = await post('avatars/upload', upload({ overwrite_name: name }));
            media.refused.push({ name, response, uploads: uploads(tree) });
        }
        media.avatarsChanged = JSON.stringify(saved) !== JSON.stringify(portraits());
        media.background = await background(tree, post, get);
        const pictures = Object.fromEntries(['New', 'Existing', 'Profile'].map(name => [name, picture(tree, name)]));
        assert.ok(!fs.existsSync(file(tree, 'Rejected')));
        return { calls, pictures, edited: old.rgba !== pictures.Existing?.rgba };
    });
}
async function reopen(tree, subject) {
    return boot(tree, subject, async post => {
        for (const name of ['New', 'Existing']) {
            const response = await post('characters/get', { avatar_url: name + '.png' });
            assert.equal(response.status, 200, subject + ' failed to reopen ' + name);
            const value = JSON.parse(response.body);
            assert.equal(value.name, name);
            assert.equal(value.description, fields(name).description);
            if (name === 'Existing') assert.deepEqual(value.data.extensions.synthetic, { extra: ['雪', 7] });
        }
        const avatars = await post('avatars/get', {});
        assert.equal(avatars.status, 200);
        assert.ok(JSON.parse(avatars.body).includes('Profile.png'));
        return Object.fromEntries(['New', 'Existing', 'Profile'].map(name => [name, picture(tree, name)]));
    });
}

try {
    const seed = path.join(tmp, 'seed'), reference = path.join(tmp, 'reference'), candidate = path.join(tmp, 'candidate');
    fs.mkdirSync(seed);
    fs.writeFileSync(path.join(seed, 'config.yaml'), 'enableUserAccounts: false\nskipContentCheck: true\nenableServerPlugins: false\n');
    await boot(seed, 'stock', async post => {
        const result = await post('characters/create', fields('Existing'));
        assert.equal(result.status, 200);
        assert.equal(result.body, 'Existing.png');
    });
    const target = file(seed, 'Existing'), original = fs.readFileSync(target);
    const info = JSON.parse(card.read(original));
    info.data.extensions.synthetic = { extra: ['雪', 7] };
    fs.writeFileSync(target, card.write(original, JSON.stringify(info)));
    for (const tree of [reference, candidate]) fs.cpSync(seed, tree, { recursive: true });
    const stockMedia = report.stockMedia = {};
    const expected = await exercise(reference, 'stock', stockMedia);
    assert.deepEqual(expected.calls.map(call => call.status), [200, 200, 200, 400]);
    assert.ok(expected.edited && expected.pictures.New && expected.pictures.Profile);
    assert.deepEqual(expected.pictures.New, expected.pictures.Profile);
    assert.deepEqual([expected.pictures.New.width, expected.pictures.New.height], [width, height]);
    assert.deepEqual([expected.pictures.Existing.width, expected.pictures.Existing.height], [crop.width, crop.height]);
    const fixture = { baseline: { version: pin.version, commit: pin.commit }, input: input.toString('base64'), crop, ...expected };
    const bytes = JSON.stringify(fixture, null, 2) + '\n';
    fs.writeFileSync(path.join(output, 'stock.json'), bytes);
    assert.deepEqual(await reopen(reference, 'stock'), expected.pictures);
    stockMedia.afterRestart = uploads(reference);
    const mediaBytes = JSON.stringify({ baseline: fixture.baseline, inputSha256: hash(input), ...stockMedia }, null, 2) + '\n';
    fs.writeFileSync(path.join(output, 'stock-media.json'), mediaBytes);
    const goMedia = report.goMedia = {};
    const actual = await exercise(candidate, 'go', goMedia);
    report.stock = expected;
    report.go = actual;
    for (const [key, wanted] of Object.entries(expected.pictures)) {
        const got = actual.pictures[key];
        const referenceBytes = Buffer.from(wanted.rgba, 'base64');
        const diff = got && got.width === wanted.width && got.height === wanted.height
            ? Buffer.from(got.rgba, 'base64').map((x, i) => Math.abs(x - referenceBytes[i])) : null;
        console.log(key, JSON.stringify({ present: !!got, width: got?.width, height: got?.height, maxDifference: diff && Math.max(...diff) }));
    }
    console.log('AVIF route status', expected.calls.map(r => r.status), actual.calls.map(r => r.status));
    assert.deepEqual(actual.calls, expected.calls);
    assert.ok(actual.edited && actual.pictures.New && actual.pictures.Profile, 'Go must store all three PNGs');
    assert.deepEqual(await reopen(candidate, 'go'), actual.pictures);
    goMedia.afterRestart = uploads(candidate);
    assert.deepEqual(await reopen(candidate, 'stock'), actual.pictures);
    assert.deepEqual(uploads(candidate), []);
    assert.deepEqual(actual.pictures, expected.pictures);
    assert.equal(fs.readFileSync(path.join(root, 'tests/compat/avif/stock.json'), 'utf8'), bytes);
    assert.deepEqual(goMedia, stockMedia, 'persona staging, AVIF metadata and thumbnail');
    assert.equal(fs.readFileSync(path.join(root, 'tests/compat/avif/stock-media.json'), 'utf8'), mediaBytes);
    report.ok = true;
} finally {
    fs.writeFileSync(path.join(output, 'comparison.json'), JSON.stringify(report, null, 2) + '\n');
    fs.rmSync(tmp, { recursive: true, force: true });
}
