// Verify independent message numbering and timestamp preferences without generation.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function checkMessageDisplay({page, origin, openList, boot, stop, data}) {
    const name = 'Tea Ledger';
    const greeting = 'Un registre.';
    const marker = '春茶 · deuxième ligne';
    const home = path.join(data, 'default-user');
    const chatDir = path.join(home, 'chats', name);
    const toggle = page.locator('#user-settings-button > .drawer-toggle');
    const numbers = page.locator('#mesIDDisplayEnabled');
    const timestamps = page.locator('#messageTimestampsEnabled');
    const rows = page.locator('#chat .mes');
    const texts = rows.locator('.mes_text');
    const phases = [];
    const generationRequests = [];
    page.on('request', request => {
        if (new URL(request.url()).pathname.endsWith('/generate')) generationRequests.push(request.method());
    });

    async function pickCharacter() {
        await openList();
        await page.locator('.character_select').filter({hasText: name}).click();
        await texts.filter({hasText: greeting}).waitFor();
    }
    async function openPreferences() {
        if (!await numbers.isVisible()) await toggle.click();
        await numbers.waitFor();
    }
    async function waitForSettings(showNumbers) {
        for (let retry = 0; retry < 100; retry++) {
            const {power_user: settings} = JSON.parse(await fs.readFile(path.join(home, 'settings.json'), 'utf8'));
            if (settings?.mesIDDisplay_enabled === showNumbers && settings.timestamps_enabled === true) return;
            await delay(100);
        }
        assert.fail('Message display preferences did not reach settings.json');
    }
    async function assertRendered(showNumbers) {
        await texts.filter({hasText: marker}).waitFor();
        assert.deepEqual((await texts.allInnerTexts()).map(text => text.trim()), [greeting, marker]);
        assert.deepEqual(await rows.locator('.mesIDDisplay').allTextContents(), ['#0', '#1']);
        for (const row of await rows.all()) {
            assert.equal(await row.locator('.mesIDDisplay').isVisible(), showNumbers);
            assert.equal(await row.locator('.timestamp').isVisible(), true);
        }
    }
    async function chatDigest() {
        for (let retry = 0; retry < 100; retry++) {
            const files = (await fs.readdir(chatDir).catch(error => {
                if (error.code === 'ENOENT') return [];
                throw error;
            })).filter(filename => filename.endsWith('.jsonl'));
            assert.ok(files.length <= 1, 'Unexpected duplicate chat');
            if (files.length) {
                const bytes = await fs.readFile(path.join(chatDir, files[0]));
                if (bytes.includes(marker)) return createHash('sha256').update(bytes).digest('hex');
            }
            await delay(100);
        }
        assert.fail('The chat was not saved');
    }

    await boot('stock');
    await openList();
    await page.locator('#rm_button_create').click();
    await page.locator('#character_name_pole').fill(name);
    await page.locator('#firstmessage_textarea').fill(greeting);
    const [created] = await Promise.all([
        page.waitForResponse(response => response.url() === origin + '/api/characters/create'),
        page.locator('#create_button_label').click(),
    ]);
    assert.equal(created.status(), 200);
    await pickCharacter();
    const composer = page.locator('#send_textarea');
    await composer.fill('/send ' + marker);
    await composer.press('Enter');
    await assertRendered(false);
    const original = await chatDigest();
    await openPreferences();
    assert.equal(await numbers.isChecked(), false);
    assert.equal(await timestamps.isChecked(), true);
    await numbers.check();
    await assertRendered(true);
    await waitForSettings(true);
    phases.push({backend: 'stock', numbers: true, timestamps: true, chat: original});
    await stop();

    await boot('go');
    await pickCharacter();
    await assertRendered(true);
    await openPreferences();
    assert.equal(await numbers.isChecked(), true);
    assert.equal(await timestamps.isChecked(), true);
    await numbers.uncheck();
    await assertRendered(false);
    await waitForSettings(false);
    assert.equal(await chatDigest(), original);
    phases.push({backend: 'go', numbers: false, timestamps: true, chat: original});
    await stop();

    await boot('stock');
    await pickCharacter();
    await assertRendered(false);
    await openPreferences();
    assert.equal(await numbers.isChecked(), false);
    assert.equal(await timestamps.isChecked(), true);
    assert.equal(await chatDigest(), original);
    assert.deepEqual(generationRequests, []);
    phases.push({backend: 'stock', numbers: false, timestamps: true, chat: original, generations: []});
    await stop();
    return phases;
}
