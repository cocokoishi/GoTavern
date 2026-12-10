import assert from 'node:assert/strict';
import test from 'node:test';
import { requireSoakAttestation } from './beta2-soak-attestation.mjs';

const candidate = 'a'.repeat(40);
const binary = 'b'.repeat(64);
const report = 'c'.repeat(64);
const complete = ['beta2-mixed-work-v2', candidate, binary, report].join(':');
test('accepts only the protected attestation matching both publication inputs', () => {
    assert.equal(requireSoakAttestation(complete, candidate, binary), report);
    assert.throws(() => requireSoakAttestation([candidate,binary,report].join(':'),candidate,binary), /invalid/);
    assert.throws(() => requireSoakAttestation(complete.replace('-v2:', '-v3:'),candidate,binary), /invalid/);
    assert.throws(() => requireSoakAttestation('', candidate, binary), /missing or invalid/);
    assert.throws(() => requireSoakAttestation(complete + '\n', candidate, binary), /invalid/);
    assert.throws(() => requireSoakAttestation(candidate + ':' + binary, candidate, binary), /invalid/);
    assert.throws(() => requireSoakAttestation(complete, 'd'.repeat(40), binary), /another candidate/);
    assert.throws(() => requireSoakAttestation(complete, candidate, 'd'.repeat(64)), /differs/);
});
