import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {bindDeclaredProbe,requireSelectedBaseline} from '../../tools/oracle/baseline-preflight.mjs';
import {plan} from '../../tools/oracle/profile-runner.mjs';

const old={version:'1.19.0',commit:'06bde939fb1e9c4c8d8641d810f0a916b5bce127'};
const active={version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const historical={script:'probe-heartbeat.mjs',fixture:'sillytavern-1.19.0-heartbeat.json',args:[]};
test('active heartbeat selects the actual lifecycle recorder, not the standalone timer block',()=>{
    const row=bindDeclaredProbe(active,historical);
    assert.deepEqual(row,{...historical,fixture:'1.19.1/heartbeat.json',args:['1.19.1']});
    requireSelectedBaseline(active,[row]);
    assert.deepEqual(plan('1.19.1',['heartbeat']), [{
        name:'heartbeat', recorder:'tools/probe-heartbeat.mjs', file:row.fixture, args:row.args,
    }]);
    for(const change of [{fixture:'1.19.1/heartbeat-block.json'},{args:[]},{args:['1.19.0']}])
        assert.throws(()=>requireSelectedBaseline(active,[{...row,...change}]),/incomplete/);
});
test('historical heartbeat and full commit remain independent',()=>{
    assert.equal(bindDeclaredProbe(old,historical),historical);
    assert.equal(createHash('sha256').update(readFileSync(new URL(historical.fixture,import.meta.url))).digest('hex'),
        '6258c6f01c83c5d029acc8981fa680ac79fdf0b64eab72df5f15a71dabe18431');
    assert.throws(()=>requireSelectedBaseline({...active,commit:old.commit},[historical]),/no oracle recording family/);
    assert.throws(()=>bindDeclaredProbe(active,{...historical,fixture:'1.19.1/heartbeat-block.json'}),/unexpected historical declaration/);
});
