import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { configRunForPin, readUpstreamPin, selectedDefaultConfig } from '../../tools/lib/upstream-pin.mjs';
import { executeProbe } from '../../tools/oracle/execution.mjs';
import { planRepository } from '../../tools/oracle/plan.mjs';
import { buildManifest } from '../../tools/oracle/manifest.mjs';
import { renderPinGo } from '../../tools/generate-upstream-pin-go.mjs';

const pin = { version: '1.19.1', commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' };
const currentRoot = path.resolve(import.meta.dirname, '../..');
const declaration = { script: 'probe-config-init.mjs', fixture: '1.19.1/config-init.json' };
const yaml = 'extensions:\n  enabled: true\n';
const capture = (data = yaml, baseline = pin) =>
    Buffer.from(JSON.stringify({ baseline, scenarios: { fresh: { outputYaml: data } } }));
const outcomes = (fixture, errors = []) => new Map([[declaration.fixture, { fixture, errors }]]);

test('pin reads both canonical files and rejects a malformed version or non-full commit', t => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'gotavern-oracle-pin-test-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const upstream = path.join(root, 'upstream');
    mkdirSync(upstream);
    const version = path.join(upstream, 'SILLYTAVERN_VERSION');
    const commit = path.join(upstream, 'SILLYTAVERN_COMMIT');
    writeFileSync(version, pin.version + '\n');
    writeFileSync(commit, pin.commit);
    assert.deepEqual(readUpstreamPin(root), pin);
    writeFileSync(commit, pin.commit.slice(0, 9));
    assert.throws(() => readUpstreamPin(root), /full lowercase Git commit SHA/);
    writeFileSync(commit, pin.commit);
    writeFileSync(version, '01.19.1\n');
    assert.throws(() => readUpstreamPin(root), /stable major.minor.patch/);
});

test('selected manifest filename owns the YAML, and a skipped probe cannot rewrite it', () => {
    assert.equal(selectedDefaultConfig([], new Map(), pin), undefined);
    const bytes = capture();
    const byFixture = outcomes(bytes);
    byFixture.set('sillytavern-1.19.0-config-init.json', { fixture: capture('old'), errors: [] });
    assert.deepEqual(selectedDefaultConfig([declaration], byFixture, pin), {
        yaml, fixture: declaration.fixture, bytes,
    });
    assert.throws(() => selectedDefaultConfig([declaration], new Map(), pin), /missing selected/);
    assert.throws(() => selectedDefaultConfig([declaration], outcomes(null), pin), /missing selected/);
    assert.throws(() => selectedDefaultConfig([declaration], outcomes(capture('  ')), pin), /missing fresh output YAML/);
    assert.throws(() => selectedDefaultConfig([declaration], outcomes(capture(yaml, { ...pin, version: '1.19.0' })), pin), /wrong upstream baseline/);
});

test('real registry declaration selects one genuine config recording per exact pin; no other recorder is migrated', () => {
    const entries = buildManifest({ repositoryRoot: currentRoot }).entries.filter(entry => entry.script === declaration.script);
    assert.equal(entries.length, 1);
    const [old] = entries;
    const other = { script: 'probe-fresh.mjs', fixture: 'historic.json' };
    assert.equal(configRunForPin(other, pin), other);
    for (const [version, commit, fixture] of [
        ['1.19.0', '06bde939fb1e9c4c8d8641d810f0a916b5bce127', 'sillytavern-1.19.0-config-init.json'],
        [pin.version, pin.commit, declaration.fixture],
    ]) {
        const run = configRunForPin(old, { version, commit });
        assert.equal(run.fixture, fixture);
        assert.deepEqual(run.args, [version]);
        const bytes = readFileSync(path.join(currentRoot, 'tests/oracle', fixture));
        assert.equal(selectedDefaultConfig([run], new Map([[fixture, { fixture: bytes, errors: [] }]]),
            { version, commit }).yaml, JSON.parse(bytes).scenarios.fresh.outputYaml);
    }
    assert.throws(() => configRunForPin(old, { ...pin, commit: '0'.repeat(40) }), /version\/commit pair/);
    assert.throws(() => configRunForPin(old, { ...pin, version: '9.9.9' }), /unknown config-init version/);
    assert.throws(() => configRunForPin({ ...old, fixture: 'other.json' }, pin), /unexpected historical/);
    assert.throws(() => selectedDefaultConfig([old], new Map(), pin), /unexpected selected config-init filename/);
});

