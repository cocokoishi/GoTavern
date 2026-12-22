// Bind the Linux corpus and the three native representative pairs to one run.
// The two desktop extensions exercise real UI settings. Generation and provider
// traffic are measured separately in the Linux corpus and browser workflows.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readUpstreamPin } from '../../tools/lib/upstream-pin.mjs';
import { loadLock, sha256 } from '../../tests/browser/third-party-extensions.mjs';
import { settingsContract, settingsVerdict } from '../../tests/browser/extension-settings-contract.mjs';

const [directory, tier, ...extra] = process.argv.slice(2);
assert.ok(directory && !extra.length && ['full', 'diagnostic'].includes(tier),
    'usage: desktop-evidence.mjs EXTENSION_ARTIFACT_DIRECTORY full|diagnostic');
const repo = path.resolve(import.meta.dirname, '../..');
const browser = path.join(repo, 'tests/browser');
const pin = readUpstreamPin(repo);
const { lock, sha256: lockSha256 } = loadLock(path.join(browser, 'third-party-extensions.lock.json'));
const configSha256 = sha256(readFileSync(path.join(repo, 'upstream/default/config.yaml')));
const { GITHUB_SHA: headSha, GITHUB_RUN_ID: runId, GITHUB_RUN_ATTEMPT: runAttempt, GITHUB_REPOSITORY: repository } = process.env;
assert.match(repository, /^[^/]+\/[^/]+$/);
assert.match(headSha, /^[a-f0-9]{40}$/);
assert.match(runId, /^[1-9]\d*$/);
assert.match(runAttempt, /^[1-9]\d*$/);
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(), headSha);

const platforms = {
    'windows-amd64': ['win32', 'x64'],
    'macos-amd64': ['darwin', 'x64'],
    'macos-arm64': ['darwin', 'arm64'],
};
const capabilities = ['activation', 'settings', 'disable', 'reenable', 'uninstall', 'activationAfterRestart'];
const selected = lock.selected.slice(0, 2);
const names = selected.map(extension => extension.name);
assert.deepEqual(names, ['rpg-companion-sillytavern', 'SillyTavern-Horae']);
const digest = file => sha256(readFileSync(file));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const summaryPath = path.join(directory, 'evidence/summary.json');
const summary = read(summaryPath);
const generationPath = path.join(directory, 'evidence/generation.json');
const generation = read(generationPath);
assert.deepEqual([generation.headSha, generation.runId, generation.runAttempt, generation.lockDigest],
    [headSha, runId, runAttempt, lockSha256], 'generation provenance');
const expected = lock.selected.flatMap(({ name }) => [[name, 'nonstream'], [name, 'cancel']]);
assert.deepEqual(generation.pairs.map(({ name, mode }) => [name, mode]), expected, 'generation pairs');
for (const { mode, primary } of generation.pairs) {
    assert.equal(primary.method, 'POST');
    assert.equal(primary.path, '/chat/completions');
    assert.match(primary.bodySha256, /^[a-f0-9]{64}$/);
    assert.ok(primary.bodyLength > 0);
    assert.equal(primary.stopAndDisconnect, mode === 'cancel');
}
assert.equal(new Set(generation.refused).size, 10, 'request and Stop controls');
assert.equal(summary.ok, true);
assert.deepEqual([summary.expected, summary.observed, summary.compatible], [20, 20, 20]);
assert.equal(summary.lock.sha256, lockSha256);
assert.equal(summary.stockSillyTavernSha, pin.commit);
assert.deepEqual(summary.shards.map(item => item.index), [1, 2, 3, 4]);
for (const item of summary.shards) {
    assert.deepEqual([item.headSha, item.runId, item.count], [headSha, runId, 4]);
    const shard = read(path.join(directory, 'shard-' + item.index + '.json'));
    checkProvenance(shard.provenance, 'linux', 'x64');
    assert.deepEqual([shard.provenance.shardIndex, shard.provenance.shardCount], [item.index, 4]);
}
for (const [index, extension] of lock.selected.entries()) {
    const row = summary.rows[index];
    assert.deepEqual([row.name, row.commit, row.stock, row.gotavern], [extension.name, extension.commit, 'PASS', 'PASS']);
}

