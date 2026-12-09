import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {bindDeclaredProbe,requireSelectedBaseline} from '../../tools/oracle/baseline-preflight.mjs';

const old={version:'1.19.0',commit:'06bde939fb1e9c4c8d8641d810f0a916b5bce127'};
const active={version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const original={script:'probe-settings-save.mjs',fixture:'sillytavern-1.19.0-settings-save.json',args:[]};
const target=bindDeclaredProbe(active,original);
test('the settings writer needs the candidate source as well as its capture destination',()=>{
    assert.equal(target.fixture,'1.19.1/settings-save.json');
    assert.deepEqual(target.args,['1.19.1',fileURLToPath(new URL('../..',import.meta.url))]);
    requireSelectedBaseline(active,[target]);
    for(const args of [[],['1.19.1'],['1.19.1','/wrong-source']])
        assert.throws(()=>requireSelectedBaseline(active,[{...target,args}]),/incomplete/);
});
test('old save fixture, historical argument shape, and active owner stay distinct',()=>{
    assert.equal(bindDeclaredProbe(old,original),original);
    assert.equal(createHash('sha256').update(readFileSync(new URL(original.fixture,import.meta.url))).digest('hex'),
        'a4faafe65771acdc5c3448399cd3c60a225766edb35da08bab88a012662341e2');
    assert.throws(()=>bindDeclaredProbe(active,{...original,fixture:'1.19.1/settings-get.json'}),/unexpected historical/);
    assert.throws(()=>requireSelectedBaseline(active,[original]),/incomplete/);
    assert.throws(()=>requireSelectedBaseline({...active,commit:old.commit},[target]),/no oracle recording family/);
});
