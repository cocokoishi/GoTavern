import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';

test('custom page replay takes the exact active custom-only entry, not fresh-start or old tape', () => {
    const [row] = plan('1.19.1',['custom-404']);
    assert.equal(row.recorder,'tools/probe-node-reference.mjs');
    assert.deepEqual(captureArguments(row,'/scratch','/repo'),{mkdir:null,args:['/scratch','custom-404-1.19.1']});
    assert.equal(row.file,'1.19.1/custom-404.json');
    const bytes = readFileSync(new URL(row.file,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),'3952bd34b2a6076f13dd943f11faf60fbe209916276fdc6f3c6fc59dbfdc4d39');
    assert.deepEqual(JSON.parse(bytes).baseline,{version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'});
    assert.throws(()=>plan('1.19.0',['custom-404']),/no verified scoped recorder/);
});
