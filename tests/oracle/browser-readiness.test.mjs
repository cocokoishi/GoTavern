import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { waitForIdentity } from '../browser/port-lease.mjs';

test('browser readiness recognizes both pins but rejects wrong revision, product and release', async t => {
    const old = { version: '1.19.0', commit: '06bde939fb1e9c4c8d8641d810f0a916b5bce127' };
    const next = { version: '1.19.1', commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' };
    let body;
    const server = createServer((req, res) => res.end(JSON.stringify(body)));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const { port } = server.address();
    for (const [pin, other] of [[old,next], [next,old]]) {
        const correct = { agent: 'SillyTavern:' + pin.version + ':Cohee#1207', pkgVersion: pin.version };
        const check = () => waitForIdentity({ baseURL: 'http://127.0.0.1:' + port, port, childAlive: () => true,
            expectedPkgVersion: pin.version, expectedCommit: pin.commit, deadlineMs: 1500 });
        for (const n of [7, 9, 40]) {
            body = { ...correct, gitRevision: pin.commit.slice(0,n) };
            assert.deepEqual((await check()).version, body);
        }
        for (const wrong of [{ pkgVersion: other.version }, { agent: 'Other:1' }, { gitRevision: other.commit },
            { gitRevision: null }, { gitRevision: pin.commit.slice(0,6) }]) {
            body = { ...correct, gitRevision: pin.commit, ...wrong };
            await assert.rejects(check, /not the pinned baseline product/);
        }
    }
});
