import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

// This is an offline form workflow; all mutations go through Chromium UI controls.
export async function checkCharacterHandoff({page, origin, openList, boot, stop, data, source}) {
    const {read} = await import(pathToFileURL(path.join(source, 'src/character-card-parser.js')));
    const cards = [
        {name: '冬茶 QA', description: '一盏冬茶 🍵', greeting: '慢慢喝。'},
        {name: '夏茶 QA', description: '冰茶与薄荷 🧊', greeting: '请坐。'},
    ];
    const seedEdit = '秋茶・抹茶 🍂\nDeuxième ligne。';
    const edit = '春茶・Cafe\u0301 🍃\n第二行：おかえり。';
    const phases = [];
    async function writeFromUI(route, action) {
        const waiting = page.waitForResponse(r => r.url() === origin + '/api/characters/' + route && r.request().method() === 'POST');
        const [response] = await Promise.all([waiting, action()]);
        assert.equal(response.status(), 200, route);
        assert.equal(await response.finished(), null);
    }
    async function add(card) {
        await openList();
        await page.locator('#rm_button_create').click();
        await page.locator('#character_name_pole').fill(card.name);
        await page.locator('#description_textarea').fill(card.description);
        await page.locator('#firstmessage_textarea').fill(card.greeting);
        await writeFromUI('create', () => page.locator('#create_button_label').click());
    }
    async function select(card) {
        await openList();
        const item = page.locator('.character_select').filter({hasText:card.name});
        await item.waitFor({state:'visible'});
        await item.click();
        await page.locator('#rm_button_selected_ch').filter({hasText:card.name}).click();
        await page.waitForFunction(({description, greeting}) =>
            document.querySelector('#description_textarea')?.value === description &&
            document.querySelector('#firstmessage_textarea')?.value === greeting, card);
    }
    async function snapshot(label, expected, multilineStyle) {
        const evidence = [];
        for (const card of expected) {
            const png = await fs.readFile(path.join(data, 'default-user', 'characters', card.name + '.png'));
            const metadata = JSON.parse(read(png));
            const stored = {...card, description:card.description.replaceAll('\n', multilineStyle)};
            assert.deepEqual({name:metadata.data.name, description:metadata.data.description, greeting:metadata.data.first_mes}, stored);
            evidence.push({...stored, pngSha256:createHash('sha256').update(png).digest('hex')});
        }
        phases.push({label, cards:evidence});
    }
    await boot('stock');
    for (const card of cards) await add(card);
    for (const card of cards) await select(card);
    await select(cards[0]);
    await writeFromUI('edit', () => page.locator('#description_textarea').fill(seedEdit));
    const seeded = [{...cards[0], description:seedEdit}, cards[1]];
    await select(seeded[1]); await select(seeded[0]);
    // Observe actual Chromium multipart serialization on the pinned Node server,
    // and require the same on Go. The DOM textarea always exposes LF.
    const stockPNG = await fs.readFile(path.join(data,'default-user','characters',cards[0].name + '.png'));
    const stockDescription = JSON.parse(read(stockPNG)).data.description;
    const multilineStyle = stockDescription.includes('\r\n') ? '\r\n' : '\n';
    await snapshot('stock-created-and-edited', seeded, multilineStyle);
    await stop();
    await boot('go');
    await select(seeded[0]);
    await writeFromUI('edit', () => page.locator('#description_textarea').fill(edit));
    const after = [{...cards[0], description:edit}, cards[1]];
    await select(after[1]); await select(after[0]);
    await snapshot('go-edited-and-switched', after, multilineStyle);
    await stop();
    await boot('stock');
    await select(after[1]); await select(after[0]);
    await snapshot('stock-reopened', after, multilineStyle);
    await stop();
    assert.deepEqual(phases[1].cards, phases[2].cards, 'stock reopening modified a card');
    assert.equal(phases[0].cards[1].pngSha256, phases[2].cards[1].pngSha256, 'editing a different card modified the untouched card');
    return phases;
}
