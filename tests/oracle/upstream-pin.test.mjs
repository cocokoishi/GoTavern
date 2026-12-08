import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { readUpstreamPin, selectedDefaultConfig } from '../../tools/lib/upstream-pin.mjs';
import { executeProbe } from '../../tools/oracle/execution.mjs';
import { planRepository } from '../../tools/oracle/plan.mjs';
import { buildManifest } from '../../tools/oracle/manifest.mjs';

const pin = { version: '1.19.1', commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' };
const currentRoot = path.resolve(import.meta.dirname, '../..');
const declaration = { script: 'probe-config-init.mjs', fixture: 'new-config.json' };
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
    const result = planRepository({ repositoryRoot: currentRoot, runType: 'push', changed: ['tools/lib/upstream-pin.mjs'] });
    assert.equal(result.plan.full, true);
    const name = buildManifest({ repositoryRoot: currentRoot }).entries.find(entry => entry.script === declaration.script).fixture;
    const fixture = readFileSync(path.join(currentRoot, 'tests/oracle', name));
    const currentPin = readUpstreamPin(currentRoot);
    const selected = selectedDefaultConfig([{ ...declaration, fixture: name }],
        new Map([[name, { fixture, errors: [] }]]), currentPin);
    assert.equal(selected.yaml, readFileSync(path.join(currentRoot, 'upstream/generated/default-config.yaml'), 'utf8'));
});
