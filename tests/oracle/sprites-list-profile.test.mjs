import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';

test('offline expression listing receives the explicit active pin before its empty output directory', () => {
    const [row] = plan('1.19.1',['sprites-list-ordinary']);
    const dir = path.join('scratch','tests','oracle','1.19.1');
    assert.deepEqual(captureArguments(row,'scratch','unused'),{mkdir:dir,args:['1.19.1',dir]});
    assert.equal(row.recorder,'tools/record-sprites-list-ordinary.mjs');
    assert.equal(row.file,'1.19.1/sprites-list-ordinary.json');
    const bytes = readFileSync(new URL(row.file,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),'5ad8846f849128f63a4f031d32161414447793b5a70a86ac3a0df0545367cccf');
    const tape = JSON.parse(bytes);
    assert.deepEqual(tape.baseline,{version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'});
    assert.deepEqual(tape.cases.map(c=>c.rows.length),[2,1,0,0,2]);
    assert.throws(()=>plan('1.19.0',['sprites-list-ordinary']),/no verified scoped recorder/);
});
