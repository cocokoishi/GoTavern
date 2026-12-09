import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

const prefix = 'settings_default-user_';
const namePattern = /^settings_default-user_\d{8}-\d{6}\.json$/;

export function snapshotNames(rows) {
    assert(Array.isArray(rows), 'expected an array of owner snapshots');
    const names = new Set();
    for (const {name} of rows) {
        assert.match(name, namePattern, 'unexpected owner snapshot name');
        assert(!names.has(name), 'duplicate owner snapshot name in listing');
        names.add(name);
    }
    return names;
}

function stockWallSecond(now) {
    const pad = n => String(n).padStart(2, '0');
    return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate()), '-',
        pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds())].join('');
}

export async function waitForFreshSnapshotSecond(rows, {
    wallNow = () => new Date(),
    activeNow = () => performance.now(),
    sleep = delay,
} = {}) {
    // Stock names backups with local wall-clock seconds, and a second write
    // to the same name replaces it. Keep the timeout on a monotonic clock.
    const mostRecent = [...snapshotNames(rows)].map(name => name.slice(prefix.length, -5))
        .reduce((latest, candidate) => latest < candidate ? candidate : latest, stockWallSecond(wallNow()));
    const deadline = activeNow() + 3000;
    while (stockWallSecond(wallNow()) <= mostRecent) {
        assert(activeNow() < deadline, 'stock snapshot clock did not reach a fresh second');
        await sleep(20);
    }
}

export function selectNewManualSnapshot(before, after) {
    const beforeNames = snapshotNames(before);
    const afterNames = snapshotNames(after);
    // The pristine fixture is well below the stock retention limit.
    assert([...beforeNames].every(name => afterNames.has(name)), 'an existing snapshot disappeared during the manual save');
    const newRows = after.filter(({name}) => !beforeNames.has(name));
    assert.equal(newRows.length, 1, 'manual snapshot must add exactly one new name');
    return newRows[0];
}
