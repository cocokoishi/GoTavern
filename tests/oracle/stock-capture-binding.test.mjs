import { strict as assert } from 'node:assert';
import test from 'node:test';
import { PINNED_COMMIT, PINNED_VERSION, treeDigest, verifyStockTreeCapture } from '../../tools/node-stock-tree/lib.mjs';

function example() {
    const entries = [{ path: 'config.yaml', sha256: 'a'.repeat(64), bytes: 24, mode: 420 }];
    const tree = { bytes: 24, sha256: treeDigest(entries), normalisedSha256: 'b'.repeat(64) };
    const pinned = { commit: PINNED_COMMIT, version: PINNED_VERSION };
    return {
        entries,
        manifest: { pinned: { ...pinned }, tree: { ...tree, files: 1 }, entries: structuredClone(entries) },
        generator: { ok: true, pinned: { ...pinned }, tree: { ...tree, fileCount: 1 } },
    };
}

test('the exact tree is bound to its manifest, successful report and active stock pin', () => {
    const { entries, manifest, generator } = example();
    assert.deepEqual(verifyStockTreeCapture(entries, manifest, generator), {
        sha256: treeDigest(entries), files: 1, bytes: 24, commit: PINNED_COMMIT, version: PINNED_VERSION,
    });
});

for (const [label, change, message] of [
    ['old manifest pin', x => { x.manifest.pinned.version = '0.0.0'; }, 'manifest pin'],
    ['different generator commit', x => { x.generator.pinned.commit = 'c'.repeat(40); }, 'generator pin'],
    ['failed generator report', x => { x.generator.ok = false; }, 'generator did not succeed'],
    ['manifest lists different bytes', x => { x.manifest.entries[0].sha256 = 'd'.repeat(64); }, 'manifest entry digest'],
    ['actual tree bytes differ', x => { x.entries[0].sha256 = 'e'.repeat(64); }, 'file tree digest'],
    ['unrelated report digest', x => { x.generator.tree.sha256 = 'f'.repeat(64); }, 'generator tree digest'],
    ['different normalized identities', x => { x.generator.tree.normalisedSha256 = '9'.repeat(64); }, 'normalized tree digest'],
    ['different record size', x => { x.generator.tree.bytes++; }, 'tree totals'],
]) {
    test(`rejects ${label}`, () => {
        const data = example();
        change(data);
        assert.throws(() => verifyStockTreeCapture(data.entries, data.manifest, data.generator),
            err => err.message.includes(message));
    });
}
