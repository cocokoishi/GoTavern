import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { captureArguments, plan, verifyOutput, verifyOwner } from './profile-runner.mjs';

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

test('fresh startup is a separate verified scope, not the custom-404 declaration', () => {
    const [row] = plan('1.19.1', ['fresh-start']);
    assert.equal(row.file, '1.19.1/fresh-start.json');
    assert.deepEqual(row.args, ['fresh-start-1.19.1']);
    assert.equal(row.seedLibrary, true);
    const [custom] = plan('1.19.1', ['custom-404']);
    assert.equal(custom.file, '1.19.1/custom-404.json');
    assert.deepEqual(custom.args, ['custom-404-1.19.1']);
    assert.notEqual(custom.seedLibrary, true);
    assert.throws(() => plan('1.19.0', ['custom-404']), /no verified scoped recorder/);
});

test('only the unchanged stock bundle can accompany fresh-start output', t => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'profile-seed-test-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const seed = 'upstream/generated/lib.js';
    const file = '1.19.1/fresh-start.json';
    const body = Buffer.from('{}\n');
    const bytes = Buffer.from('stock library');
    const inputs = new Map([[seed, bytes]]);
    mkdirSync(path.join(root, 'upstream/generated'), { recursive: true });
    mkdirSync(path.join(root, 'tests/oracle/1.19.1'), { recursive: true });
    writeFileSync(path.join(root, seed), bytes);
    writeFileSync(path.join(root, 'tests/oracle', file), body);
    assert.match(verifyOutput(root, file, body, inputs), /^[a-f0-9]{64}$/);
    writeFileSync(path.join(root, seed), 'replacement');
    assert.throws(() => verifyOutput(root, file, body, inputs), /modified a seeded oracle input/);
});

test('image folder replays separate scratch output from executable Go source on both pins', () => {
    for (const v of ['1.19.0', '1.19.1']) {
        for (const name of ['image-metadata-folder-update', 'image-metadata-folder-delete', 'image-metadata-folder-create', 'image-metadata-set-thumbnails']) {
            const [row] = plan(v, [name]);
            const file = v === '1.19.0' ? 'sillytavern-1.19.0-' + name + '.json' : '1.19.1/' + name + '.json';
            assert.equal(row.file, file);
            assert.equal(row.recorder, 'tools/probe-' + name + '.mjs');
            assert.deepEqual(captureArguments(row, 'scratch output', 'production source'), {
                mkdir: null, args: ['scratch output', v, 'production source'],
            });
        }
    }
});

test('catalog and cache recorders agree on pin families without sharing a Go source argument', () => {
    for (const version of ['1.19.0', '1.19.1']) {
        for (const name of ['backgrounds-all', 'backgrounds-upload', 'character-disk-cache', 'settings-get', 'settings-save']) {
            const [row] = plan(version, [name]);
            const file = version === '1.19.1' ? '1.19.1/' + name + '.json' : 'sillytavern-1.19.0-' + name + '.json';
            assert.equal(row.file, file);
            assert.equal(row.recorder, 'tools/probe-' + name + '.mjs');
            const args = ['scratch output', version, ...((name.startsWith('backgrounds-') || name === 'settings-save') ? ['production source'] : [])];
            assert.deepEqual(captureArguments(row, 'scratch output', 'production source'), { mkdir: null, args });
        }
    }
});

test('ordinary storage and settings recorders use only scoped evidence on both pins', () => {
    for (const version of ['1.19.0', '1.19.1']) {
        for (const [name, recorder] of [
            ['sprites-delete-ordinary', 'tools/record-sprites-delete-ordinary.mjs'],
            ['character-duplicate-ordinary', 'tools/record-character-duplicate-ordinary.mjs'],
            ['reasoning-recreate', 'tools/scoped/record-reasoning-recreate.mjs'],
            ['background-rename-conflict', 'tools/scoped/record-background-rename-conflict.mjs'],
            ['theme-selection', 'tools/record-theme-selection.mjs'],
            ['lib-method-validators', 'tools/record-lib-method-validators.mjs'],
            ['css-edit-validators', 'tools/record-css-edit-validators.mjs'],
            ['chat-backup-retention', 'tools/scoped/record-chat-backup-retention.mjs'],
            ['background-folder-membership', 'tools/scoped/record-background-folder-membership.mjs'],
            ['gallery-import-order', 'tools/record-gallery-import-order.mjs'],
            ['avatar-image-reopen', 'tools/scoped/record-avatar-image-reopen.mjs'],
            ['gallery-gif-reopen', 'tools/scoped/record-gallery-gif-reopen.mjs'],
            ['chat-transcript-export', 'tools/scoped/record-chat-transcript-export.mjs'],
            ['quick-reply-context-link', 'tools/record-quick-reply-context-link.mjs'],
            ['admin-delete-lifecycle', 'tools/scoped/record-admin-delete-lifecycle.mjs'],
        ]) {
            const [row] = plan(version, [name]);
            assert.equal(row.recorder, recorder);
            const file = version + '/' + name + '.json';
            assert.equal(row.file, file);
            assert.deepEqual(captureArguments(row, 'scratch output', 'production source'), {
                mkdir: path.join('scratch output', 'tests/oracle', version),
                args: [path.join('scratch output', 'tests/oracle', file), version],
            });
        }
    }
});


