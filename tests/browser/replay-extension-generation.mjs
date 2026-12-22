// Read only the public, synthetic shard reports. Run the comparator on the two
// original captures again, then change disposable copies of the requests.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeGeneration } from './extension-generation.mjs';
import { loadLock, needsGenerationLeg, sha256 } from './third-party-extensions.mjs';

const [root, ...args] = process.argv.slice(2);
assert.ok(root && args.length === 0, 'expected the directory containing all shard files');
const here = path.dirname(fileURLToPath(import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const scratch = mkdtempSync(path.join(os.tmpdir(), 'extension-request-check-'));
const goFile = path.join(scratch, 'gotavern.json');
const pinFile = path.join(scratch, 'pinned.json');
const { lock, sha256: lockDigest } = loadLock();

function compare(capture) {
    const { name, mode, gotavern, pinned, legsProduced, comparison } = capture;
    writeFileSync(goFile, JSON.stringify(gotavern));
    writeFileSync(pinFile, JSON.stringify(pinned));
    const run = spawnSync(process.execPath, [path.join(here, 'compare-generation-legs.mjs'), goFile, pinFile], {
        env: { ...process.env, PROBE_SOURCE: 'custom', PROBE_MODE: mode },
        encoding: 'utf8',
    });
    assert.ok(!run.error && run.stdout, name + ' ' + mode + ' comparator produced no report');
    const parsed = JSON.parse(run.stdout);
    const decision = judgeGeneration({ name, mode, gotavern, pinned, parsed, status: run.status, comparison, legsProduced });
    return { parsed, decision };
}

function verify() {
    const first = read(path.join(root, 'shard-1.json'));
    const { shardCount, headSha, runId, runAttempt } = first.provenance;
    assert.ok(Number.isInteger(shardCount) && shardCount > 0);
    const entries = new Map();
    for (let index = 1; index <= shardCount; index++) {
        const { provenance: info, rows } = read(path.join(root, 'shard-' + index + '.json'));
        assert.deepEqual([info.extensionsLockSha256, info.shardIndex, info.shardCount, info.runId, info.headSha, info.runAttempt],
            [lockDigest, index, shardCount, runId, headSha, runAttempt], 'shard provenance');
        for (const row of rows) {
            assert.equal(entries.has(row.name), false, 'duplicate ' + row.name);
            entries.set(row.name, row);
        }
    }
    assert.equal(entries.size, lock.selected.length);
    const pairs = [];
    const decisions = [];
    const missing = [];
    let withLookup, withCancel;
    for (const extension of lock.selected) {
        const { name, commit } = extension;
        const row = entries.get(name);
        assert.equal(row?.commit, commit, name + ' revision');
        if (!needsGenerationLeg(extension)) continue;
        if (row.generationLeg?.verdict !== 'PASS') {
            missing.push(name);
            continue;
        }
        const dir = path.join(root, 'work', name);
        const load = suffix => read(path.join(dir, 'generation-' + suffix + '.json'));
        for (const mode of ['nonstream', 'cancel']) {
            const result = row.generationLeg.comparisons[mode];
            assert.deepEqual(result.legsProduced, [0, 0], name + ' ' + mode + ' failed leg');
            const capture = {
                name, mode, comparison: 'generation-comparison-' + mode + '.json',
                gotavern: load('gotavern-' + mode), pinned: load('pinned-' + mode),
                legsProduced: result.legsProduced,
            };
            const { parsed, decision } = compare(capture);
            assert.deepEqual(parsed, load('comparison-' + mode), name + ' ' + mode + ' fresh comparison');
            decisions.push({ decision, result, label: name + ' ' + mode });
            assert.ok(decision.pass, name + ' ' + mode + ' refused');
            pairs.push({
                name, mode, primary: decision.primary,
                list: parsed.providerRequestEqual ? 'match' : 'mismatch',
                window: decision.windowBoundaryException?.reason ?? null,
                settled: parsed.guards.bothLegsSettledAfterSend,
            });
            if (mode === 'nonstream' && capture.gotavern.recording[0]?.method === 'GET') withLookup ??= capture;
            if (mode === 'cancel') withCancel ??= capture;
        }
    }
    console.log('Reproduced ' + pairs.length + ' comparison files from raw captures. Missing generation coverage', missing);
    assert.ok(withLookup, 'need a model lookup before a completion');
    assert.ok(withCancel, 'need an observed cancellation');
    const refused = [];
    function refuse(label, capture, change, reason) {
        const changed = structuredClone(capture);
        const post = changed.gotavern.recording.find(req => req.method === 'POST');
        assert.ok(post?.body);
        change(post, changed.gotavern);
        const { parsed, decision } = compare(changed);
        if (label === 'first POST bytes after a matching model lookup') {
            assert.equal(parsed.providerRequestEqual, false, 'control did not alter the wire');
            assert.deepEqual(parsed.bodyDifferences, [], 'control must preserve JSON semantics');
        }
        assert.equal(decision.pass, false, 'refuse changed ' + label);
        assert.match(decision.primary.error, reason, label + ' refused for the wrong reason');
        refused.push(label);
        console.log('Refused changed ' + label);
    }

    refuse('first POST bytes after a matching model lookup', withLookup, post => {
        post.body += ' ';
        post.bodyLength = Buffer.byteLength(post.body);
        post.bodySha256 = sha256(post.body);
    }, /different first completion/);
    refuse('raw bytes under a stale digest', withLookup, post => {
        post.body = ' ' + post.body.slice(1);
    }, /length or digest/);
    refuse('recorded length', withLookup, post => { post.bodyLength++; }, /length or digest/);
    refuse('request method', withLookup, post => { post.method = 'PUT'; }, /missing first|unexpected method/);
    refuse('raw target', withLookup, post => { post.path += '?extra'; }, /unexpected method, target/);
    refuse('missing completion', withLookup, (_, leg) => { leg.recording = leg.recording.slice(0, 1); }, /missing first/);
    refuse('Stop click', withCancel, (_, leg) => { leg.streamState.stopClickedAt = null; }, /Stop/);
    refuse('Stop event', withCancel, (_, leg) => {
        leg.events = leg.events.filter(e => e.name !== 'GENERATION_STOPPED');
    }, /Stop/);
    refuse('peer disconnection', withCancel, post => { post.clientDisconnected = false; }, /disconnection/);
    refuse('written frames', withCancel, post => { post.framesWritten = 0; }, /disconnection/);
    for (const original of [withLookup, withCancel]) {
        assert.equal(compare(original).decision.pass, true, 'original ' + original.mode + ' after controls');
    }
    console.log('Accepted both original pairs after ' + refused.length + ' rejected changes');
    assert.deepEqual(missing, [], 'all generation-capable extensions need both modes');
    for (const { decision, result, label } of decisions) assert.deepEqual(decision, result, label + ' replay verdict');
    const report = { schemaVersion: 1, headSha, runId, runAttempt, lockDigest, pairs, refused };
    writeFileSync(path.join(root, 'evidence/generation.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
    console.log('Verified ' + pairs.length + ' measured extension completions, including '
        + pairs.filter(p => p.primary.stopAndDisconnect).length + ' cancellations');
    for (const pair of pairs.filter(p => p.window)) console.log('Window limit', pair);
}

try {
    verify();
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
