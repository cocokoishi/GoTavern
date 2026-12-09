import assert from 'node:assert/strict';
import test from 'node:test';
import { appendSoakVolumeSample, sampleSoakVolumes } from './soak-resource-headroom.mjs';

const readFake = (volumes) => async location => {
    const value = volumes[location];
    if (value instanceof Error) throw value;
    return value;
};
const volume = (bavail, ffree, bsize = 4096) => ({ bavail, bsize, ffree });

test('reports zero free space separately for synthetic data and report volumes', async () => {
    const reading = await sampleSoakVolumes('a', 'b', readFake({ a: volume(0, 3), b: volume(9, 0) }));
    assert.deepEqual(reading, {
        data: { freeBytes: 0, freeInodes: 3 },
        report: { freeBytes: 36_864, freeInodes: 0 },
    });
});

test('tracks headroom lost then regained without discarding failure-time samples', async () => {
    const first = await sampleSoakVolumes('a', 'b', readFake({ a: volume(100, 100), b: volume(1000, 1000) }));
    const full = await sampleSoakVolumes('a', 'b', readFake({ a: volume(0, 50), b: volume(999, 999) }));
    const last = await sampleSoakVolumes('a', 'b', readFake({
        a: volume(75, 60), b: Object.assign(new Error('contains a local path'), { code: 'EACCES' }),
    }));
    const result = [first, full, last].reduce(appendSoakVolumeSample, undefined);
    assert.deepEqual(result, { first, latest: last, minimum: { ...full } });
    assert.equal(JSON.stringify(result).includes('local path'), false);
});

test('a stat failure is not reported as a full disk and does not invent minimums', async () => {
    const reading = await sampleSoakVolumes('a', 'b', readFake({
        a: volume(-1, 3), b: Object.assign(new Error('private'), {code: '/private/path'}),
    }));
    assert.deepEqual(reading, { data: { errorCode: 'INVALID_STATFS' }, report: { errorCode: 'STATFS_FAILED' } });
    assert.deepEqual(appendSoakVolumeSample(undefined, reading).minimum, {});
});
