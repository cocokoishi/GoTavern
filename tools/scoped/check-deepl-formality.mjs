// Isolated stock and production processes. Only the recorded HTTP peer sees
// provider bytes. The fixture covers HTTP/1.1 after endpoint selection, not TLS.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { providerHeadersForComparison } from '../compare-observations.mjs';
import { awaitStockCsrf } from '../lib/stock-csrf-readiness.mjs';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';
import { stableHeaders } from '../lib/pinned-outbound.mjs';
import { translationPeer } from './translation-peers.mjs';

const [checkout, binary, out, ...extra] = process.argv.slice(2);
assert.ok(checkout && binary && out && !extra.length && !fs.existsSync(out));
assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo']);
assert.ok(!process.env.GOTAVERN_OUTBOUND_WIRE_EXACT);
const root = path.resolve(import.meta.dirname, '../..');
const stock = fs.realpathSync(checkout), exe = fs.realpathSync(binary);
const baseline = readUpstreamPin(root);
const git = (...args) => execFileSync('git', ['-C', stock, ...args], { encoding: 'utf8' }).trim();
assert.equal(git('rev-parse', 'HEAD'), baseline.commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
const version = JSON.parse(execFileSync(exe, ['version', '--json']));
assert.equal(version.sillytavern_commit, baseline.commit);
const digest = value => createHash('sha256').update(value).digest('hex');
assert.equal(digest(fs.readFileSync(path.join(stock, 'package-lock.json'))), 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
const text = 'a/b?c&d=e#f%20g + ~ 雪';
const inputs = [
    { id: 'default', langs: ['de'] },
    { id: 'configured', value: 'prefer_more', langs: [
        'de', 'fr', 'it', 'es', 'nl', 'ja', 'ru', 'pt-BR', 'pt-PT', 'en-US', 'zh-CN', 'zh-TW', 'DE', ['de'], ['zh-TW'], [],
    ] },
    { id: 'environment', value: 'less', override: 'prefer_less', langs: ['fr', 'en'] },
    { id: 'empty-env', value: 'more', override: '', langs: ['it'] },
    { id: 'escaped', value: 'a+b:c/&= ?雪', langs: ['ja'] },
    { id: 'boolean', value: false, langs: ['pt-BR'] },
    { id: 'startup', value: 'less', replaceAfterBoot: 'more', langs: ['de'] },
];
const secret = 'synthetic-translation-key';
const responseText = 'Translation · 葡萄茶';
const host = '127.0.0.1';
async function listen(server) {
    server.listen(0, host);
    await once(server, 'listening');
    return 'http://' + host + ':' + server.address().port;
}
async function close(server) {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
}
const outbound = [];
async function provider(name) {
    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const raw = Buffer.concat(chunks);
        const headers = [];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
            const key = req.rawHeaders[i];
            let value = req.rawHeaders[i + 1];
            if (key.toLowerCase() === 'host') {
                assert.equal(value, host + ':' + server.address().port);
                value = '<' + name + '-peer>';
            }
            assert.ok(!['cookie', 'x-csrf-token'].includes(key.toLowerCase()));
            headers.push({ name: key, value });
        }
        assert.ok(raw.equals(Buffer.from(raw.toString('utf8'))));
        outbound.push({ endpoint: name, method: req.method, target: req.url, headers, body: raw.toString('utf8'),
            bodyLength: raw.length, bodySha256: digest(raw) });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ translations: [{ text: responseText }] }));
    });
    return { server, url: await listen(server) + '/v2/translate' };
}
const free = await provider('free'), pro = await provider('pro');
const peers = await translationPeer();
const translations = {};
const configText = value => 'enableUserAccounts: false\nskipContentCheck: true\nenableServerPlugins: false\n' +
    (value === undefined ? '' : 'deepl:\n  formality: ' + JSON.stringify(value) + '\n');

