import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { comparisonPin } from '../../tools/browser-evidence/comparison-pin.mjs';

const note = 'authors-note-comparison.json';
// In preset/all the freshly measured Q17 replaces the working-tree file.
// Always exercise the original archived bytes in the archive controls.
const read = file => execFileSync('git', ['show', 'HEAD:tests/browser/' + file], { cwd: import.meta.dirname });
const { version, commit } = JSON.parse(readFileSync(new URL('./1.19.1/version-wire.json', import.meta.url))).baseline;
const label = 'SillyTavern ' + version + ', commit ' + commit;

// These are identity controls, never a replacement for the live Q17 comparison.
test('two unchanged archives remain historical and a stale Q17 never qualifies as fresh', () => {
    for (const file of [note, 'data-domain-comparison.json']) {
        const bytes = read(file);
        const result = comparisonPin(file, bytes);
        assert.equal(result.historical, true);
        assert.deepEqual(result.problems, []);
        assert.ok(comparisonPin(file, Buffer.concat([bytes, Buffer.from('\n')])).problems.includes('historical comparison bytes changed'));
        if (file === note) assert.ok(comparisonPin(file, bytes, bytes).problems.length > 0);
    }
});

test('the live author note requires exact version, full commit and the same bytes as the judge', () => {
    const pack = pinnedBaseline => Buffer.from(JSON.stringify({ pinnedBaseline }));
    const current = pack(label);
    assert.deepEqual(comparisonPin(note, current, current).problems, []);
    for (const bad of [undefined, label.replace(version, '1.19.0'), label.slice(0, -1), label + '0', label + ' ' + commit]) {
        const bytes = pack(bad);
        assert.ok(comparisonPin(note, bytes, bytes).problems.some(p => p.includes('exact active')), String(bad));
    }
    assert.ok(comparisonPin(note, current, Buffer.concat([current, Buffer.from('\n')])).problems.some(p => p.includes('judge output')));
});
