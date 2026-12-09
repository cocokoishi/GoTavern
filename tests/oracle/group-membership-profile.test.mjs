import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {plan,verifyOwner} from '../../tools/oracle/profile-runner.mjs';

test('active group membership replay selects the recorded callbacks and exact stock tape', () => {
    const [row] = plan('1.19.1',['group-membership']);
    assert.deepEqual(row,{name:'group-membership',recorder:'tools/scoped/record-group-membership.mjs',file:'1.19.1/group-membership.json',outputFile:true,args:[]});
    const bytes = readFileSync(new URL(row.file, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),'2dd4b92b85f304aa710dc10e04f2f5320e327ff0586c4b395a1708cb9a01d25d');
    const {version,commit} = JSON.parse(bytes).baseline;
    assert.deepEqual({version,commit},{version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'});
    const owner = upstream => ({scopedProfiles:[{version,upstream,captures:[{name:'group-membership.json',recorder:row.recorder}]}]});
    verifyOwner(owner(commit),version,row);
    assert.throws(()=>verifyOwner(owner('06bde939fb1e9c4c8d8641d810f0a916b5bce127'),version,row),/not registered/);

});

test('historical group membership replays its own unchanged result, never the active tape', () => {
    const version = '1.19.0';
    const commit = '06bde939fb1e9c4c8d8641d810f0a916b5bce127';
    const [row] = plan(version, ['group-membership']);
    assert.equal(row.file, '1.19.0/group-membership.json');
    assert.equal(row.recorder, 'tools/scoped/record-group-membership.mjs');
    assert.deepEqual(row.args, []);
    const bytes = readFileSync(new URL(row.file, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), '8c8ed6e6668c8d8a050539937d0da479d4efcfbbbf529c77fcf383d4aff78085');
    assert.deepEqual(JSON.parse(bytes).baseline, {version, commit});
    const authority = {scopedProfiles:[{version:'1.19.1',upstream:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17',captures:[{name:'group-membership.json',recorder:row.recorder}]}]};
    assert.throws(() => verifyOwner(authority, version, row), /not registered/);
});
