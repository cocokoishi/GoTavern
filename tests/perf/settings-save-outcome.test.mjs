import assert from 'node:assert/strict';
import test from 'node:test';
import { settingsSaveProblem } from './settings-save-outcome.mjs';

test('the exact ordinary success is the only green settings save', () => {
    assert.equal(settingsSaveProblem({ status: 200, body: { result: 'ok' } }), '');
    assert.equal(settingsSaveProblem({ status: 500, body: { result: 'ok' } }), 'HTTP 500');
    for (const body of [undefined, null, 'ok', [{ result: 'ok' }], { result: true }, { result: 'ok', warning: true }]) {
        assert.equal(settingsSaveProblem({ status: 200, body }), 'HTTP 200 without result: ok');
    }
});

test('a persisted write with a backup error remains red and does not dump local paths', () => {
    assert.equal(settingsSaveProblem({
        status: 200, body: { code: 'ENOTDIR', syscall: 'scandir', path: '/synthetic/private/backup' },
    }), 'HTTP 200 without result: ok (ENOTDIR)');
    assert.equal(settingsSaveProblem({ status: 200, body: { code: '/private/path' } }), 'HTTP 200 without result: ok');
});
