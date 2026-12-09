// Native "Show more messages" on a 12-turn stock-created chat; no generation.
// Pagination is a display window, not a saved scroll offset or a chat edit.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function checkChatPagination({page, origin, openList, boot, stop, data}) {
    const name = 'Tea Archive';
    const turns = Array.from({length: 12}, (_, i) => '茶档 · turn ' + String(i).padStart(2, '0'));
    const rows = page.locator('#chat > .mes');
    const more = page.locator('#chat > #show_more_messages');
    const user = path.join(data, 'default-user'), dir = path.join(user, 'chats', name);
    const requests = [], phases = [];
    page.on('request', r => { if (new URL(r.url()).pathname.endsWith('/generate')) requests.push(r.method()); });

    async function open() {
        await openList();
        await page.locator('.character_select').filter({hasText:name}).click();
    }
    async function windowFrom(first) {
        await rows.locator('.mes_text').filter({hasText:turns[first]}).waitFor();
        const actual = await rows.evaluateAll(elements => elements.map(el => [
            el.getAttribute('mesid'), el.querySelector('.mes_text').innerText.trim(),
        ]));
        assert.deepEqual(actual, turns.slice(first).map((s, i) => [String(i + first), s]));
        assert.equal(await more.count(), first === 0 ? 0 : 1);
    }
    async function persisted(check) {
        for (let i = 0; i < 100; i++) { if (await check()) return; await delay(100); }
        assert.fail('Timed out waiting for stock to save the synthetic chat or setting');
    }
    await boot('stock'); await openList();
    await page.locator('#rm_button_create').click();
    await page.locator('#character_name_pole').fill(name);
    await page.locator('#firstmessage_textarea').fill(turns[0]);
    const [created] = await Promise.all([
        page.waitForResponse(r => r.url() === origin + '/api/characters/create'),
        page.locator('#create_button_label').click(),
    ]);
    assert.equal(created.status(), 200);
    await open();
    await rows.locator('.mes_text').filter({hasText:turns[0]}).waitFor();
    const composer = page.locator('#send_textarea');
    for (const turn of turns.slice(1)) {
        await composer.fill('/send ' + turn); await composer.press('Enter');
        await rows.locator('.mes_text').filter({hasText:turn}).waitFor();
    }

    let file, original;
    await persisted(async () => {
        const names = (await fs.readdir(dir)).filter(f => f.endsWith('.jsonl'));
        if (!names.length) return false;
        assert.equal(names.length, 1);
        file = path.join(dir, names[0]);
        original = await fs.readFile(file);
        const saved = original.toString().trimEnd().split('\n').map(JSON.parse)
            .filter(r => typeof r.mes === 'string').map(r => r.mes);
        if (saved.length < turns.length) return false;
        assert.deepEqual(saved, turns); return true;
    });
    const slider = page.locator('#chat_truncation');
    if (!await slider.isVisible()) await page.locator('#user-settings-button > .drawer-toggle').click();
    const counter = page.locator('#chat_truncation_counter');
    await counter.fill('5');
    await counter.press('Tab');
    assert.equal(await slider.inputValue(), '5');
    await persisted(async () => JSON.parse(await fs.readFile(path.join(user, 'settings.json'), 'utf8')).power_user.chat_truncation === 5);
    await stop();
    const chatSHA256 = createHash('sha256').update(original).digest('hex');
    for (const [index, backend] of ['stock', 'go', 'stock'].entries()) {
        await boot(backend); await open(); await windowFrom(7);
        const starts = [7];
        if (index !== 0) {
            for (const first of [2, 0]) {
                await more.click(); await windowFrom(first); starts.push(first);
            }
        }
        await stop();
        assert.deepEqual(await fs.readFile(file), original, 'opening or expanding history changed its JSONL');
        phases.push({backend, firstMessageIds:starts, chatSHA256});
    }
    assert.deepEqual(requests, []);
    return phases;
}
