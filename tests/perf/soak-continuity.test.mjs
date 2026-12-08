import assert from 'node:assert/strict';
import test from 'node:test';
import { meetsQualificationDuration, observeSoakProgress, qualificationMinimumSeconds } from './soak-continuity.mjs';

const durationMs = qualificationMinimumSeconds * 1000;
const start = 300;
const startWall = 1_000_000_000;
const observe = ({ elapsed, wallElapsed = elapsed, gap = 610, label = 'wave 51987' }) =>
    observeSoakProgress({ start, startWall, now: start + elapsed, wall: startWall + wallElapsed,
        last: start + elapsed - gap, durationMs, label });

test('only a completed wave at or after the requested duration can finish the run', () => {
    assert.equal(observe({ elapsed: durationMs - 1 }).complete, false);
    assert.equal(observe({ elapsed: durationMs, wallElapsed: durationMs - 1 }).complete, false);
    assert.equal(observe({ elapsed: durationMs - 1, wallElapsed: durationMs }).complete, false);
    assert.equal(observe({ elapsed: durationMs }).complete, true);
});
test('a terminal stall cannot cross the 30-hour cutoff and qualify', () => {
    assert.throws(() => observe({ elapsed: durationMs + 10_000, gap: 20_001, label: 'finish' }),
        /workload continuity lost at finish/);
});
test('suspension that advances only wall time, and time reversal, both fail', () => {
    assert.throws(() => observe({ elapsed: durationMs, wallElapsed: durationMs + 20_001 }), /continuity lost/);
    assert.throws(() => observe({ elapsed: durationMs, gap: -1 }), /continuity lost/);
    assert.throws(() => observe({ elapsed: 100, wallElapsed: -1 }), /continuity lost/);
});

test('qualification needs 30 hours on both measured clocks, not the requested duration alone', () => {
    assert.equal(qualificationMinimumSeconds, 108_000);
    assert.equal(meetsQualificationDuration(108_000, 108_000), true);
    assert.equal(meetsQualificationDuration(108_001, 107_999.999), false);
    assert.equal(meetsQualificationDuration(107_999.999, 108_001), false);
    assert.equal(meetsQualificationDuration(36_061, 36_061), false);
    assert.equal(meetsQualificationDuration(Infinity, 108_000), false);
    assert.equal(meetsQualificationDuration(108_000, null), false);
});
