// Real stock and production HTTP transports, with only a loopback provider.
// The peer cannot finish a stream until the client has read its first event.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import * as z from 'node:zlib';
import { providerHeadersForComparison } from '../compare-observations.mjs';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';
import { awaitStockCsrf } from '../lib/stock-csrf-readiness.mjs';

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
const text = '{"id":"abc","choices":[{"index":0,"message":{"role":"assistant","content":"雪 / café"}}]}';
const frame = 'data: {"choices":[{"delta":{"content":"一 / café"}}]}\n\n';
const last = 'data: {"choices":[{"delta":{"content":"二"}}]}\n\ndata: [DONE]\n\n';
const busy = '{"error":{"type":"insufficient_quota","message":"额度"}}';
const encoders = {
    gzip: z.gzipSync, 'x-gzip': z.gzipSync, deflate: z.deflateSync, raw: z.deflateRawSync,
    'x-deflate': z.deflateRawSync, br: z.brotliCompressSync, identity: v => Buffer.from(v),
};
const cases = [
    ...Object.keys(encoders).map(codec => ({ id: 'json-' + codec, codec })),
    { id: 'override-identity', codec: 'identity', override: 'identity' },
    { id: 'override-br', codec: 'br', override: 'br' },
    { id: 'quota-br', codec: 'br', status: 429 },
    { id: 'stream-unauthorized', codec: 'br', status: 401, stream: true },
    { id: 'stream-br', codec: 'br', stream: true, hold: true },
    { id: 'abort-br', codec: 'br', stream: true, hold: true, abort: true },
    { id: 'proxy-raw', codec: 'raw', proxy: true },
    { id: 'proxy-wrapped', codec: 'deflate', proxy: true },
];
// Node-fetch joins all Content-Encoding fields before deciding whether
// it owns a decoder. Observe the opaque bytes, including invalid UTF-8,
// without sending a request to any external host.
const octets = Buffer.from([0, 0xff, 0x80, 0x26, 0x2b, 0x0d, 0x0a, 0x20, 0]);
const layered = z.brotliCompressSync(z.gzipSync(octets));
const fieldCases = [
    { id: 'json-private', fields: ['x-private'], bytes: Buffer.from(text) },
    { id: 'stream-private', fields: ['x-private'], bytes: Buffer.from(frame + last), stream: true },
    { id: 'proxy-private', fields: ['x-private'], bytes: octets, proxy: true },
    { id: 'proxy-zstd', fields: ['zstd'], bytes: z.zstdCompressSync(octets), proxy: true },
    { id: 'proxy-list', fields: ['gzip, br'], bytes: layered, proxy: true },
    { id: 'proxy-repeated', fields: ['gzip', 'br'], bytes: layered, proxy: true },
    { id: 'proxy-mixed-case', fields: ['GZiP'], bytes: z.gzipSync(octets), proxy: true },
    { id: 'json-repeated', fields: ['gzip', 'identity'], bytes: Buffer.from(text) },
];
// node-fetch 3.3.2 src/index.js:292-306 chooses Z_SYNC_FLUSH for
// gzip only. These are *complete HTTP messages*. The peer calls end()
// normally even when the gzip producer omitted a trailer.
const complete = z.gzipSync(text);
const syncOnly = input => z.gzipSync(input, { finishFlush: z.constants.Z_SYNC_FLUSH });
const head = z.gzipSync(text.slice(0, 11));
const tail = z.gzipSync(text.slice(11));
const gzipCases = [
    { id: 'json-no-trailer', fields: ['gzip'], bytes: complete.subarray(0, -8) },
    { id: 'json-short-size', fields: ['x-gzip'], bytes: complete.subarray(0, -1) },
    { id: 'json-sync', fields: ['gzip'], bytes: syncOnly(text) },
    { id: 'json-multi', fields: ['gzip'], bytes: Buffer.concat([head, tail]) },
    { id: 'json-multi-short', fields: ['gzip'], bytes: Buffer.concat([head, tail.subarray(0, -8)]) },
    { id: 'json-padded', fields: ['gzip'], bytes: Buffer.concat([complete, Buffer.alloc(16)]) },
    { id: 'proxy-no-trailer', fields: ['gzip'], bytes: z.gzipSync(octets).subarray(0, -8), proxy: true },
    { id: 'stream-sync', fields: ['x-gzip'], bytes: syncOnly(frame + last), stream: true },
];
const listen = async server => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
};
async function drive(origin, session, spec) {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    const row = { id: spec.id, requests: [] };
    if (spec.fields) row.fields = spec.fields;
    const closed = Promise.withResolvers();
    let encoder;
    const peer = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const raw = Buffer.concat(chunks);
        const headers = [];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
            const name = req.rawHeaders[i];
            let value = req.rawHeaders[i + 1];
            if (name.toLowerCase() === 'host') {
                assert.equal(value, peer.address().address + ':' + peer.address().port);
                value = '<loopback-authority>';
            }
            assert.ok(!['cookie', 'x-csrf-token'].includes(name.toLowerCase()));
            headers.push([name, value]);
        }
        row.requests.push({ method: req.method, rawTarget: req.url, headers, bodyLength: raw.length, bodySha256: digest(raw) });
        res.on('close', () => closed.resolve(!res.writableEnded));
        res.writeHead(spec.status ?? 200, {
            'content-type': spec.stream ? 'text/event-stream' : 'application/json',
            'content-encoding': spec.fields ?? (spec.codec === 'raw' ? 'deflate' : spec.codec),
        });
        if (spec.hold) {
            encoder = z.createBrotliCompress();
            encoder.pipe(res);
            encoder.write(frame);
            encoder.flush(z.constants.BROTLI_OPERATION_FLUSH);
        } else {
            const encoded = spec.bytes ?? encoders[spec.codec](spec.status ? busy : text);
            row.encoded = encoded.toString('base64');
            res.end(encoded);
        }
    });
    const endpoint = 'http://127.0.0.1:' + await listen(peer) + '/v1';
    const headers = { ...session, 'accept-encoding': 'identity', 'user-agent': 'compression-fixture', connection: 'close' };
    const payload = {
        chat_completion_source: 'custom', custom_url: endpoint, model: 'coding-test', stream: !!spec.stream,
        messages: [{ role: 'system', content: 'α' }, { role: 'user', content: 'a/b?c&d=e#f%20g 雪' }],
        max_tokens: 37, stop: ['X', '绿'], temperature: 0.3,
        custom_include_body: 'extra_fixture: 17',
        custom_include_headers: 'X-Synthetic: route/test' + (spec.override ? '\nAccept-Encoding: ' + spec.override : ''),
    };
    const url = spec.proxy ? origin + '/proxy/' + encodeURIComponent(endpoint + '/proxy?q=a%2Fb%3Fc%23d')
        : origin + '/api/backends/chat-completions/generate';
    try {
        const response = await fetch(url, {
            method: spec.proxy ? 'GET' : 'POST', redirect: 'error', signal,
            headers: spec.proxy ? headers : { ...headers, 'content-type': 'application/json' },
            body: spec.proxy ? undefined : JSON.stringify(payload),
        });
        row.browser = { status: response.status, type: response.headers.get('content-type'), encoding: response.headers.get('content-encoding') };
        if (spec.fields) {
            const body = Buffer.from(await response.arrayBuffer());
            row.browser.bodyBase64 = body.toString('base64');
            row.browser.bodyLength = body.length;
            row.browser.bodySha256 = digest(body);
        } else if (spec.hold) {
            const reader = response.body.getReader();
            let bytes = Buffer.alloc(0);
            while (!bytes.includes('\n\n')) {
                const chunk = await reader.read();
                if (chunk.done) throw Error('ended before first event');
                bytes = Buffer.concat([bytes, chunk.value]);
            }
            row.first = bytes.toString('utf8');
            assert.equal(row.first, frame, 'wrong initial event');
            if (spec.abort) {
                controller.abort();
                row.remoteAborted = await Promise.race([
                    closed.promise,
                    new Promise((_, reject) => setTimeout(() => reject(Error('provider cancellation timeout')), 5000).unref()),
                ]);
                assert.equal(row.remoteAborted, true);
            } else {
                encoder.end(last);
                for (;;) {
                    const chunk = await reader.read();
                    if (chunk.done) break;
                    bytes = Buffer.concat([bytes, chunk.value]);
                }
                row.browser.body = bytes.toString('utf8');
                assert.equal(row.browser.body, frame + last);
            }
        } else {
            row.browser.body = await response.text();
            if (!spec.status) assert.equal(row.browser.body, text, 'client did not receive the decoded payload');
        }
        assert.equal(row.requests.length, 1, 'expected exactly one peer request');
    } catch (err) {
        row.error = err.message.slice(0, 160);
    } finally {
        controller.abort();
        encoder?.destroy();
        peer.closeAllConnections();
        await new Promise(resolve => peer.close(resolve));
    }
    return row;
}