test('localized catalogs are scoped to the observed stock release and locale', () => {
    for (const locale of ['en_US', 'sv_SE', 'zh_CN', 'zh_CN-mixed']) {
        const name = 'localized-settings-' + locale;
        const [row] = plan('1.19.1', [name]);
        assert.equal(row.recorder, 'tools/record-localized-settings-catalog.mjs');
        assert.equal(row.file, '1.19.1/' + name + '.json');
        assert.deepEqual(row.args, ['1.19.1', locale]);
        assert.throws(() => plan('1.19.0', [name]), /no verified scoped recorder/);
    }
});

test('startup config cases use only their observed stock initialization recorders', () => {
    for (const name of ['fresh-config-notice', 'path-flag-aliases']) {
        const [row] = plan('1.19.1', [name]);
        assert.equal(row.recorder, 'tools/record-' + name + '.mjs');
        assert.equal(row.file, '1.19.1/' + name + '.json');
        assert.deepEqual(row.args, ['1.19.1']);
        assert.throws(() => plan('1.19.0', [name]), /no verified scoped recorder/);
    }
});

test('active sweep aliases select the exact script, file and mode without changing input roots', () => {
    const version = '1.19.1';
    for (const [name, script, mode] of [
        ['provider-wire', 'provider-wire', []],
        ['assets', 'assets', []], ['backups', 'assets', ['backups']],
        ['backends-deferred', 'backends', ['deferred']],
        ['csrf-disabled', 'csrf-session', ['disabled']],
        ['sd-workflows', 'sd-routes', ['workflows']],
        ['worldinfo-routes', 'worldinfo-routes', []],
    ]) {
        const [row] = plan(version, [name]);
        assert.equal(row.file, version + '/' + name + '.json');
        assert.equal(row.recorder, 'tools/probe-' + script + '.mjs');
        assert.equal(row.environment, true);
        assert.deepEqual(captureArguments(row, 'scratch', 'source').args, ['scratch', ...mode]);
        assert.throws(() => verifyOwner({ scopedProfiles: [] }, version, row), /not registered/);
        assert.throws(() => plan('1.19.0', [name]), /no verified scoped recorder/);
    }
    assert.deepEqual(plan(version, ['worldinfo-ordinary'])[0].args, ['--ordinary', version]);
    assert.throws(() => plan(version, ['sd-workflow']), /no verified scoped recorder/);
});

test('scope, full server, character import and legacy directory contracts remain distinct', () => {
    const v = '1.19.1';
    const [scope, app, repeat, store, auth] = plan(v, ['basic-auth-scope','app-basic-auth','charx-repeat','user-storage-roundtrip','account-session']);
    assert.equal(scope.recorder, app.recorder);
    assert.deepEqual(scope.args, ['--scope']);
    assert.deepEqual(app.args, []);
    assert.deepEqual(repeat.args, ['--charx-repeat-1.19.1']);
    assert.deepEqual(captureArguments(store, 'scratch', 'repo').args, ['scratch', v, 'repo']);
    assert.deepEqual(captureArguments(auth, 'scratch', 'repo').args, ['scratch']);
    for (const version of ['1.19.0', v]) {
        const [picker, ordinary, reopen] = plan(version, ['background-folder-picker','backgrounds-ordinary','character-cache-reopen']);
        const dir = path.join('scratch','tests','oracle',version);
        assert.deepEqual(captureArguments(picker, 'scratch', 'repo'), {mkdir:dir,args:[version,dir]});
        assert.deepEqual(captureArguments(ordinary, 'scratch', 'repo').args, ['scratch',version]);
        assert.deepEqual(captureArguments(reopen, 'scratch', 'repo').args, [path.join(dir,'character-cache-reopen.json')]);
    }
    assert.throws(() => plan('1.19.0', ['basic-auth-scope']), /no verified scoped recorder/);
});
