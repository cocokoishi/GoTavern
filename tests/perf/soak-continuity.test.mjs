import assert from 'node:assert/strict';
import test from 'node:test';
import { meetsQualificationDuration, observeSoakProgress, qualificationMinimumSeconds } from './soak-continuity.mjs';

// Independent acceptance thresholds. This suite advances synthetic clocks; it
// does not run the workload or contribute any time to release qualification.
const floorSeconds = 108_000;
const finish = floorSeconds * 1000;
const maxGap = 20_000;
const start = 123.25;
const startWall = 1_720_000_000_000;
function observe(mono, wall, previous, overrides = {}) {
    return observeSoakProgress({ start, startWall, last: start + previous, now: start + mono,
        wall: startWall + wall, durationMs: finish, label: 'checked wave', ...overrides });
}

test('both independently measured clocks must complete the requested duration', () => {
    // Exercise every transition, including the boundary where only one clock
    // reaches the floor. Never refresh the previous clock on a rejected wave.
    for (const skew of [-maxGap, 0, maxGap]) {
        let previous = 0;
        for (let mono = 0; mono <= finish + maxGap; mono += maxGap) {
            const wall = Math.max(0, mono + skew);
            assert.deepEqual(observe(mono, wall, previous), {
                gap: mono - previous, monotonicMs: mono, wallMs: wall,
                complete: Math.min(mono, wall) >= finish,
            });
            previous = mono;
        }
    }
});

test('a short diagnostic can finish without qualifying as a release run', () => {
    assert.equal(observe(2500, 2499, 2000, { durationMs: 2500 }).complete, false);
    assert.equal(observe(2500, 2500, 2000, { durationMs: 2500 }).complete, true);
    assert.equal(meetsQualificationDuration(2.5, 2.5), false);
});

test('reject a first, mid-run or terminal stall even when the clocks agree', () => {
    for (const previous of [0, 450_000, finish - maxGap]) {
        const mono = previous + maxGap + 1;
        assert.throws(() => observe(mono, mono, previous), /continuity lost at checked wave/);
    }
});

test('reject a one-millisecond overshoot of allowed clock skew in either direction', () => {
    for (const drift of [-maxGap - 1, maxGap + 1]) {
        assert.throws(() => observe(finish, finish + drift, finish - 1), /continuity lost/);
    }
});

test('distinguish a repeated timestamp from reversal or pre-start clocks', () => {
    assert.deepEqual(observe(12, 14, 12), { gap: 0, monotonicMs: 12, wallMs: 14, complete: false });
    for (const [mono, wall, previous] of [[12, 12, 13], [-1, 0, -2], [0, -1, 0]]) {
        assert.throws(() => observe(mono, wall, previous), /continuity lost/);
    }
});

test('nonfinite timestamps cannot establish workload continuity', () => {
    for (const clock of ['now', 'wall', 'last', 'start', 'startWall']) {
        for (const invalid of [NaN, Infinity, -Infinity]) {
            assert.throws(() => observe(20, 20, 10, { [clock]: invalid }), /continuity lost/, clock);
        }
    }
});

test('release needs two finite numeric measurements at or above 30 hours', () => {
    assert.equal(qualificationMinimumSeconds, floorSeconds);
    for (const value of [floorSeconds - 0.001, floorSeconds - 1, 36_061, 0, -1, NaN,
        Infinity, -Infinity, String(floorSeconds), null, undefined]) {
        assert.equal(meetsQualificationDuration(value, floorSeconds + 1), false);
        assert.equal(meetsQualificationDuration(floorSeconds + 1, value), false);
    }
    for (const a of [floorSeconds, floorSeconds + 0.001, 2 * floorSeconds]) {
        for (const b of [floorSeconds, floorSeconds + 0.001, 2 * floorSeconds]) {
            assert.equal(meetsQualificationDuration(a, b), true);
        }
    }
});
