// Scoped historical observations, never a release authorization.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspect, loadProfile } from './provisional.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const version = '1.19.1', commit = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
const full = x => typeof x === 'string' && /^[a-f0-9]{40}$/.test(x);
const descriptive = s => typeof s === 'string' && s.trim().length >= 16;
function keys(obj, exact) {
    assert.deepEqual(Object.keys(obj).sort(), exact.split(' ').sort(), 'unexpected or missing field');
}

function receiptIdentity(d) {
    if (d.result?.preview) {
        assert.equal(d.result.upstream?.commit, commit);
        assert.equal(d.result.upstream?.version, version);
        return d.result.preview;
    }
    if (d.pinned) {
        assert.equal(d.pinned.commit, commit);
        assert.equal(d.pinned.version, version);
        return d.goCommit;
    }
    if (d.previewCommit) {
        const linux = d.linux.result, windows = d.windows.result;
        assert.equal(linux.preview, d.previewCommit);
        assert.equal(windows.commit, d.previewCommit);
        assert.deepEqual(linux.upstream, { version, commit });
        assert.equal(windows.upstreamCommit, commit);
        return d.previewCommit;
    }
    if (typeof d.stock === 'string') {
        assert.equal(d.stock, commit);
        return d.goCommit;
    }
    const pin = d.stock ?? d.baseline;
    assert.equal(pin?.commit, commit);
    assert.equal(pin?.version, version);
    return d.go?.commit ?? d.subject?.commit;
}

export function verifyLedger(data, profile, read, candidate = null) {
    keys(data, 'schemaVersion baseline rows');
    assert.equal(data.schemaVersion, 1);
    assert.deepEqual(data.baseline, { version, commit });
    assert(candidate === null || full(candidate), 'candidate requires full Go SHA');
    assert.equal(profile.rows.length, 22);
    const byId = new Map(profile.rows.map(row => [row.id, row]));
    let matching = 0, other = 0;
    for (const row of data.rows) {
        keys(row, 'id status captures receipts reason');
        const registered = byId.get(row.id);
        assert(registered && byId.delete(row.id), 'unknown or repeated capability');
        const excluded = row.id === 'server-plugins';
        const open = ['packaging-release', 'whole-session-e2e'].includes(row.id);
        assert.equal(row.status, excluded ? 'EXCLUDED' : open ? 'OPEN' : 'SCOPED');
        assert(descriptive(row.reason));
        assert(Array.isArray(row.captures) && Array.isArray(row.receipts));
        assert.deepEqual([...row.captures].sort(), [...registered.captures].sort(), 'capture membership or row mapping differs');
        if (excluded) assert.equal(row.receipts.length + row.captures.length, 0);
        const files = new Set();
        for (const r of row.receipts) {
            keys(r, 'file sha256 goCommit upstreamCommit upstreamVersion scope');
            assert.equal(r.upstreamCommit, commit);
            assert.equal(r.upstreamVersion, version);
            assert(descriptive(r.scope) && full(r.goCommit));
            assert(/^tests\/compat\/evidence\/[a-zA-Z0-9_-]+\.json$/.test(r.file) && !files.has(r.file));
            files.add(r.file);
            const bytes = read(r.file);
            assert.equal(createHash('sha256').update(bytes).digest('hex'), r.sha256, 'receipt digest mismatch');
            assert.equal(receiptIdentity(JSON.parse(bytes)), r.goCommit, 'receipt Go SHA mismatch');
            if (candidate === r.goCommit) matching++; else other++;
        }
    }
    assert.equal(byId.size, 0, 'missing capability');
    return { candidate, matchingReceiptCitations: matching, otherReceiptCitations: other, releaseReady: false };
}

export function auditLedger(candidate = null) {
    inspect(); // Verify active pin, capture registry and historical seal before using profile.
    const data = JSON.parse(readFileSync(path.join(root, 'docs/compatibility-matrix-1.19.1.json')));
    return verifyLedger(data, loadProfile(), f => {
        const target = path.resolve(root, f);
        assert.equal(realpathSync(target), target, 'receipt must be an in-tree regular path');
        return readFileSync(target);
    }, candidate);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    const args = process.argv.slice(2);
    let candidate = null, release = false;
    while (args.length) {
        const flag = args.shift();
        if (flag === '--candidate' && candidate === null && full(args[0])) candidate = args.shift();
        else if (flag === '--require-release' && !release) release = true;
        else throw Error('usage: active-ledger.mjs [--candidate <full-Go-SHA>] [--require-release]');
    }
    const report = auditLedger(candidate);
    console.log(JSON.stringify(report));
    if (release) { console.error('Scoped observations cannot qualify a formal release or a final-candidate mixed workload.'); process.exitCode = 1; }
}
