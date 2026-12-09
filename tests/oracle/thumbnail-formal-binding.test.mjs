import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { bindDeclaredProbe, requireSelectedBaseline } from '../../tools/oracle/baseline-preflight.mjs';

const old = {version:'1.19.0', commit:'06bde939fb1e9c4c8d8641d810f0a916b5bce127'};
const active = {version:'1.19.1', commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const name = 'image-metadata-set-thumbnails';
const historical = {script:'probe-' + name + '.mjs', fixture:'sillytavern-1.19.0-' + name + '.json', args:[]};
const current = '1.19.1/' + name + '.json';
test('bind the full canonical thumbnail scenario and provide its real Go source directory', () => {
    const bound = bindDeclaredProbe(active,historical);
    assert.equal(bound.fixture,current);
    assert.deepEqual(bound.args,['1.19.1',fileURLToPath(new URL('../..',import.meta.url))]);
    requireSelectedBaseline(active,[bound]);
});
test('preserve the old contract and immutable archive', () => {
    assert.equal(bindDeclaredProbe(old,historical),historical);
    requireSelectedBaseline(old,[historical]);
    assert.equal(createHash('sha256').update(readFileSync(new URL(historical.fixture,import.meta.url))).digest('hex'),
        'd1517cebe2393919883904e877cfd72396935603b7ebcf23301ea7ac22c80507');
});
test('reject mixed or substituted thumbnail declarations', () => {
    for(const overrides of [{fixture:current},{args:['1.19.0']}])
        assert.throws(()=>bindDeclaredProbe(active,{...historical,...overrides}),/unexpected historical declaration/);
    assert.throws(()=>requireSelectedBaseline(active,[historical]),/incomplete/);
    assert.throws(()=>requireSelectedBaseline({...active,commit:old.commit},[historical]),/no oracle recording family/);
});
