import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {bindDeclaredProbe,requireSelectedBaseline} from '../../tools/oracle/baseline-preflight.mjs';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';

const old={version:'1.19.0',commit:'06bde939fb1e9c4c8d8641d810f0a916b5bce127'};
const active={version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const declaration={script:'probe-access-log-migration.mjs',fixture:'sillytavern-1.19.0-access-log-migration.json',args:[]};
test('only the explicit full active migration is admissible',()=>{
    const row=bindDeclaredProbe(active,declaration);
    assert.deepEqual(row,{...declaration,fixture:'1.19.1/access-log-migration.json',args:['1.19.1']});
    requireSelectedBaseline(active,[row]);
    const [profile] = plan('1.19.1',['access-log-migration']);
    assert.equal(profile.file,row.fixture);
    assert.equal(profile.recorder,'tools/probe-access-log-migration.mjs');
    assert.deepEqual(captureArguments(profile,'empty-capture','unused').args,['empty-capture','1.19.1']);
    for(const altered of [{fixture:'1.19.1/access-log-normal.json'},{args:[]},{args:['1.19.0']},{args:['1.19.1','extra']}])
        assert.throws(()=>requireSelectedBaseline(active,[{...row,...altered}]),/incomplete/);
});
test('the historical capture keeps its bytes and no-argument contract',()=>{
    assert.equal(bindDeclaredProbe(old,declaration),declaration);
    assert.equal(createHash('sha256').update(readFileSync(new URL(declaration.fixture,import.meta.url))).digest('hex'),
        '42ade268dfc01fa41efd7fdc9e446e15d0ee198dd489a310bcb409f2841710a8');
    assert.throws(()=>bindDeclaredProbe(active,{...declaration,args:['1.19.0']}),/unexpected historical/);
    assert.throws(()=>requireSelectedBaseline({...active,commit:old.commit},[declaration]),/no oracle recording family/);
});
