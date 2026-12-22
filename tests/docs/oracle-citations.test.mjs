import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '../..');
const tool = 'tools/verify-oracle-citations.mjs';
const active = 'tests/oracle/1.19.1/backups-chat-get.json';
const old = 'tests/oracle/sillytavern-1.19.0-backups-chat-get.json';
const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trim();

function copy(t) {
    // Only the Git object database is shared. No staged or working file is edited.
    const dir = mkdtempSync(path.join(tmpdir(), 'oracle links '));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    function write(name, body) {
        const dest = path.join(dir, name);
        mkdirSync(path.dirname(dest), { recursive: true });
        if (body === undefined) copyFileSync(path.join(root, name), dest);
        else writeFileSync(dest, body);
    }
    for (const name of [tool, old, active]) write(name);
    const docs = execFileSync('git', ['ls-tree', '-r', '-z', '--name-only', 'HEAD'], { cwd: root, encoding: 'utf8' });
    for (const name of docs.split('\0')) {
        if (name.endsWith('.md') && (!name.includes('/') || name.startsWith('docs/'))) write(name, '# Scope\n');
    }
    return {
        write,
        run: () => spawnSync(process.execPath, [tool], {
            cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: dir },
        }),
    };
}

test('count a historical link, a short name and a nested active citation exactly once each', t => {
    const sandbox = copy(t);
    sandbox.write('ARCHITECTURE.md', '[old](' + old + ') and ' + path.basename(old) + '\n');
    sandbox.write('docs/beta2/oracle.md', '[current](../../' + active + '#steps)\n' + active + 'l\n');
    const r = sandbox.run();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /resolve: 3 citation/);
});

for (const [label, doc, name, onDisk] of [
    ['missing nested recording', 'docs/compat-matrix.md', 'tests/oracle/1.19.1/missing.json'],
    ['uncommitted lookalike', 'README.md', 'tests/oracle/sillytavern-1.19.0-local-only.json', true],
    ['out-of-tree reference', 'docs/beta2/oracle.md', 'tests/oracle/../../docs/generated/facts.json', true],
    ['short historical name', 'docs/surface-coverage.md', 'sillytavern-1.19.0-missing.json'],
    ['Chinese guide citation', 'README.zh-CN.md', 'tests/oracle/1.19.1/stale.json'],
]) {
    test('refuse ' + label + ' and identify the exact document line', t => {
        const sandbox = copy(t);
        if (onDisk) sandbox.write(name, '{}');
        sandbox.write(doc, '# Examples\n\n' + name + '\n');
        const r = sandbox.run();
        assert.equal(r.status, 1);
        assert.ok(r.stderr.includes(doc + ':3 cites missing fixture '), r.stderr);
        assert.ok(r.stderr.includes(name), r.stderr);
    });
}
