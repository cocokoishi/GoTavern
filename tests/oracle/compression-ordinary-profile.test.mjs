import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {plan, captureArguments} from '../../tools/oracle/profile-runner.mjs';

for (const [version, commit, digest] of [
    ['1.19.0', '06bde939fb1e9c4c8d8641d810f0a916b5bce127', '501ee37060eeaa9b81759e50d51af140d0fa0849555ac8e26432aeb86ff8ac12'],
    ['1.19.1', '82b64a45c34facbc98ff4b9f33c067d3ccab6a17', 'e2fe9516da4bb6e82f0e1f2c0581e37dc06b36afad3a62b8cbc445aeb2a382f5'],
]) test(version + ' replays normal gzip against its own exact decoded stock bytes', () => {
    const [row] = plan(version, ['compression-ordinary']);
    assert.equal(row.recorder, 'tools/scoped/record-compression-ordinary.mjs');
    assert.equal(row.file, version + '/compression-ordinary.json');
    const dir = path.join('scratch', 'tests', 'oracle', version);
    assert.deepEqual(captureArguments(row, 'scratch', 'unused'), {
        mkdir: dir, args: [path.join(dir, 'compression-ordinary.json')],
    });
    const bytes = readFileSync(new URL(row.file, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
    const fixture = JSON.parse(bytes);
    assert.deepEqual(fixture.baseline, {version, commit});
    assert.deepEqual(Object.keys(fixture.observations), ['script', 'settings']);
    for (const {identity, gzip, sameDecodedBody} of Object.values(fixture.observations)) {
        assert.equal(sameDecodedBody, true);
        assert.equal(identity.status, 200);
        assert.equal(gzip.status, 200);
        assert.equal(identity.contentEncoding, null);
        assert.equal(gzip.contentEncoding, 'gzip');
        assert.equal(identity.varyAcceptEncoding, true);
        assert.equal(gzip.varyAcceptEncoding, true);
        assert.ok(identity.projectionBytes > 1024);
        assert.match(identity.projectionSHA256, /^[a-f0-9]{64}$/);
        assert.deepEqual({...gzip, contentEncoding: null}, identity);
    }
});
