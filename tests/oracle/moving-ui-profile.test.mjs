import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';
for(const [version,commit,digest] of [
    ['1.19.0','06bde939fb1e9c4c8d8641d810f0a916b5bce127','9ee5dbdcfd6bb02f73ed7284209e4c395371272733c4ed32b308b19e7a57ec5f'],
    ['1.19.1','82b64a45c34facbc98ff4b9f33c067d3ccab6a17','74b6fec90c2c5f61978ad53979333164f0367d861e1117aa2d91255c792833f4'],
]) test(version+' selects the observed layout save, update, fresh-session readback',()=>{
    const [row]=plan(version,['moving-ui-ordinary']);
    assert.equal(row.recorder,'tools/scoped/record-moving-ui-ordinary.mjs');
    assert.equal(row.file,version+'/moving-ui-ordinary.json');
    const dir=path.join('scratch','tests','oracle',version);
    assert.deepEqual(captureArguments(row,'scratch','unused'),{mkdir:dir,args:[path.join(dir,'moving-ui-ordinary.json')]});
    const bytes=readFileSync(new URL(row.file,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
    const t=JSON.parse(bytes);
    assert.deepEqual(t.baseline,{version,commit});
    assert.deepEqual(t.before.matches,[]);
    assert.deepEqual(t.listed.matches,[JSON.parse(t.requests.create)]);
    assert.deepEqual(t.reopened.matches,[JSON.parse(t.requests.update)]);
    assert.notEqual(t.initialDisk.sha256,t.updatedDisk.sha256);
});