async function run(name) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-'));
    const config = path.join(tmp, 'config.yaml');
    fs.writeFileSync(config, 'enableUserAccounts: false\nskipContentCheck: true\nenableCorsProxy: true\n');
    const reserve = http.createServer();
    const port = await listen(reserve);
    await new Promise(resolve => reserve.close(resolve));
    const stockLeg = name === 'stock';
    const proc = spawn(stockLeg ? process.execPath : exe, [
        stockLeg ? 'server.js' : 'start', '--dataRoot', path.join(tmp, 'data'), '--configPath', config,
        '--listen', 'false', '--enableIPv4', 'true', '--enableIPv6', 'false', '--port', String(port),
        '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0',
    ], { cwd: stockLeg ? stock : tmp, stdio: ['ignore', 'pipe', 'pipe'] });
    const done = once(proc, 'exit');
    let tail = '';
    for (const stream of [proc.stdout, proc.stderr]) stream.on('data', b => { tail = (tail + b).slice(-4000); });
    const origin = 'http://127.0.0.1:' + port;
    const rows = [];
    try {
        const csrf = await awaitStockCsrf({ child: proc, origin, tail: () => tail });
        const Cookie = csrf.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
        const { token } = await csrf.json();
        assert.ok(Cookie && token);
        for (const spec of [...cases, ...fieldCases, ...gzipCases]) {
            const row = await drive(origin, { Cookie, 'X-CSRF-Token': token }, spec);
            rows.push(row);
            console.log(name, row.id, row.requests.length, row.browser?.status, row.error ?? 'received');
        }
    } finally {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGINT');
        const timer = setTimeout(() => proc.kill('SIGKILL'), 10000);
        try { await done; } finally { clearTimeout(timer); fs.rmSync(tmp, { recursive: true, force: true }); }
        fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ baseline, rows: rows.slice(0, cases.length) }, null, 2) + '\n');
        fs.writeFileSync(path.join(out, name + '-fields.json'), JSON.stringify({ baseline, rows: rows.slice(cases.length, cases.length + fieldCases.length) }, null, 2) + '\n');
        fs.writeFileSync(path.join(out, name + '-gzip.json'), JSON.stringify({ baseline, rows: rows.slice(cases.length + fieldCases.length) }, null, 2) + '\n');
    }
    return rows;
}

