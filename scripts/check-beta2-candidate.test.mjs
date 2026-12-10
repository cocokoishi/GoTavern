import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { validateBeforeGate } from './check-beta2-candidate.mjs';

const sha = 'a'.repeat(40);
const binarySha = 'b'.repeat(64);
const gitFor = (head, status) => cmd => cmd === 'rev-parse' ? head : status;
test('checks exact clean candidate before touching its report', () => {
    const input = { sha, binarySha, readReport: () => assert.fail('should not read a report for an unrelated checkout') };
    assert.throws(() => validateBeforeGate({ ...input, checkGit: gitFor('c'.repeat(40), '') }), /does not match the checkout/);
    assert.throws(() => validateBeforeGate({ ...input, checkGit: gitFor(sha, ' M upstream/SILLYTAVERN_COMMIT') }), /tracked modifications/);
    assert.throws(() => validateBeforeGate({ ...input, binarySha: 'invalid' }), /independent full/);
});
// Negative fixtures only. No test creates or sets a protected repository value.
const short = Buffer.from(JSON.stringify({
    commit: sha, build: { revision: sha, modified: false }, binaryHash: binarySha,
    requestedSeconds: 120, workSeconds: 120, workWallSeconds: 120,
    schema:5, policy:'beta2-mixed-work-v2', profile:'qualification', status:'running', qualifiedSoak:false, errors:[],
}));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const input = { sha, binarySha, checkGit: gitFor(sha, ''), readReport: () => short };
const claim = ['beta2-mixed-work-v2', sha, binarySha, hash(short)].join(':');
test('requires the protected policy-tagged triple before reading a report', () => {
    const readReport = () => assert.fail('should not read before attestation');
    for (const attestation of [undefined, '', sha]) {
        assert.throws(() => validateBeforeGate({ ...input, readReport, attestation }), /protected Beta 2 soak attestation/);
    }
    assert.throws(() => validateBeforeGate({ ...input, readReport, attestation:claim.replace(sha,'c'.repeat(40)) }), /another candidate/);
    assert.throws(() => validateBeforeGate({ ...input, readReport, attestation:claim.replace(binarySha,'d'.repeat(64)) }), /differs from the soaked binary/);
});
test('different bytes do not match even if their parsed JSON is identical', () => {
    const readReport = () => Buffer.concat([short,Buffer.from('\n')]);
    assert.throws(() => validateBeforeGate({...input,attestation:claim,readReport}), /report bytes differ/);
});
test('short or interrupted runs cannot proceed even with byte identity', () => {
    assert.throws(() => validateBeforeGate({...input,attestation:claim}), /incomplete/);
    const interrupted = Buffer.from(JSON.stringify({...JSON.parse(short), requestedSeconds:120,workSeconds:120,workWallSeconds:119.99}));
    assert.throws(() => validateBeforeGate({...input,attestation:['beta2-mixed-work-v2',sha,binarySha,hash(interrupted)].join(':'),readReport:()=>interrupted}), /observed workload clocks/);
});
