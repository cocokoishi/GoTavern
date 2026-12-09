import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';

const pins = [
    ['1.19.0', '06bde939fb1e9c4c8d8641d810f0a916b5bce127', '7c29ba2b5a36642b8a93caa98a1777250be4eef54e3b79ae6a989b563d024fc6'],
    ['1.19.1', '82b64a45c34facbc98ff4b9f33c067d3ccab6a17', '5ad8846f849128f63a4f031d32161414447793b5a70a86ac3a0df0545367cccf'],
];

for (const [version, commit, digest] of pins) {
    test(`offline expression listing receives its own ${version} pin and empty output directory`, () => {
        const [row] = plan(version, ['sprites-list-ordinary']);
        const dir = path.join('scratch', 'tests', 'oracle', version);
        assert.deepEqual(captureArguments(row, 'scratch', 'unused'), {mkdir: dir, args: [version, dir]});
        assert.equal(row.recorder, 'tools/record-sprites-list-ordinary.mjs');
        assert.equal(row.file, `${version}/sprites-list-ordinary.json`);
        const bytes = readFileSync(new URL(row.file, import.meta.url));
        assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
        const tape = JSON.parse(bytes);
        assert.deepEqual(tape.baseline, {version, commit});
        assert.deepEqual(tape.cases.map(c => c.rows.length), [2, 1, 0, 0, 2]);
    });
}
