import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { inspect, loadProfile, sealHistoricalClaims } from './provisional.mjs';

test('current observations do not inherit historical capability verdicts', () => {
    const result = inspect();
    assert.ok(result.scoped > 0 && result.unverified > 0);
    assert.equal(result.capabilities, result.scoped + result.unverified);
    assert.equal(result.releaseReady, false);
    const rows = loadProfile().rows;
    assert.equal(rows.find(r => r.id === 'whole-session-e2e').status, 'UNVERIFIED');
    const stream = rows.find(r => r.id === 'streaming-and-cancel');
    assert.equal(stream.status, 'SCOPED_CAPTURE', 'loopback stream capture is not the full old provider PASS');
    assert.deepEqual(stream.captures, ['loopback-sse.json', 'stream-termination.json']);
    const world = rows.find(r => r.id === 'world-info');
    assert.equal(world.status, 'SCOPED_CAPTURE', 'ordinary API lifecycle is not the full old browser PASS');
    assert.deepEqual(world.captures, ['worldinfo-ordinary.json', 'world-import-edit.json', 'worldinfo-routes.json']);
    const cmd = fileURLToPath(new URL('./provisional.mjs', import.meta.url));
    assert.equal(spawnSync(process.execPath, [cmd]).status, 0);
    const release = spawnSync(process.execPath, [cmd, '--require-release'], { encoding: 'utf8' });
    assert.equal(release.status, 1);
    assert.match(release.stderr, /not release evidence/);
});

test('reject omitted capabilities, stale captures, unsupported PASS and mixed identity', () => {
    for (const [mutate, reason] of [
        [p => p.rows.pop(), /unaccounted/], [p => p.rows.push(p.rows[0]), /duplicate/],
        [p => p.rows[0].captures = ['sillytavern-1.19.0-fresh-start.json'], /not registered/],
        [p => p.rows[0].status = 'PASS', /only scoped/], [p => p.baseline.commit = '0'.repeat(40), /mismatch/],
        [p => { const row = p.rows.find(r => r.id === 'chats'); row.captures = row.captures.filter(c => c !== 'repeat-chat-upload.json'); }, /unmapped scoped captures: repeat-chat-upload/],
        [p => p.historicalClaimsSHA256 = '', /historical/],
    ]) {
        const p = loadProfile(); mutate(p); assert.throws(() => inspect(p), reason);
    }
});

test('only the generated test and workflow totals can change without altering any historical claim', () => {
    const base = JSON.parse(readFileSync(new URL('../../docs/compatibility-matrix.json', import.meta.url)));
    const changed = structuredClone(base);
    changed.derived.goTestFunctions.inTree++;
    changed.derived.workflows.jobsInTree++;
    changed.derived.workflows.inTree++;
    const seal = value => sealHistoricalClaims(JSON.stringify(value));
    assert.equal(seal(changed), seal(base));
    changed.rows[0].status = changed.rows[0].status === 'PASS' ? 'FAIL' : 'PASS';
    assert.notEqual(seal(changed), seal(base));
    const renamedPin = structuredClone(base);
    renamedPin.baseline.commit = '0'.repeat(40);
    assert.notEqual(seal(renamedPin), seal(base));
    changed.derived.workflows.jobsInTree = null;
    assert.throws(() => seal(changed), /invalid historical matrix counter/);
});
