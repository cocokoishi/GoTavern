import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runProbeBuffered, runProbeInherited } from '../../tools/oracle/execution.mjs';

// This exercises the actual Actions launcher, both scheduling paths and a
// grandchild. The unisolated control only reads the interface list. No
// external address is contacted, even if the wrapper regresses.
const inspect = `
    const assert = require('node:assert/strict');
    const os = require('node:os');
    const {execFileSync} = require('node:child_process');
    assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo'], 'expected only loopback');
    assert.notEqual(process.getuid(), 0);
    assert.equal(process.env.ORACLE_SENTINEL_SECRET, undefined);
    assert.equal(process.env.GOTAVERN_RECORDING_VERSION, '1.19.1');
    const ifaces = execFileSync(process.execPath, ['-p', 'Object.keys(require("node:os").networkInterfaces()).join(",")']);
    assert.equal(String(ifaces).trim(), 'lo');
    require('node:fs').writeFileSync(process.argv[1], 'inspected');
`;
const hosted = process.env.GITHUB_ACTIONS === 'true' && process.platform === 'linux';
test('CI recorder children and grandchildren see only loopback', { skip: !hosted }, async t => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'recorder isolation '));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const env = { ...process.env, GOTAVERN_RECORDING_VERSION: '1.19.1', ORACLE_SENTINEL_SECRET: 'must disappear' };
    const control = spawnSync(process.execPath, ['-e', inspect, 'control'], { cwd, env, encoding: 'utf8' });
    assert.equal(control.status, 1);
    assert.match(control.stderr, /expected only loopback/);
    for (const run of [runProbeInherited, runProbeBuffered]) {
        const receipt = path.join(cwd, run.name);
        await run({ argv: ['-e', inspect, receipt], cwd, env });
        assert.equal(readFileSync(receipt, 'utf8'), 'inspected');
        t.diagnostic(run.name + ' inspected both processes');
    }
});
