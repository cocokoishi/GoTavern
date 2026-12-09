import assert from 'node:assert/strict';
import { test } from 'node:test';
import { processStartTicks, readKernelSubject, sameKernelSubject } from './soak-subject-linux.mjs';

test('kernel starttime is independent of spaces and parentheses in comm', () => {
    const suffix = 'S ' + Array.from({ length: 18 }, (_, i) => String(i + 1)).join(' ') +' 9007199254740993 123';
    const row = '55 (a) (b job)) ' + suffix;
    assert.equal(processStartTicks(row, 55), '9007199254740993');
    assert.throws(() => processStartTicks(row, 56), /stat identity/);
    assert.throws(() => processStartTicks(row.replace(') S ', ') Z '), 55), /no longer running/);
    assert.throws(() => processStartTicks('55 (a) S 1 2', 55), /kernel start ticks/);
});

test('reboot or a recycled PID cannot match the original subject', () => {
    const a = { pid: 55, startTicks: '123', bootHash: 'a'.repeat(64) };
    assert.ok(sameKernelSubject(a, { ...a }));
    assert.equal(sameKernelSubject(a, { ...a, startTicks: '124' }), false);
    assert.equal(sameKernelSubject(a, { ...a, bootHash: 'b'.repeat(64) }), false);
    assert.equal(sameKernelSubject(a, { ...a, pid: 56 }), false);
});

test('kernel counters on the real test process give a stable reading', { skip: process.platform !== 'linux' }, async () => {
    const first = await readKernelSubject(process.pid);
    assert.ok(sameKernelSubject(first, await readKernelSubject(process.pid)));
});
