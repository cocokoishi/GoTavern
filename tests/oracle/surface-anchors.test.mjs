import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as surface from '../../tools/compat-matrix/surface-coverage.mjs';

const history = 'docs/api-inventory.md';
const active = 'docs/upstream-inventories/1.19.1/api-inventory.md';
const config = 'docs/upstream-inventories/1.19.1/config-inventory.md';
const version = 'upstream/SILLYTAVERN_VERSION';
const commit = 'upstream/SILLYTAVERN_COMMIT';
const old = '06bde939fb1e9c4c8d8641d810f0a916b5bce127';
const current = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';

function fixture(t) {
    const dir = mkdtempSync(path.join(tmpdir(), 'surface-anchors-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const file of [history, active, config, version, commit]) {
        mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        copyFileSync(path.join(surface.repoRoot, file), path.join(dir, file));
    }
    return dir;
}

test('surface emit cannot overwrite an earlier report when live classification fails', t => {
    const dir = fixture(t);
    for (const sub of ['docs/generated', 'upstream/public/scripts', 'internal/server']) {
        mkdirSync(path.join(dir, sub), { recursive: true });
    }
    writeFileSync(path.join(dir, 'upstream/public/scripts/unknown.js'), "fetch('/api/surface-new-route');\n");
    const json = path.join(dir, 'docs/generated/surface-coverage.json');
    const md = path.join(dir, 'docs/surface-coverage.md');
    const block = '<!-- BEGIN GENERATED: surface.drift -->prior block<!-- END GENERATED: surface.drift -->\n';
    writeFileSync(json, 'prior report\n');
    writeFileSync(md, block);
    const result = surface.deriveSurfaceCoverage(dir);
    assert.ok(result.problems.some(f => f.includes('/api/surface-new-route')));
    assert.throws(() => surface.writeSurfaceCoverage(dir), /refusing to write/);
    assert.equal(readFileSync(json, 'utf8'), 'prior report\n');
    assert.equal(readFileSync(md, 'utf8'), block);
});

test('active declarations and historical classifications have different anchors', t => {
    const dir = fixture(t);
    const proof = surface.verifySurfaceInventories(dir);
    assert.deepEqual(proof.active, { version: '1.19.1', commit: current });
    assert.deepEqual(proof.classification, { version: '1.19.0', commit: old });
    assert.equal(proof.routes, 342);
    assert.equal(proof.redirects, 50);
    assert.equal(proof.lineChanges, 18);
});

for (const [name, file, rewrite] of [
    ['mixed version', version, () => '1.19.0\n'],
    ['wrong commit', commit, () => old + '\n'],
    ['trailing commit text', commit, text => text.trim() + ' ignored\n'],
    ['mislabeled old declarations', history, text => text.replaceAll(old, current)],
    ['historical status drift', history, text => text.replace('partial:', 'compatible:')],
    ['same anchor but different active source line', active, text => text.replace('server-main.js:214', 'server-main.js:215')],
    ['substituted active route', active, text => text.replace('/api/characters/all', '/api/characters/renamed')],
    ['substituted redirect', active, text => text.replace('/api/serpapi/visit', '/api/serpapi/unrelated')],
    ['mislabeled active configuration', config, text => text.replaceAll(current, old)],
]) test('reject ' + name, t => {
    const dir = fixture(t);
    const dest = path.join(dir, file);
    const before = readFileSync(dest, 'utf8');
    const after = rewrite(before);
    assert.notEqual(after, before, 'mutation must change actual input');
    writeFileSync(dest, after);
    assert.throws(() => surface.verifySurfaceInventories(dir), /pin|commit|inventory|SILLYTAVERN/);
});