function checkProvenance(record, os, arch) {
    assert.deepEqual([record.repository, record.workflow, record.event],
        [repository, 'Third-party extension compatibility', 'workflow_dispatch'], 'workflow origin');
    assert.deepEqual([record.headSha, record.runId, record.runAttempt], [headSha, runId, runAttempt], 'run identity');
    assert.deepEqual([record.stockSillyTavernSha, record.stockSillyTavernVersion], [pin.commit, pin.version], 'stock identity');
    assert.equal(record.extensionsLockSha256, lockSha256, 'lock digest');
    assert.deepEqual([record.runnerOs, record.runnerArch], [os, arch], 'native platform');
}

function checkShard(platform, shard) {
    checkProvenance(shard.provenance, ...platforms[platform]);
    assert.deepEqual([shard.provenance.shardIndex, shard.provenance.shardCount], [1, 1]);
    assert.deepEqual(shard.provenance.expectedNames, names, 'representative selection');
    assert.deepEqual([shard.expectedCount, shard.observedCount, shard.rows.length], [2, 2, 2], 'pair coverage');
    assert.deepEqual([shard.missing, shard.unexpected, shard.counts], [[], [], { PASS: 2 }]);
    for (const [i, row] of shard.rows.entries()) {
        const extension = selected[i];
        assert.deepEqual([row.name, row.repo, row.commit], [extension.name, extension.repo, extension.commit], 'extension revision');
        assert.equal(row.verdict, 'PASS');
        assert.deepEqual(row.legs, { gotavernBefore: 0, gotavernAfter: 0, pinnedBefore: 0, pinnedAfter: 0 }, 'four executions');
        for (const key of capabilities) assert.equal(row.capabilityVerdicts[key], 'PASS', key + ' capability');
    }
}

function checkLegs(extension, legs) {
    for (const subject of ['gotavern', 'pinned']) {
        for (const phase of ['before', 'after']) {
            const leg = legs[subject + '-' + phase];
            const { provenance } = leg;
            assert.deepEqual([leg.subject, leg.phase, leg.failure], [subject, phase, null], 'leg identity');
            assert.deepEqual([provenance.extension.name, provenance.installedRevision, provenance.extension.commit],
                [extension.name, extension.commit, extension.commit], 'installed extension');
            assert.equal(provenance.extension.lockSha256, lockSha256);
            assert.equal(provenance.configFile.sha256, configSha256);
            assert.ok(Number.isSafeInteger(provenance.serverPid) && provenance.serverPid > 0, 'missing server PID');
            const states = phase === 'before' ? ['activation'] : ['activation-after-restart', 'disabled', 're-enable', 'uninstall', 'uninstalled'];
            assert.deepEqual(Object.keys(leg.externalBlocks).sort(), states.sort(), 'browser contexts');
            for (const label of states) assert.equal(leg.externalBlocks[label].horde, 0, 'unexpected Horde request');
        }
        const before = legs[subject + '-before'], after = legs[subject + '-after'];
        assert.notEqual(before.provenance.serverPid, after.provenance.serverPid, 'restart PID');
        const p = after.phases;
        assert.deepEqual([before.phases.activation.extensionLoaded, p.activationAfterRestart.extensionLoaded,
            p.disabledDrive.extensionLoaded, p.enabledDrive.extensionLoaded, p.uninstalledDrive.extensionLoaded],
            [true, true, false, true, false], 'activation across restart and lifecycle');
        assert.deepEqual([p.uninstall.status, p.uninstalledDirectoryGone], [200, true], 'uninstall on disk');
    }
    const contract = settingsContract(extension);
    assert.ok(contract);
    assert.equal(settingsVerdict(contract,
        legs['pinned-before'].phases.settings, legs['pinned-after'].phases.settingPersisted,
        legs['gotavern-before'].phases.settings, legs['gotavern-after'].phases.settingPersisted), 'PASS', 'persisted setting');
}

const native = {};
const controls = [];
function refuse(label, original, change, verify) {
    const copy = structuredClone(original);
    change(copy);
    assert.throws(() => verify(copy), error => error.code === 'ERR_ASSERTION' && error.message.includes(label), label);
    controls.push(label);
    console.log('Refused altered observation:', label);
}

