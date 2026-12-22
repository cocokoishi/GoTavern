// An extra all-20 drive holds one prompt request. The normal load,
// cluster and timed drives never use the hold. Compare the request which
// supplied the visible response, using stock's bytes in that same order.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.argv[2];
const relative = 'SillyTavern-Horae/prompts/en/customSystemPrompt.txt';
const endpoint = '/scripts/extensions/third-party/' + relative;
const original = await fs.readFile(path.join(process.env.GOTAVERN_EXTENSION_SEED_ROOT, relative));
const sha = createHash('sha256').update(original).digest('hex');
assert.ok(original.length > 0);
async function leg(name, phase) {
    const file = path.join(root, 'legs', 'all20-' + name + '-' + phase + '.json');
    const report = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(report.subject, name === 'go' ? 'gotavern' : 'pinned');
    assert.equal(report.phase, phase);
    assert.equal(report.failure, null);
    assert.equal(report.plan.names.length, 20);
    const prompts = report.rows.filter(r => r.sameOrigin && r.method === 'GET' && r.path === endpoint);
    const sends = report.steps.filter(s => s.name === 'load-turn-sent' && s.ok);
    assert.equal(sends.length, 1);
    assert.equal(prompts.length, 1);
    const send = sends[0].detail;
    return { probe: report.orderProbe, resource: prompts[0], chat: report.chat, send };
}

function compare({ go, stock }) {
    for (const { probe, resource, chat, send } of [stock, go]) {
        assert.ok(probe.path === endpoint && probe.visits.length === 1 && probe.visits[0].registered, 'delayed request');
        assert.ok(resource.status === 200 && resource.bodyLength === original.length && resource.bodySha256 === sha, 'prompt file');
        assert.ok(send.providerRequests === 1 && chat.markerPresent && chat.marker === send.marker
            && chat.lastText === send.reply && chat.lastIsUser === false && /^CORPUS_REPLY_\d+$/.test(send.reply), 'delivered reply');
        const trace = send.trace;
        const relay = trace.promptHandlers.indexOf('bound _onPromptReady');
        const horae = trace.promptHandlers.indexOf('onPromptReady');
        assert.ok(relay >= 0 && horae > relay, 'listener order');
        assert.ok(send.relay === true && send.inputAtPeer === false && trace.horaeTag === true, 'relay and Horae tag');
        assert.equal(send.transport, 'sse', 'streaming response');
        assert.deepEqual(trace.roles, ['system', 'user', 'system'], 'message roles');
        assert.equal(trace.method, 'POST', 'request method');
        assert.equal(trace.target, '/v1/chat/completions', 'request target');
        assert.ok(trace.fields?.length > 0 && send.bytes > 0 && /^[0-9a-f]{64}$/.test(send.wire), 'measured request');
    }
    // peerFields verifies the ephemeral Host, hashes Authorization and
    // retains duplicate values in arrival order. No JSON normalization.
    assert.deepEqual(go.send.trace.fields, stock.send.trace.fields, 'request headers');
    assert.equal(go.send.marker, stock.send.marker, 'paired input');
    assert.equal(go.send.bytes, stock.send.bytes, 'body length');
    assert.equal(go.send.wire, stock.send.wire, 'body digest');
}

const changes = [
    ['delayed request', r => { r.probe.visits[0].registered = false; }],
    ['prompt file', r => { r.resource.bodyLength++; }],
    ['delivered reply', r => { r.send.reply += '0'; }],
    ['listener order', r => { r.send.trace.promptHandlers.reverse(); }],
    ['relay and Horae tag', r => { r.send.trace.horaeTag = false; }],
    ['streaming response', r => { r.send.transport = 'json'; }],
    ['message roles', r => { r.send.trace.roles.pop(); }],
    ['request method', r => { r.send.trace.method = 'GET'; }],
    ['request target', r => { r.send.trace.target += '?other'; }],
    ['measured request', r => { r.send.trace.fields = []; }],
    ['request headers', r => { r.send.trace.fields.push(['x-extra', 'v']); }],
    ['paired input', r => { r.send.marker += '0'; r.chat.marker = r.send.marker; }],
    ['body length', r => { r.send.bytes++; }],
    ['body digest', r => { r.send.wire = (r.send.wire[0] === '0' ? '1' : '0') + r.send.wire.slice(1); }],
];
const result = { promptSha256: sha, phases: [] };
for (const phase of ['before', 'after']) {
    const pair = { go: await leg('go', phase), stock: await leg('pinned', phase) };
    compare(pair);
    const refused = [];
    for (const [label, corrupt] of changes) {
        const altered = structuredClone(pair);
        corrupt(altered.go);
        assert.throws(() => compare(altered), error => error.code === 'ERR_ASSERTION' && error.message.startsWith(label), label);
        refused.push(label);
        console.log(phase, 'refused', label);
    }
    compare(pair);
    const { bytes, wire } = pair.stock.send;
    result.phases.push({ phase, bytes, wire, refused });
    console.log(phase, 'restored', bytes, wire, refused.length, 'controls');
}
await fs.writeFile(path.join(root, 'relay-checks.json'), JSON.stringify(result, null, 2) + '\n');
