// Dependency setup runs before either subject or any browser is launched.
// Each job fetches only the lock entries it will install in isolation.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensurePinnedExtensionInstalled, installedRevision, userExtensionsDirectory } from './install-pinned-extension.mjs';
import { loadLock, shard } from './third-party-extensions.mjs';

const { lock } = loadLock();
const args = process.argv.slice(2);
let selected;
if (args.length === 1 && args[0] === '--all') {
    selected = lock.selected;
} else if (args.length === 1 && args[0] === '--pair') {
    selected = lock.selected.slice(0, 2);
    assert.equal(selected.length, 2);
} else if (args.length === 3 && args[0] === '--shard') {
    const count = Number(args[2]);
    assert.ok(Number.isSafeInteger(count) && count > 0);
    selected = shard(lock, { index: Number(args[1]), count });
} else {
    throw Error('Select --all, --pair or --shard INDEX COUNT');
}
assert.ok(selected.length && process.env.GITHUB_ENV && process.env.RUNNER_TEMP);
assert.ok(!process.env.GOTAVERN_EXTENSION_SEED_ROOT);
const root = await fs.mkdtemp(path.join(process.env.RUNNER_TEMP, 'locked-extensions-'));
const directory = userExtensionsDirectory(root);
for (const entry of selected) {
    const result = await ensurePinnedExtensionInstalled(root, entry);
    assert.equal(result.extensionDirectory, path.join(directory, entry.name));
    assert.equal(await installedRevision(result.extensionDirectory), entry.commit, entry.name);
    console.log('Prepared', entry.name, entry.commit);
}
assert.doesNotMatch(directory, /[\r\n]/);
await fs.appendFile(process.env.GITHUB_ENV, 'GOTAVERN_EXTENSION_SEED_ROOT=' + directory + '\n', 'utf8');
