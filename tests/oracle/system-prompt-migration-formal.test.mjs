import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {bindDeclaredProbe,requireSelectedBaseline} from '../../tools/oracle/baseline-preflight.mjs';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';

const old={version:'1.19.0',commit:'06bde939fb1e9c4c8d8641d810f0a916b5bce127'};
const active={version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const original={script:'probe-system-prompt-migration.mjs',fixture:'sillytavern-1.19.0-system-prompt-migration.json',args:[]};
test('select the whole active system prompt migration and reject substituted inputs',()=>{
    const row=bindDeclaredProbe(active,original);
    assert.deepEqual(row,{...original,fixture:'1.19.1/system-prompt-migration.json',args:['1.19.1']});
    requireSelectedBaseline(active,[row]);
    const [profile] = plan('1.19.1',['system-prompt-migration']);
    assert.equal(profile.file,row.fixture);
    assert.equal(profile.recorder,'tools/probe-system-prompt-migration.mjs');
    assert.deepEqual(captureArguments(profile,'empty-capture','unused').args,['empty-capture','1.19.1']);
    for (const changed of [{args:[]},{args:['1.19.0']},{fixture:original.fixture}])
        assert.throws(()=>requireSelectedBaseline(active,[{...row,...changed}]),/incomplete/);
});
test('the historical migration retains its original no-argument contract and bytes',()=>{
    assert.equal(bindDeclaredProbe(old,original),original);
    assert.equal(createHash('sha256').update(readFileSync(new URL(original.fixture,import.meta.url))).digest('hex'),
        '30dbd22afd5b737a0a6ae2a9a2708708bfd042696cf35dd28b5d0a6e0de7832b');
    assert.throws(()=>bindDeclaredProbe(active,{...original,args:['1.19.1']}),/unexpected historical/);
    assert.throws(()=>requireSelectedBaseline({...active,commit:old.commit},[original]),/no oracle recording family/);
});
