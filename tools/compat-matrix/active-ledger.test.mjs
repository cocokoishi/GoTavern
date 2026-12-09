import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { verifyLedger } from './active-ledger.mjs';
import { loadProfile } from './provisional.mjs';
const profile = loadProfile();
const baseline = profile.baseline;
const go = 'a'.repeat(40), other = 'b'.repeat(40);
function sample(content = { stock: baseline.commit, goCommit: go }) {
    const bytes = Buffer.from(JSON.stringify(content));
    const rows = profile.rows.map(({ id, captures }) => ({
        id, captures, receipts: [], reason: 'Only the documented ordinary actions were observed.',
        status: id === 'server-plugins' ? 'EXCLUDED' : captures.length ? 'SCOPED' : 'OPEN',
    }));
    const receipt = { file: 'tests/compat/evidence/sample.json', sha256: createHash('sha256').update(bytes).digest('hex'),
        goCommit: go, upstreamCommit: baseline.commit, upstreamVersion: baseline.version, scope: rows[0].reason };
    rows[0].receipts.push(receipt);
    const data = { schemaVersion: 1, baseline: {...baseline}, rows };
    return {data, rows, receipt, check: candidate => verifyLedger(data, profile, () => bytes, candidate)};
}
test('other-SHA scoped receipts never count for the selected candidate', () => {
    const s = sample(); assert.deepEqual(s.check(other), {candidate: other, matchingReceiptCitations: 0, otherReceiptCitations: 1, releaseReady:false});
    assert.equal(s.check(go).matchingReceiptCitations, 1); assert.equal(s.check(go).releaseReady, false);
});
for (const [name, mutate] of Object.entries({
    'wrong baseline': s => s.data.baseline.commit = other,
    'missing capability': s => s.rows.pop(),
    'duplicate capability': s => s.rows[1].id = s.rows[0].id,
    'invented PROVEN': s => s.rows[0].status = 'PROVEN',
    'promotion of packaging': s => s.rows.find(r => r.id === 'packaging-release').status = 'SCOPED',
    'digest mismatch': s => s.receipt.sha256 = '0'.repeat(64),
    'stale receipt falsely rebound': s => s.receipt.goCommit = other,
    'wrong receipt upstream': s => s.receipt.upstreamCommit = other,
    'unknown capture': s => s.rows[0].captures = ['unregistered.json'],
    'off-tree file': s => s.receipt.file = '../sample.json',
    'unknown claim': s => s.data.releaseReady = true,
})) test(name, () => {const s = sample(); mutate(s); assert.throws(() => s.check(go));});
test('recognizes pinned stock roundtrip and native single-host receipt shapes', () => {
    for (const content of [{pinned:baseline,goCommit:go},{result:{upstream:baseline,preview:go}}]) {
        assert.equal(sample(content).check(go).matchingReceiptCitations, 1);
    }
    assert.throws(() => sample({result:{upstream:{...baseline,commit:other},preview:go}}).check(go));
});
test('requires both native host results to bind the same exact Go and upstream commits', () => {
    const d = JSON.parse(readFileSync(new URL('../../tests/compat/evidence/native-arm64-preview-5458.json',import.meta.url)));
    const s = sample(d); s.receipt.goCommit=d.previewCommit; assert.equal(s.check(d.previewCommit).matchingReceiptCitations,1);
    d.windows.result.commit=other; const bad=sample(d); bad.receipt.goCommit=d.previewCommit; assert.throws(()=>bad.check(d.previewCommit));
});
