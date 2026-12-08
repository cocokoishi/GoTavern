// Verify that a *packaged* GoTavern process sees the real Node-generated tree.
// No writes, no browser, and no assumed fixture filenames: the recording supplies
// the account/card/chat, and the copied tree supplies the exact expected content.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { PINNED_COMMIT, PinnedSession, TREE_USER } from './lib.mjs';

const [origin, tree, reportPath] = process.argv.slice(2);
assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d{1,5}$/, 'expected the local qualification server');
assert.ok(tree && reportPath, 'usage: check-dropin.mjs <origin> <tree> <node-stock-report>');
const report = JSON.parse(await fs.readFile(reportPath, 'utf8'));
assert.equal(report.ok, true, 'the Node tree recording did not succeed');
assert.equal(report.pinned?.commit, PINNED_COMMIT, 'the Node tree recording has a different reference commit');
assert.deepEqual(report.user, TREE_USER, 'not the generated stock-tree user');
const characters = report.surfaces?.find(surface => surface.id === 'characters')?.expected;
assert.ok(characters?.length >= 2, 'the recording must include multiple user characters');
const primary = characters[0];
for (const name of [primary.avatar, primary.chat]) {
    assert.ok(name && name !== '.' && name !== '..' && !/[/\\]/.test(name), 'expected a simple fixture filename');
}
assert.ok(primary.avatar.endsWith('.png'));
const userRoot = path.join(tree, 'data', TREE_USER.handle);
const fixtureSettings = JSON.parse(await fs.readFile(path.join(userRoot, 'settings.json'), 'utf8'));
const fixtureChat = (await fs.readFile(path.join(userRoot, 'chats', primary.avatar.slice(0, -4), primary.chat + '.jsonl'), 'utf8'))
    .trimEnd().split('\n').map(line => JSON.parse(line));
assert.ok(fixtureChat.length >= 3 && fixtureChat.some(row => row.swipes?.length > 1), 'the recorded chat lacks meaningful history or swipes');

const session = new PinnedSession(origin, 'packaged Node stock tree');
await session.login(TREE_USER.handle);
assert.equal((await session.getJSON('/api/users/me')).handle, TREE_USER.handle);
const settings = JSON.parse((await session.postJSON('/api/settings/get', {})).settings);
assert.ok(typeof fixtureSettings.username === 'string' && fixtureSettings.username.length > 0, 'empty fixture username');
assert.deepEqual(settings.username, fixtureSettings.username, 'existing settings username');
assert.deepEqual(settings.extension_settings, fixtureSettings.extension_settings, 'existing extension settings');
const roster = await session.postJSON('/api/characters/all', {});
for (const { avatar } of characters) assert.ok(roster.some(card => card.avatar === avatar), `existing card missing: ${avatar}`);
const chat = await session.postJSON('/api/chats/get', { avatar_url: primary.avatar, file_name: primary.chat });
assert.deepEqual(chat, fixtureChat, 'existing chat differs from the stock tree JSONL');
console.log(`existing account, settings, ${characters.length} cards, and all ${chat.length} chat rows match`);
