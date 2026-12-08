import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { plan, verifyOutput, verifyOwner } from './profile-runner.mjs';

test('unsupported, empty or partly unknown requests never execute a subset', () => {
    for (const [v, names] of [['0', ['config-init']], ['1.19.0', []], ['1.19.0', ['account-session-ordinary']], ['1.19.1', ['config-init','typo']], ['1.19.1', ['config-init','config-init']]]) assert.throws(() => plan(v, names));
    assert.notEqual(plan('1.19.0',['config-init'])[0].file, plan('1.19.1',['config-init'])[0].file);
});
test('exactly one output, same path and same raw bytes required', t => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'profile-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = path.join(root, 'tests/oracle/1.19.1');
    mkdirSync(dir, { recursive: true });
    const file = '1.19.1/config-init.json', b = Buffer.from('{}\n');
    assert.throws(() => verifyOutput(root, file, b), /missing/);
    writeFileSync(path.join(dir, 'config-init.json'), '{}');
    assert.throws(() => verifyOutput(root, file, b), /drift/);
    writeFileSync(path.join(dir, 'config-init.json'), b);
    assert.match(verifyOutput(root, file, b), /^[a-f0-9]{64}$/);
    writeFileSync(path.join(root, 'tests/oracle/old.json'), b);
    assert.throws(() => verifyOutput(root, file, b), /unexpected/);
});

test('raw HTTP and app-auth use independent observed files for each exact source', () => {
    for (const v of ['1.19.0', '1.19.1']) {
        for (const name of ['version-wire','app-basic-auth']) {
            const [row] = plan(v, [name]);
            assert.deepEqual(row, { name, recorder: 'tools/record-' + name + '.mjs', file: v + '/' + name + '.json', outputFile: true, args: [] });
        }
    }
});

test('same-named observation from other version or external owner never authorizes replay', () => {
    const [row] = plan('1.19.0',['version-wire']);
    const profile = { version: '1.19.0', upstream: '06bde939fb1e9c4c8d8641d810f0a916b5bce127', captures: [{ name: 'version-wire.json', recorder: row.recorder }] };
    const verify = p => verifyOwner({ scopedProfiles: [p] }, '1.19.0', row);
    verify(profile);
    for (const patch of [{version:'1.19.1'}, {upstream:'wrong'}, {captures:[]}, {captures:[{name:'version-wire.json', recorder:null}]}]) {
        assert.throws(() => verify({...profile, ...patch}), /not registered/);
    }
});
