import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { captureArguments, plan } from '../../tools/oracle/profile-runner.mjs';

const pins = [
    ['1.19.0', '06bde939fb1e9c4c8d8641d810f0a916b5bce127', '896440ffb4c5cc36368f2732a3b73ce7b8c9a156216108e1bb890f346f7eb99b'],
    ['1.19.1', '82b64a45c34facbc98ff4b9f33c067d3ccab6a17', '4111b2568a5f1b47d25f3f73720b754ab252b7aae49c902321c72b600de0b305'],
];

for (const [version, commit, digest] of pins) {
    test(`chat asset revalidation replays the independently captured ${version} asset`, () => {
        const [row] = plan(version, ['chats-static-validators']);
        const directory = path.join('scratch', 'tests', 'oracle', version);
        assert.equal(row.recorder, 'tools/record-chats-static-validators.mjs');
        assert.equal(row.file, `${version}/chats-static-validators.json`);
        assert.deepEqual(captureArguments(row, 'scratch', 'unused'), {
            mkdir: directory, args: [path.join(directory, 'chats-static-validators.json'), version],
        });
        const bytes = readFileSync(new URL(row.file, import.meta.url));
        assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
        const observation = JSON.parse(bytes);
        assert.deepEqual(observation.baseline, { version, commit });
        assert.equal(observation.assetPath, '/scripts/chats.js');
        assert.deepEqual(observation.cases.map(x => x.response.status), [200, 200, 304, 200, 304, 206, 200]);
    });
}
