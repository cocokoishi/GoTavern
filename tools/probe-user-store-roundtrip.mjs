#!/usr/bin/env node
// Prove node-persist@4.0.4 can read Go-created users and that Go preserves
// Node-created records without converting their canonical storage format.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, scryptSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';

const PINNED_VERSION = process.argv[4] ?? '1.19.0';
const PINNED_COMMIT = new Map([
    ['1.19.0','06bde939fb1e9c4c8d8641d810f0a916b5bce127'],
    ['1.19.1','82b64a45c34facbc98ff4b9f33c067d3ccab6a17'],
]).get(PINNED_VERSION);
assert.ok(PINNED_COMMIT, 'unsupported stock version');
// @gotavern-oracle: this declaration is read by tools/build-generated-lib.mjs,
// which auto-discovers probes so that adding one needs no edit there.
// @gotavern-oracle: fixture=sillytavern-1.19.0-user-storage-roundtrip.json label="user-store round-trip"
const RECOVERY_PASSWORD = 'pa\u0301ssword';
const CREATE_PASSWORD = 'account-create-roundtrip-password';
const sourceRoot = path.resolve(process.argv[2] ?? '');
const repositoryRoot = path.resolve(process.argv[3] ?? '');
if (!process.argv[2] || !process.argv[3]) {
    console.error('usage: node tools/probe-user-store-roundtrip.mjs <pinned-source-clone> <output-root> [1.19.0|1.19.1 <Go-source-root>] (without explicit profile, output root is the Go source)');
    process.exit(2);
}

const goSource = process.argv[5] ? realpathSync(process.argv[5]) : repositoryRoot;
if (process.argv[4]) {
    assert.ok(process.argv[5], 'explicit version requires Go source separate from output');
    assert.notEqual(realpathSync(repositoryRoot), goSource);
    assert.deepEqual(readdirSync(repositoryRoot), []);
}
const git = (...args) => execFileSync('git', args, {cwd:sourceRoot,encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),PINNED_COMMIT);
assert.equal(git('status','--porcelain','--untracked-files=no','--','src','package.json','package-lock.json'),'');
assert.equal(JSON.parse(readFileSync(path.join(sourceRoot,'package.json'))).version,PINNED_VERSION);
const installed = path.join(sourceRoot,'node_modules','node-persist');
assert.equal(realpathSync(installed),path.join(realpathSync(sourceRoot),'node_modules','node-persist'));
const lock=JSON.parse(readFileSync(path.join(sourceRoot,'package-lock.json')));
assert.equal(lock.packages['node_modules/node-persist'].version,'4.0.4');
assert.equal(JSON.parse(readFileSync(path.join(installed,'package.json'))).version,'4.0.4');
const requireFromPinned = createRequire(path.join(sourceRoot, 'package.json'));
const storage = requireFromPinned('node-persist');
const tempRoot = mkdtempSync(path.join(os.tmpdir(), 'gotavern-user-store-roundtrip-'));

function sha256(text) {
    return createHash('sha256').update(text).digest('hex');
}

function storagePath(dataRoot, key) {
    return path.join(dataRoot, '_storage', sha256(key));
}

async function initStorage(dataRoot) {
    await storage.init({ dir: path.join(dataRoot, '_storage'), ttl: false, expiredInterval: 0, writeQueue: false });
}