test('a failed second execution or divergent capture never admits first-run YAML', async () => {
    const run = async failSecond => {
        let last = 0;
        return executeProbe({
            label: 'config-init',
            scriptPath: 'probe-config-init.mjs',
            root: 'source',
            repositoryRoot: 'output',
            doubleRun: true,
            run: async ({ attempt }) => {
                last = attempt;
                if (failSecond && attempt === 2) throw new Error('second run failed');
            },
            readFixture: () => capture(last === 1 ? yaml : 'extensions: {}\n'),
        });
    };
    const divergent = await run(false);
    assert.ok(divergent.fixture, 'execution still exposes first bytes for diagnosis');
    assert.equal(divergent.errors[0].attempt, 'comparison');
    const failed = await run(true);
    assert.equal(failed.errors[0].attempt, 2);
    for (const result of [divergent, failed]) {
        assert.equal(selectedDefaultConfig([declaration], new Map([[declaration.fixture, result]]), pin), undefined);
    }
});

test('changing the pin helper requests a full sweep, and current config YAML agrees with its genuine capture', () => {
    for (const file of ['tools/lib/upstream-pin.mjs', 'tools/generate-upstream-pin-go.mjs']) {
        const result = planRepository({ repositoryRoot: currentRoot, runType: 'push', changed: [file] });
        assert.equal(result.plan.full, true);
        assert.equal(result.plan.failClosed, false);
    }
    const historical = buildManifest({ repositoryRoot: currentRoot }).entries.find(entry => entry.script === declaration.script);
    const name = configRunForPin(historical, readUpstreamPin(currentRoot)).fixture;
    const fixture = readFileSync(path.join(currentRoot, 'tests/oracle', name));
    const currentPin = readUpstreamPin(currentRoot);
    const selected = selectedDefaultConfig([{ ...declaration, fixture: name }],
        new Map([[name, { fixture, errors: [] }]]), currentPin);
    assert.equal(selected.yaml, readFileSync(path.join(currentRoot, 'upstream/generated/default-config.yaml'), 'utf8'));
});

test('compiled release metadata matches the active captured Node observation', () => {
    const want = renderPinGo(currentRoot);
    assert.equal(readFileSync(path.join(currentRoot, 'upstream', 'pin_generated.go'), 'utf8'), want,
        're-record the active upstream Node baseline, then regenerate with --emit');
});

test('Go version generation refuses a mixed or detached upstream capture', t => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'gotavern-oracle-version-test-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    mkdirSync(path.join(root, 'upstream'));
    mkdirSync(path.join(root, 'tests/oracle'), { recursive: true });
    writeFileSync(path.join(root, 'upstream/SILLYTAVERN_VERSION'), pin.version);
    writeFileSync(path.join(root, 'upstream/SILLYTAVERN_COMMIT'), pin.commit);
    const file = path.join(root, 'tests/oracle', `sillytavern-${pin.version}-fresh-start.json`);
    const baseline = {
        baseline: pin,
        http: { responses: { '/version': {
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: {
                agent: 'SillyTavern:1.19.1:Example#1',
                pkgVersion: pin.version,
                gitRevision: pin.commit.slice(0, 9),
                gitBranch: 'release',
                commitDate: '2026-11-19 23:08:08 +0100',
                isLatest: true,
            },
        } } },
    };
    const write = patch => {
        const capture = structuredClone(baseline);
        patch(capture, capture.http.responses['/version'].body);
        writeFileSync(file, JSON.stringify(capture));
    };
    write(() => {});
    assert.match(renderPinGo(root), /SillyTavernRevision\s*= "82b64a45c"/);
    for (const invalid of [
        capture => { capture.baseline.commit = '0'.repeat(40); },
        (_, body) => { body.gitBranch = 'HEAD'; },
        (_, body) => { body.pkgVersion = '1.19.0'; },
        (_, body) => { body.gitRevision = pin.commit.slice(0, 7); },
        (_, body) => { body.isLatest = 'true'; },
    ]) {
        write(invalid);
        assert.throws(() => renderPinGo(root), /invalid release-branch \/version observation/);
    }
});
