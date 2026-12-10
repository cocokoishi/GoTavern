import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { compareFinalReadOnlyTree, settingsDifferences } from '../qualify-node-stock-tree.mjs';
import { walkTreeDetailed } from './lib.mjs';

const donor = {
    amount_gen: 512,
    max_context: 16384,
    power_user: { default_persona: '雪.png', unknown_toggle: true },
    extension_settings: { regex: [{ scriptName: 'Original', disabled: false }] },
    node_origin_legacy_state: { schema: 2, nested: { keep: true } },
};

test('settings survive with their full values, regardless of JSON key order', () => {
    const actual = { ...donor, power_user: { unknown_toggle: true, default_persona: '雪.png' } };
    assert.deepEqual(settingsDifferences(donor, actual), []);
});

for (const key of ['amount_gen', 'max_context']) {
    test(`dropping ${key} from both disk and API does not become a pass`, () => {
        const disk = structuredClone(donor);
        delete disk[key];
        const api = structuredClone(disk);
        assert.deepEqual(api, disk);
        assert.deepEqual(settingsDifferences(donor, api), [key]);
        assert.deepEqual(settingsDifferences(donor, disk), [key]);
    });
}

test('nested values, array contents, and newly introduced keys are compared', () => {
    const actual = structuredClone(donor);
    actual.power_user.default_persona = null;
    actual.extension_settings.regex = [];
    delete actual.node_origin_legacy_state.nested;
    actual.extra = true;
    assert.deepEqual(settingsDifferences(donor, actual), [
        'extension_settings', 'extra', 'node_origin_legacy_state', 'power_user',
    ]);
    assert.deepEqual(settingsDifferences(donor, null), ['<not an object>']);
});

test('final Go read-only boot excludes caches but rejects all changes in the retained tree', async t => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'node-stock-final-regression-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const cache = 'data/_cache/generated.json';
    const account = 'data/_storage/account.json';
    const sibling = 'data/node-origin/chats/Other/untouched.jsonl';
    const settings = 'data/node-origin/settings.json';
    const world = 'data/node-origin/worlds/stats.json';
    await Promise.all([cache, account, sibling, settings, world].map(async file => {
        await mkdir(path.dirname(path.join(root, file)), { recursive: true });
        await writeFile(path.join(root, file), '{"marker":"A"}\n');
    }));
    const { entries } = await walkTreeDetailed(root, { skip: ['data/_cache'] });
    await writeFile(path.join(root, cache), '{"marker":"B"}\n');
    const bootOnly = await compareFinalReadOnlyTree(root, entries);
    assert.deepEqual(bootOnly.excludedSkipped, ['data/_cache']);
    assert.deepEqual(bootOnly.changed, []);
    assert.deepEqual(bootOnly.unexpectedChanged, []);
    await writeFile(path.join(root, sibling), '{"marker":"B"}\n');
    await writeFile(path.join(root, settings), '{"marker":"B"}\n');
    await writeFile(path.join(root, world), '{"marker":"B"}\n');
    await writeFile(path.join(root, account), '{"marker":"B"}\n');
    const corrupted = await compareFinalReadOnlyTree(root, entries);
    assert.deepEqual(corrupted.unexpectedChanged.map(entry => entry.path), [account, sibling, settings, world]);
    assert.deepEqual(corrupted.zeroByte, []);
});
