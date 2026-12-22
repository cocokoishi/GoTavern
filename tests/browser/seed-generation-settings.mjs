// The default "koboldhorde" runs getStatusHorde and getHordeModels on startup,
// before the first UI change (1.19.1 public/script.js:7864-66,8000-03).
// In a loopback-only provider test these calls fail and getModels then parses
// an HTTP 500 as JSON (scripts/horde.js:56-61). Start with the chat API a user
// can save (script.js:8078). Keep onboarding, defaults and provider choice.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { repositoryRoot } from './seed-leg-config.mjs';

export async function seedGenerationSettings(root) {
    const source = await fs.readFile(path.join(repositoryRoot, 'upstream/default/content/settings.json'), 'utf8');
    const before = JSON.parse(source);
    assert.equal(before.firstRun, true);
    assert.equal(before.main_api, 'koboldhorde');
    const target = path.join(root, 'default-user');
    await fs.mkdir(target);
    const settings = path.join(target, 'settings.json');
    const updated = source.replace('"main_api": "koboldhorde"', '"main_api": "openai"');
    await fs.writeFile(settings, updated, { flag: 'wx' });
    assert.deepEqual(JSON.parse(await fs.readFile(settings, 'utf8')), { ...before, main_api: 'openai' });
}
