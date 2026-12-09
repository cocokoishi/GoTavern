import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {plan} from '../../tools/oracle/profile-runner.mjs';

test('staged world import/edit/read-back replays only its dedicated active callback tape', () => {
    const [row] = plan('1.19.1',['world-import-edit']);
    assert.deepEqual(row,{name:'world-import-edit',recorder:'tools/scoped/record-world-import-edit.mjs',file:'1.19.1/world-import-edit.json',outputFile:true,args:[]});
    assert.notEqual(row.recorder,plan('1.19.1',['worldinfo-ordinary'])[0].recorder);
    const bytes = readFileSync(new URL(row.file,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),'3555882b488ab957bdb404ff772f0ee7ffdd420b02d29ed76535d51c7d296f25');
    const tape=JSON.parse(bytes);
    assert.deepEqual(tape.baseline,{version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'});
    assert.equal(tape.consumed,true);
    assert.equal(tape.exactImport,tape.original);
    assert.deepEqual(tape.reopened,tape.updated);
});

test('the original 1.19.0 import replay uses its separately checked-in fixture', () => {
    const [old] = plan('1.19.0', ['world-import-edit']);
    assert.equal(old.file, '1.19.0/world-import-edit.json');
    assert.deepEqual(old.args, []);
    assert.notEqual(old.file, plan('1.19.1', ['world-import-edit'])[0].file);
    const bytes = readFileSync(new URL(old.file, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), '162df1c3e1aa676da612c9e4f126018919fe706c67cc1171d01b9ae3532f412b');
    assert.deepEqual(JSON.parse(bytes).baseline, {version:'1.19.0',commit:'06bde939fb1e9c4c8d8641d810f0a916b5bce127'});
});
