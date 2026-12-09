// Observe the actual preset catalog and visible controls with the same synthetic
// data directory across stock, Go, and stock. Never connect to a provider.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkPresetReindex({page, boot, stop, data, origin}) {
    const name = 'M Tea parity probe', inserted = 'A Tea parity probe';
    const user = path.join(data, 'default-user');
    const shelf = path.join(user, 'OpenAI Settings');
    const targetFile = path.join(shelf, name + '.json');
    const counter = page.locator('#temp_counter_openai'), slider = page.locator('#temp_openai');
    const dropdown = page.locator('#settings_preset_openai');
    const sha = b => createHash('sha256').update(b).digest('hex');
    const writes = [], phases = [];
    page.on('request', r => {
        if (r.url() === origin + '/api/presets/save' && r.method() === 'POST') writes.push(r.postDataJSON().name);
    });

    async function open() {
        const api = page.locator('#main_api');
        if (await api.inputValue() !== 'openai') {
            if (!await api.isVisible()) await page.locator('#API-status-top').click();
            await api.selectOption('openai');
            await page.locator('#API-status-top').click();
        }
        if (!await dropdown.isVisible()) await page.locator('#leftNavDrawerIcon').click();
        await dropdown.waitFor();
    }

    async function setTemp(n) {
        await counter.fill(String(n));
        await counter.press('Tab');
        assert.deepEqual([await slider.inputValue(), await counter.inputValue()].map(Number), [n, n]);
    }

    async function waitLive(n) {
        for (let i = 0; i < 120; i++) {
            const saved = JSON.parse(await fs.readFile(path.join(user, 'settings.json'), 'utf8')).oai_settings;
            if (saved.preset_settings_openai === name && saved.temp_openai === n) return;
            await sleep(100);
        }
        assert.fail('original preset name and live temperature were not both saved');
    }

    async function dom() {
        const selected = dropdown.locator('option:checked');
        assert.equal(await selected.textContent(), name);
        return {ordinal: Number(await selected.getAttribute('value')),
            temperatures: [await slider.inputValue(), await counter.inputValue()].map(Number)};
    }

    let original, before;
    await boot('stock');
    try {
        await open();
        await setTemp(0.25);
        const response = page.waitForResponse(r => r.url() === origin + '/api/presets/save' &&
            r.request().method() === 'POST' && r.request().postDataJSON().name === name);
        await page.locator('#new_oai_preset').click();
        const dialog = page.locator('dialog[open]').filter({hasText: 'Preset name:'});
        await dialog.locator('.popup-input').fill(name);
        await dialog.locator('.popup-button-ok').click();
        assert.equal((await response).status(), 200);
        await page.waitForFunction(wanted => document.querySelector('#settings_preset_openai')?.selectedOptions[0]?.textContent === wanted, name);
        original = await fs.readFile(targetFile);
        assert.equal(JSON.parse(original).temperature, 0.25);
        await setTemp(0.75);
        await waitLive(0.75);
        before = await dom();
        assert.deepEqual(before.temperatures, [0.75, 0.75]);
        assert.deepEqual(await fs.readFile(targetFile), original);
    } finally { await stop(); }
    phases.push({actor: 'stock-before-catalog-edit', ...before, presetSha256: sha(original)});

    // An external catalog edit on a stopped instance (e.g. another saved preset
    // copied in by the user). Inspect the live catalog on both fresh backends.
    const insertedFile = path.join(shelf, inserted + '.json');
    const sibling = Buffer.from(JSON.stringify({...JSON.parse(original), temperature: 0.91}));
    await fs.writeFile(insertedFile, sibling, {flag: 'wx'});
    for (const actor of ['go', 'stock']) {
        const settings = page.waitForResponse(r => r.url() === origin + '/api/settings/get' && r.request().method() === 'POST', {timeout: 60000});
        await boot(actor);
        try {
            const fetched = await settings;
            assert.equal(fetched.status(), 200);
            const catalog = await fetched.json();
            const ordinal = catalog.openai_setting_names.indexOf(name);
            const siblingOrdinal = catalog.openai_setting_names.indexOf(inserted);
            assert.ok(siblingOrdinal >= 0 && siblingOrdinal < ordinal);
            assert.notEqual(ordinal, before.ordinal, 'fixture must move the selected preset');
            assert.equal(JSON.parse(catalog.openai_settings[ordinal]).temperature, 0.25);
            assert.equal(JSON.parse(catalog.openai_settings[siblingOrdinal]).temperature, 0.91);
            await open();
            await waitLive(0.75);
            const observed = await dom();
            assert.deepEqual(observed, {ordinal, temperatures: [0.75, 0.75]});
            phases.push({actor, ...observed, siblingOrdinal, presetSha256: sha(original)});
        } finally { await stop(); }
        assert.deepEqual(await fs.readFile(targetFile), original);
        assert.deepEqual(await fs.readFile(insertedFile), sibling);
    }
    assert.deepEqual(phases[1].ordinal, phases[2].ordinal);
    assert.deepEqual(writes, [name], 'no live knob edit may rewrite a saved preset');
    return phases;
}