function runGoInitializer(dataRoot) {
    const output = execFileSync('go', ['run', './tools/user-store-fixture', dataRoot], {
        cwd: goSource,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(output);
}

function runGoRecoveryUpdater(dataRoot) {
    const output = execFileSync('go', ['run', './tools/user-store-recovery-fixture', dataRoot], {
        cwd: goSource,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(output);
}

function runGoAvatarWriter(dataRoot) {
    const output = execFileSync('go', ['run', './tools/user-store-avatar-fixture', dataRoot], {
        cwd: goSource,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(output);
}

function runGoAccountCreate(dataRoot, installRoot) {
    const output = execFileSync('go', ['run', './tools/account-create-roundtrip', dataRoot, installRoot], {
        cwd: goSource,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(output);
}

async function verifyNodeWrittenRecordSurvivesGo() {
    const dataRoot = path.join(tempRoot, 'node-written');
    const user = {
        handle: 'roundtrip',
        name: 'Node-created account',
        created: 1700000000000,
        password: 'pinned-test-hash',
        admin: false,
        enabled: true,
        salt: 'pinned-test-salt',
        unknownField: { preserve: ['existing', 7, true] },
    };
    const avatar = 'data:image/png;base64,AA==';
    await initStorage(dataRoot);
    await storage.setItem('user:roundtrip', user);
    await storage.setItem('avatar:roundtrip', avatar);
    const userPath = storagePath(dataRoot, 'user:roundtrip');
    const avatarPath = storagePath(dataRoot, 'avatar:roundtrip');
    const userBytes = readFileSync(userPath);
    const avatarBytes = readFileSync(avatarPath);

    const initialized = runGoInitializer(dataRoot);
    assert.deepEqual(initialized.handles, ['roundtrip']);
    assert.equal(readFileSync(userPath).compare(userBytes), 0, 'Go rewrote the Node-created user record');
    assert.equal(readFileSync(avatarPath).compare(avatarBytes), 0, 'Go rewrote the Node-created avatar record');

    await initStorage(dataRoot);
    assert.deepEqual(await storage.getItem('user:roundtrip'), user);
    assert.equal(await storage.getItem('avatar:roundtrip'), avatar);
    assert.equal(await storage.getItem('user:default-user'), undefined);
    return {
        nodeCreatedUserRecordPreserved: true,
        nodeCreatedAvatarRecordPreserved: true,
        goObservedHandles: initialized.handles,
        nodeReadBackUser: user,
        nodeReadBackAvatar: avatar,
        defaultUserAdded: false,
    };
}

async function verifyNodeReadsGoCreatedRecord() {
    const dataRoot = path.join(tempRoot, 'go-created');
    mkdirSync(dataRoot, { recursive: true });
    const initialized = runGoInitializer(dataRoot);
    assert.deepEqual(initialized.handles, ['default-user']);

    await initStorage(dataRoot);
    const user = await storage.getItem('user:default-user');
    assert.deepEqual(Object.keys(user), ['handle', 'name', 'created', 'password', 'admin', 'enabled', 'salt']);
    assert.deepEqual(user, {
        handle: 'default-user',
        name: 'User',
        created: user.created,
        password: '',
        admin: true,
        enabled: true,
        salt: '',
    });
    assert.equal(typeof user.created, 'number');
    assert.ok(user.created > 0);

    const filePath = storagePath(dataRoot, 'user:default-user');
    const record = JSON.parse(readFileSync(filePath, 'utf8'));
    assert.deepEqual(Object.keys(record), ['key', 'value']);
    assert.equal(record.key, 'user:default-user');
    assert.equal(Object.hasOwn(record, 'ttl'), false);
    return {
        goObservedHandles: initialized.handles,
        nodeReadGoCreatedUser: { ...user, created: '<timestamp>' },
        nodePersistKeys: Object.keys(record),
        ttlPresent: Object.hasOwn(record, 'ttl'),
        recordPath: `_storage/${path.basename(filePath)}`,
    };
}

async function verifyGoRecoveryUpdateSurvivesNode() {
    const dataRoot = path.join(tempRoot, 'go-recovery-update');
    const user = {
        handle: 'recovery-roundtrip',
        name: 'Recovery round-trip account',
        created: 1700000000002,
        password: '',
        admin: false,
        enabled: true,
        salt: '',
        unknownField: { preserve: ['node-go-node', 23, true] },
    };
    await initStorage(dataRoot);
    await storage.setItem('user:recovery-roundtrip', user);

    const written = runGoRecoveryUpdater(dataRoot);
    await initStorage(dataRoot);
    const recovered = await storage.getItem('user:recovery-roundtrip');
    const expectedHash = scryptSync(RECOVERY_PASSWORD.normalize(), written.salt, 64).toString('base64');
    assert.equal(recovered.password, written.password);
    assert.equal(recovered.password, expectedHash, 'Go recovery update did not use pinned Unicode-normalized scrypt');
    assert.equal(Buffer.from(recovered.salt, 'base64').byteLength, 16);
    assert.deepEqual({ ...recovered, password: '', salt: '' }, user, 'Node did not preserve the full account after Go recovery update');
    return {
        nodeReadGoRecoveredUser: { ...recovered, created: '<timestamp>', password: '<64-byte-scrypt-base64>', salt: '<16-byte-base64>' },
        nodeReadHashMatchesPinnedScrypt: true,
        unknownFieldsPreserved: true,
    };
}

async function verifyGoAvatarSetSurvivesNode() {
    const dataRoot = path.join(tempRoot, 'go-avatar-set');
    mkdirSync(path.join(dataRoot, '_storage'), { recursive: true });
    const deletedKey = 'user:delete-roundtrip';
    await initStorage(dataRoot);
    await storage.setItem(deletedKey, {
        handle: 'delete-roundtrip', name: 'Node-created account for Go removal', created: 1700000000003,
        password: '', admin: false, enabled: true, salt: '', futureField: { keep: true },
    });
    const written = runGoAvatarWriter(dataRoot);
    await initStorage(dataRoot);
    const avatar = await storage.getItem(written.key);
    const deleted = await storage.getItem(written.deletedKey);
    const filePath = storagePath(dataRoot, written.key);
    const record = JSON.parse(readFileSync(filePath, 'utf8'));
    assert.equal(avatar, written.avatar, 'pinned node-persist could not read the Go-created avatar record');
    assert.equal(deleted, undefined, 'pinned node-persist still reads the Go-removed user record');
    assert.deepEqual(Object.keys(record), ['key', 'value']);
    assert.equal(record.key, written.key);
    assert.equal(record.value, written.avatar);
    assert.equal(Object.hasOwn(record, 'ttl'), false);
    return {
        nodeReadGoCreatedAvatar: avatar,
        nodeObservesGoRemovedUserRecord: deleted === undefined,
        recordKeys: Object.keys(record),
        ttlPresent: Object.hasOwn(record, 'ttl'),
        recordPath: `_storage/${path.basename(filePath)}`,
    };
}

async function verifyGoAccountCreateSurvivesNode() {
    const dataRoot = path.join(tempRoot, 'go-account-create-data');
    const installRoot = path.join(tempRoot, 'go-account-create-install');
    mkdirSync(path.join(dataRoot, '_storage'), { recursive: true });
    mkdirSync(installRoot, { recursive: true });
    await initStorage(dataRoot);
    const nodeAdmin = {
        handle: 'default-user', name: 'Node-seeded admin', created: 1700000000004,
        password: '', admin: true, enabled: true, salt: '', unknownField: { preserve: 'node-go-node' },
    };
    await storage.setItem('user:default-user', nodeAdmin);
    const adminPath = storagePath(dataRoot, 'user:default-user');
    const adminBytes = readFileSync(adminPath);

    const createdByGo = runGoAccountCreate(dataRoot, installRoot);
    assert.deepEqual(createdByGo, { handle: 'go-roundtrip' });
    await initStorage(dataRoot);
    const created = await storage.getItem('user:go-roundtrip');
    const adminAfter = await storage.getItem('user:default-user');
    const recordPath = storagePath(dataRoot, 'user:go-roundtrip');
    const record = JSON.parse(readFileSync(recordPath, 'utf8'));
    const expectedHash = scryptSync(CREATE_PASSWORD.normalize('NFC'), created.salt, 64).toString('base64');
    assert.equal(readFileSync(adminPath).compare(adminBytes), 0, 'Go changed the Node-created administrator record');
    assert.deepEqual(adminAfter, nodeAdmin, 'Node did not read back its untouched administrator record');
    assert.deepEqual(Object.keys(created), ['handle', 'name', 'created', 'password', 'salt', 'admin', 'enabled']);
    assert.equal(created.handle, 'go-roundtrip');
    assert.equal(created.name, 'Go-created account');
    assert.equal(created.admin, false);
    assert.equal(created.enabled, true);
    assert.equal(typeof created.created, 'number');
    assert.equal(created.password, expectedHash, 'Go account-create route did not use pinned Unicode-normalized scrypt');
    assert.equal(Buffer.from(created.salt, 'base64').byteLength, 16);
    assert.deepEqual(Object.keys(record), ['key', 'value']);
    assert.equal(record.key, 'user:go-roundtrip');
    assert.deepEqual(record.value, created);
    assert.equal(Object.hasOwn(record, 'ttl'), false);
    return {
        nodeAdminRecordPreserved: true,
        nodeAdminUnknownFieldReadBack: adminAfter.unknownField,
        nodeReadGoCreatedAccount: { ...created, created: '<timestamp>', password: '<64-byte-scrypt-base64>', salt: '<16-byte-base64>' },
        nodeReadGoCreatedPasswordMatchesPinnedScrypt: true,
        nodePersistKeys: Object.keys(record),
        ttlPresent: Object.hasOwn(record, 'ttl'),
        recordPath: `_storage/${path.basename(recordPath)}`,
    };
}

function safeCleanup() {
    const resolved = path.resolve(tempRoot);
    const parent = path.resolve(os.tmpdir());
    if (path.dirname(resolved).toLowerCase() !== parent.toLowerCase()
        || !path.basename(resolved).startsWith('gotavern-user-store-roundtrip-')) {
        throw new Error(`refusing to remove unexpected round-trip path: ${resolved}`);
    }
    rmSync(resolved, { recursive: true, force: true });
}

try {
    const fixture = {
        schemaVersion: 1,
        baseline: { version: PINNED_VERSION, commit: PINNED_COMMIT },
        probe: 'node-persist account-store Node-to-Go-to-Node round trip',
        implementation: 'pinned node-persist@4.0.4',
        scenarios: {
            nodeWritten: await verifyNodeWrittenRecordSurvivesGo(),
            goRecoveryUpdate: await verifyGoRecoveryUpdateSurvivesNode(),
            goAvatarSet: await verifyGoAvatarSetSurvivesNode(),
            goWritten: await verifyNodeReadsGoCreatedRecord(),
            goAccountCreate: await verifyGoAccountCreateSurvivesNode(),
        },
    };
    const outputDirectory = path.join(repositoryRoot, 'tests', 'oracle');
    mkdirSync(outputDirectory, { recursive: true });
    const outputFile = path.join(outputDirectory, PINNED_VERSION === '1.19.0' ? 'sillytavern-1.19.0-user-storage-roundtrip.json' : '1.19.1/user-storage-roundtrip.json');
    mkdirSync(path.dirname(outputFile), {recursive:true});
    writeFileSync(outputFile, `${JSON.stringify(fixture, null, 2)}\n`);
    console.log(`Wrote ${path.relative(repositoryRoot, outputFile)} after Node→Go→Node account-store checks`);
} finally {
    safeCleanup();
}
