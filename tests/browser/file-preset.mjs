// A preset change is asynchronous. In 1.19.1 openai.js:5015-5079
// the promise awaits PRESET_CHANGED, which awaits the regex permission
// dialog (extensions/regex/index.js:1650-1677,2152). A driver already
// awaiting that promise cannot dismiss the dialog on the same page.
export async function selectFilePreset(page, name, fixture, answers) {
    const selected = await page.evaluate(async name => {
        const openai = await import('./scripts/openai.js');
        const control = document.querySelector('#settings_preset_openai');
        const option = [...control.options].find(entry => entry.textContent.trim() === name);
        if (!option) throw Error('Missing preset ' + name);
        control.value = option.value;
        control.dispatchEvent(new Event('change', { bubbles: true }));
        window.__filePreset = { applied: false, error: null };
        openai.getPresetApplicationPromise().then(
            () => { window.__filePreset.applied = true; },
            error => { window.__filePreset.error = String(error); },
        );
        return openai.oai_settings.preset_settings_openai;
    }, name);
    if (selected !== name) throw Error('Wrong preset selection: ' + selected);

    // Decline only the two scoped prompts. No embedded script is needed
    // to exercise the order in the file or the controlled Helper edit.
    if (fixture.extensions?.regex_scripts?.length) {
        const dialog = page.locator('dialog.popup[open]').filter({
            has: page.locator('[data-i18n="This preset has embedded regex script(s)."]'),
        });
        await dialog.waitFor({ state: 'visible' });
        const source = await page.evaluate(async () => {
            const regex = await import('./scripts/extensions/regex/engine.js');
            return [regex.getCurrentPresetAPI(), regex.getCurrentPresetName()];
        });
        if (source[0] !== 'openai' || source[1] !== name) throw Error('Unexpected regex source ' + source);
        await dialog.locator('.popup-button-cancel').click();
        answers.push('decline-preset-regex');
    }
    await page.waitForFunction(() => window.__filePreset.applied || window.__filePreset.error);
    const state = await page.evaluate(() => window.__filePreset);
    if (state.error) throw Error('Cannot apply ' + name + ': ' + state.error);

    // The Helper prompts separately for preset scripts. Only the accept
    // button is emphasized (use_check_enablement_popup.ts:19-49, Popup.vue).
    if (fixture.extensions?.tavern_helper?.scripts?.length) {
        const dialog = page.locator('.TH-popup [role="dialog"]').filter({ hasText: name });
        await dialog.locator('button.menu_button:not(.popup-button-ok)').click();
        await dialog.waitFor({ state: 'hidden' });
        answers.push('decline-preset-helper');
    }
    return await page.evaluate(async name => {
        const { oai_settings: settings, promptManager: manager } = await import('./scripts/openai.js');
        const { isPresetScriptsAllowed } = await import('./scripts/extensions/regex/engine.js');
        const { extension_settings } = await import('./scripts/extensions.js');
        const order = manager.getPromptOrderForCharacter(manager.activeCharacter);
        return {
            ok: settings.preset_settings_openai === name,
            selected: settings.preset_settings_openai,
            prompts: settings.prompts.length,
            orderId: manager.activeCharacter.id,
            rows: order.length,
            enabled: order.filter(row => row.enabled).length,
            order: order.map(({ identifier, enabled }) => ({ identifier, enabled })),
            regexAllowed: isPresetScriptsAllowed('openai', name),
            helperAllowed: extension_settings.tavern_helper?.script?.enabled?.presets?.includes(name) ?? false,
            helperScripts: window.TavernHelper.getScriptTrees({ type: 'preset' }).length,
        };
    }, name);
}
