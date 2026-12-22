import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runProbeBuffered, runProbeInherited } from '../../tools/oracle/execution.mjs';
import { observeLaunches } from '../../tools/oracle/launch-receipt.mjs';

test('count actual server.js launches per invocation, including a boot that rejects its input', async t => {
    const cwd = mkdtempSync(path.join(os.tmpdir(), 'probe receipts # '));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    writeFileSync(path.join(cwd, 'server.js'), 'process.exitCode = Number(process.argv[2])');
    writeFileSync(path.join(cwd, 'other.mjs'), '');
    writeFileSync(path.join(cwd, 'driver.mjs'), `
        import { spawn } from 'node:child_process';
        import { once } from 'node:events';
        import { resolve } from 'node:path';
        import assert from 'node:assert/strict';
        const launch = async (args, expected) => {
            const [code] = await once(spawn(process.execPath, args), 'exit');
            assert.equal(code, expected);
        };
        await launch(['other.mjs', 'server.js'], 0);
        await launch(['-e', 'void 0', 'server.js'], 0);
        if (process.argv[2] === 'two') {
            await launch(['server.js', '0'], 0);
            await launch(['--import', './other.mjs', resolve('server.js'), '1'], 1);
        }
    `);
    for (const run of [runProbeBuffered, runProbeInherited]) {
        for (const mode of ['none', 'two']) {
            const receipt = path.join(cwd, run.name + '-' + mode);
            const { launches } = await observeLaunches(run, { cwd, argv: ['driver.mjs', mode], env: process.env }, receipt);
            assert.equal(launches, mode === 'two' ? 2 : 0);
            t.diagnostic(run.name + ' ' + mode + ' launches=' + launches);
        }
    }
    const target = path.join(cwd, 'bad');
    await assert.rejects(observeLaunches(async () => {}, { argv: [] }, target), /ENOENT/);
    writeFileSync(target, 'rs?');
    await assert.rejects(observeLaunches(async () => {}, { argv: [] }, target), /malformed recorder/);
});
