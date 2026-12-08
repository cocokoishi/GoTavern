import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configRunForPin } from '../../tools/lib/upstream-pin.mjs';
import { bindDeclaredProbe, readSelectedCapture, requireSelectedBaseline } from '../../tools/oracle/baseline-preflight.mjs';

const a = { version: '1.19.0', commit: '06bde939fb1e9c4c8d8641d810f0a916b5bce127' };
const b = { version: '1.19.1', commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' };
const config = { script: 'probe-config-init.mjs', fixture: 'sillytavern-1.19.0-config-init.json', args: [] };
const session = { script: 'probe-account-session.mjs', fixture: 'sillytavern-1.19.0-account-session.json', args: [] };
const log = { script: 'probe-access-log-migration.mjs', fixture: 'sillytavern-1.19.0-access-log-migration.json', args: [] };

test('a newer sweep cannot overwrite or reuse the old family', () => {
    assert.doesNotThrow(() => requireSelectedBaseline(a, [config, session, log]));
    const prepared = [configRunForPin(config, b), bindDeclaredProbe(b, session)];
    assert.deepEqual(prepared.map(p => p.fixture), ['1.19.1/config-init.json', '1.19.1/account-session.json']);
    assert.doesNotThrow(() => requireSelectedBaseline(b, prepared));
    assert.throws(() => requireSelectedBaseline(b, [...prepared, log]), /probe-access-log-migration.*No historical fixture was rewritten/);
    assert.throws(() => requireSelectedBaseline(b, [session]), /probe-account-session/);
    for (const name of ['account-backup', 'horde']) {
        const probe = bindDeclaredProbe(b, { script: 'probe-' + name + '.mjs', fixture: 'sillytavern-1.19.0-' + name + '.json', args: [] });
        assert.deepEqual([probe.fixture, probe.args], ['1.19.1/' + name + '.json', ['1.19.1']]);
        assert.doesNotThrow(() => requireSelectedBaseline(b, [probe]));
    }
    assert.throws(() => requireSelectedBaseline(a, prepared), /unexpected non-historical output/);
    assert.throws(() => requireSelectedBaseline({ ...b, commit: a.commit }, prepared), /no oracle recording family/);
    assert.throws(() => requireSelectedBaseline(b, []), /selection is empty/);
    assert.throws(() => bindDeclaredProbe(b, { ...session, fixture: 'fake.json' }), /unexpected historical/);
});

test('the active output must be fresh, solitary and tied to the selected pin', t => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'gotavern-selected-test-'));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const expected = '1.19.1/account-session.json';
    const dir = path.join(scratch, 'tests/oracle/1.19.1');
    mkdirSync(dir, { recursive: true });
    assert.throws(() => readSelectedCapture(scratch, expected, b), /did not produce only/);
    const file = path.join(dir, 'account-session.json');
    writeFileSync(file, JSON.stringify({ baseline: a }));
    assert.throws(() => readSelectedCapture(scratch, expected, b), /different upstream baseline/);
    writeFileSync(file, JSON.stringify({ baseline: b }));
    assert.deepEqual(JSON.parse(readSelectedCapture(scratch, expected, b)).baseline, b);
    writeFileSync(path.join(dir, 'extra.json'), '{}');
    assert.throws(() => readSelectedCapture(scratch, expected, b), /did not produce only/);
});