for (const [platform, [os, arch]] of Object.entries(platforms)) {
    const base = path.join(directory, platform);
    const shardFile = path.join(base, 'shard-1.json');
    const shard = read(shardFile);
    checkShard(platform, shard);
    const pairs = [];
    for (const extension of selected) {
        const folder = path.join(base, 'work', extension.name);
        const labels = ['gotavern-before', 'pinned-before', 'gotavern-after', 'pinned-after'];
        const files = labels.map(label => path.join(folder, label + '.json'));
        const legs = Object.fromEntries(labels.map((label, i) => [label, read(files[i])]));
        checkLegs(extension, legs);
        // Recompute from each raw capture on the aggregation runner. Preserve
        // the stored verdict and compare the result except for its generation time.
        const actual = JSON.parse(execFileSync(process.execPath, [
            path.join(browser, 'compare-extension-lifecycle.mjs'), ...files,
        ], { maxBuffer: 8 * 1024 * 1024 }));
        const comparisonFile = path.join(base, 'comparisons', extension.name + '.json');
        const stored = read(comparisonFile);
        delete stored.generatedAt;
        delete actual.generatedAt;
        assert.deepEqual(actual, stored, 'raw lifecycle comparison');
        assert.equal(actual.verdict, 'PASS');
        for (const key of capabilities) assert.equal(actual.capabilities[key].verdict, 'PASS', key);
        if (platform === 'macos-arm64' && extension === selected[0]) {
            const verify = copy => checkLegs(extension, copy);
            refuse('browser contexts', legs, c => { delete c['pinned-after'].externalBlocks.uninstall; }, verify);
            refuse('unexpected Horde request', legs, c => { c['gotavern-before'].externalBlocks.activation.horde = 1; }, verify);
            refuse('restart PID', legs, c => { c['gotavern-after'].provenance.serverPid = c['gotavern-before'].provenance.serverPid; }, verify);
            refuse('uninstall on disk', legs, c => { c['pinned-after'].phases.uninstalledDirectoryGone = false; }, verify);
            refuse('persisted setting', legs, c => {
                const saved = c['gotavern-after'].phases.settingPersisted;
                saved.disk = !saved.disk;
            }, verify);
            checkLegs(extension, legs);
        }
        pairs.push({
            name: extension.name, commit: extension.commit, setting: settingsContract(extension).field,
            comparisonSha256: digest(comparisonFile),
            legs: Object.fromEntries(labels.map((label, i) => [label, digest(files[i])])),
        });
    }
    if (platform === 'macos-arm64') {
        const verify = copy => checkShard(platform, copy);
        refuse('native platform', shard, c => { c.provenance.runnerArch = 'x64'; }, verify);
        refuse('run identity', shard, c => { c.provenance.runId += '0'; }, verify);
        refuse('stock identity', shard, c => { c.provenance.stockSillyTavernSha = '0'.repeat(40); }, verify);
        refuse('lock digest', shard, c => { c.provenance.extensionsLockSha256 = '0'.repeat(64); }, verify);
        refuse('pair coverage', shard, c => { c.rows.pop(); }, verify);
        refuse('disable capability', shard, c => { c.rows[0].capabilityVerdicts.disable = 'N/A'; }, verify);
        verify(shard);
    }
    native[platform] = { ok: true, os, arch, shardSha256: digest(shardFile), pairs };
    console.log('Verified native extension lifecycles:', platform, pairs.map(pair => pair.name));
}
assert.equal(controls.length, 11);
const evidence = {
    schemaVersion: 1, kind: 'extension-lifecycle-evidence', headSha, pinnedSha: pin.commit,
    runId, runAttempt, tier, ok: true, lockSha256, configSha256,
    generation: {
        sha256: digest(generationPath), measured: generation.pairs.length,
        cancellations: generation.pairs.filter(p => p.primary.stopAndDisconnect).length,
        identicalLists: generation.pairs.filter(p => p.list === 'match').length,
        refused: generation.refused,
    },
    summarySha256: digest(summaryPath), fullCorpus: summary.observed, native, controls,
};
writeFileSync(path.join(directory, 'evidence/release-evidence.json'), JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx' });