// Keep the two raw records. HTTP field names are case insensitive and
// net/http uses a different field order. Compare every value including
// duplicates, preserving order within a field. Never parse a provider body.
function comparable(rows) {
    return rows.map(row => ({ ...row, requests: row.requests.map(request => ({
        ...request, headers: providerHeadersForComparison(request.headers.map(([name, value]) => ({ name, value }))),
    })) }));
}
fs.mkdirSync(out);
const expected = await run('stock');
assert.deepEqual(expected.filter(row => row.error), [], 'stock must reach every observation');
const fields = expected.slice(cases.length, cases.length + fieldCases.length);
assert.deepEqual(fields.map(row => row.id), fieldCases.map(spec => spec.id));
for (const row of fields) {
    assert.equal(row.requests.length, 1, row.id);
    assert.equal(row.browser.status, 200, row.id);
    assert.ok(row.browser.bodyLength > 0 && row.encoded, row.id);
}
assert.notEqual(fields.find(row => row.id === 'proxy-mixed-case').browser.bodyBase64,
    fields.find(row => row.id === 'proxy-mixed-case').encoded, 'the single mixed-case gzip stream must exercise decoding');
const observedGzip = expected.slice(cases.length + fieldCases.length);
assert.deepEqual(observedGzip.map(row => row.id), gzipCases.map(spec => spec.id));
for (const [i, row] of observedGzip.entries()) {
    const spec = gzipCases[i];
    assert.equal(row.requests.length, 1, row.id);
    assert.equal(row.encoded, spec.bytes.toString('base64'), row.id);
    assert.equal(row.browser.status, 200, row.id);
    assert.deepEqual(Buffer.from(row.browser.bodyBase64, 'base64'),
        spec.proxy ? octets : Buffer.from(spec.stream ? frame + last : text), row.id);
}
const actual = await run('candidate');
assert.deepEqual(comparable(actual), comparable(expected));
assert.ok(fs.readFileSync(path.join(out, 'stock.json')).equals(
    fs.readFileSync(path.join(root, 'tests/compat/provider-codings/stock.json'))), 'stock evidence changed');
assert.ok(fs.readFileSync(path.join(out, 'stock-fields.json')).equals(
    fs.readFileSync(path.join(root, 'tests/compat/provider-codings/stock-fields.json'))), 'stock coding field observation changed');
assert.ok(fs.readFileSync(path.join(out, 'stock-gzip.json')).equals(
    fs.readFileSync(path.join(root, 'tests/compat/provider-codings/stock-gzip.json'))), 'stock gzip observation changed');
