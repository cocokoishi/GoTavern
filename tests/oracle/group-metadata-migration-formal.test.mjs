import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {bindDeclaredProbe,requireSelectedBaseline} from '../../tools/oracle/baseline-preflight.mjs';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';
const old={version:'1.19.0',commit:'06bde939fb1e9c4c8d8641d810f0a916b5bce127'};
const active={version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const declared={script:'probe-group-metadata-migration.mjs',fixture:'sillytavern-1.19.0-group-metadata-migration.json',args:[]};
test('only the complete group metadata conversion is active, not the group membership profile',()=>{
    const row=bindDeclaredProbe(active,declared);
    assert.deepEqual(row,{...declared,fixture:'1.19.1/group-metadata-migration.json',args:['1.19.1']});
    requireSelectedBaseline(active,[row]);
    const [profile] = plan('1.19.1',['group-metadata-migration']);
    assert.equal(profile.file,row.fixture);
    assert.equal(profile.recorder,'tools/probe-group-metadata-migration.mjs');
    assert.deepEqual(captureArguments(profile,'empty-capture','unused').args,['empty-capture','1.19.1']);
    for(const override of [{fixture:'1.19.1/group-membership.json'},{args:[]},{args:['1.19.0']}])
        assert.throws(()=>requireSelectedBaseline(active,[{...row,...override}]),/incomplete/);
});
test('historical group conversion keeps its bytes, pin and original argument list',()=>{
    assert.equal(bindDeclaredProbe(old,declared),declared);
    assert.equal(createHash('sha256').update(readFileSync(new URL(declared.fixture,import.meta.url))).digest('hex'),
        'e1b77c4ac0ea23f367b63a7bf8b601a8d0bba5a799cc4a655b8e0c6fa0760a11');
    assert.throws(()=>bindDeclaredProbe(active,{...declared,args:['1.19.1']}),/unexpected historical/);
    assert.throws(()=>requireSelectedBaseline({...active,commit:old.commit},[declared]),/no oracle recording family/);
});