async function visit(name, spec, tree, rows, restart = false) {
    const id = restart ? 'restart' : spec.id;
    const config = path.join(tree, 'custom.yaml');
    if (!restart) fs.writeFileSync(config, configText(spec.value));
    const reserve = http.createServer();
    const origin = await listen(reserve);
    await close(reserve);
    const stockLeg = name === 'stock';
    const env = { ...process.env, GOTAVERN_DEEPL_FREE_URL: free.url, GOTAVERN_DEEPL_PRO_URL: pro.url };
    env.GOTAVERN_YANDEX_TRANSLATE_URL = peers.yandex;
    delete env.SILLYTAVERN_DEEPL_FORMALITY;
    if (Object.hasOwn(spec, 'override')) env.SILLYTAVERN_DEEPL_FORMALITY = spec.override;
    const proc = spawn(stockLeg ? process.execPath : exe, [
        ...(stockLeg ? ['--import', import.meta.resolve('./deepl-loopback.mjs'), 'server.js'] : ['start']),
        '--configPath', config, '--dataRoot', path.join(tree, 'data'), '--port', new URL(origin).port,
        '--listen', 'false', '--enableIPv4', 'true', '--enableIPv6', 'false',
        '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0',
    ], { env, cwd: stockLeg ? stock : tree, stdio: ['ignore', 'pipe', 'pipe'] });
    const done = once(proc, 'exit');
    let tail = '';
    for (const stream of [proc.stdout, proc.stderr]) stream.on('data', b => { tail = (tail + b).slice(-4000); });
    try {
        const csrf = await awaitStockCsrf({ child: proc, origin, tail: () => tail });
        const Cookie = csrf.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
        const { token } = await csrf.json();
        assert.ok(Cookie && token);
        const post = async (route, input, captureHeaders = false) => {
            const result = await fetch(origin + '/api/' + route, {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
                headers: { Cookie, 'X-CSRF-Token': token, 'Content-Type': 'application/json', 'Accept-Encoding': 'identity' },
                body: JSON.stringify(input),
            });
            const body = await result.text();
            if (captureHeaders) return { status: result.status, headers: stableHeaders(result), bodyText: body };
            return { status: result.status, type: result.headers.get('content-type'), body };
        };
        if (spec.id === 'default') {
            const observations = await peers.drive(name, post);
            fs.writeFileSync(path.join(out, name + '-translations.json'), JSON.stringify({ baseline, rows: observations }, null, 2) + '\n');
            translations[name] = observations.map(row => ({ ...row, calls: row.calls.map(call => ({
                ...call, headers: providerHeadersForComparison(call.headers),
            })) }));
        }
        if (!restart) assert.equal((await post('secrets/write', { key: 'deepl', value: secret })).status, 200);
        if (!restart && spec.replaceAfterBoot) fs.writeFileSync(config, configText(spec.replaceAfterBoot));
        assert.equal(outbound.length, 0, 'no provider traffic during startup');
        for (const [i, lang] of spec.langs.entries()) {
            const input = { text, lang, endpoint: i % 2 ? 'pro' : 'free' };
            const response = await post('translate/deepl', input);
            const calls = outbound.splice(0);
            rows.push({ id: id + '-' + i, input, response, calls });
            console.log(name, id, i, response.status, calls.length, calls[0]?.body);
            if (stockLeg) {
                assert.equal(calls.length, 1, id + ' must reach exactly one peer');
                assert.equal(calls[0].endpoint, input.endpoint);
                assert.equal(response.body, responseText);
            }
        }
    } finally {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGINT');
        const timer = setTimeout(() => proc.kill('SIGKILL'), 10000);
        try {
            const [code, signal] = await done;
            assert.ok(code === 0 || signal === 'SIGINT', 'unexpected exit ' + name + ' ' + id);
        } finally { clearTimeout(timer); }
    }
}
async function run(name) {
    const rows = [];
    try {
        for (const spec of inputs) {
            const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'formality-'));
            try {
                await visit(name, spec, tree, rows);
                if (spec.replaceAfterBoot) await visit(name, spec, tree, rows, true);
            } finally { fs.rmSync(tree, { recursive: true, force: true }); }
        }
    } finally {
        fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ baseline, inputs, rows }, null, 2) + '\n');
    }
    return rows.map(row => ({ ...row, calls: row.calls.map(call => ({
        ...call, headers: providerHeadersForComparison(call.headers),
    })) }));
}
fs.mkdirSync(out);
try {
    const expected = await run('stock');
    const observed = label => expected.find(row => row.id === label).calls[0].body;
    assert.notEqual(observed('startup-0'), observed('restart-0'), 'boot configuration must affect the actual form');
    assert.notEqual(observed('default-0'), observed('configured-0'), 'configuration must discriminate');
    assert.notEqual(observed('configured-1'), observed('environment-0'), 'environment override must discriminate');
    const actual = await run('candidate');
    for (const [i, row] of expected.entries()) assert.deepEqual(actual[i], row, 'DeepL ' + row.id);
    assert.equal(actual.length, expected.length);
    assert.ok(fs.readFileSync(path.join(out, 'stock.json')).equals(
        fs.readFileSync(path.join(root, 'tests/compat/deepl/stock.json'))), 'stock formality observation changed');
    assert.deepEqual(translations.candidate, translations.stock);
    assert.ok(fs.readFileSync(path.join(out, 'stock-translations.json')).equals(
        fs.readFileSync(path.join(root, 'tests/compat/translation/stock.json'))), 'stock translation observation changed');
} finally {
    await Promise.all([close(free.server), close(pro.server), peers.close()]);
}
