// Shared by the Helper and file-preset drives. Stock builds the card button with
// data-chid on .character_select, and delegates clicks to that element
// (public/script.js:945-949,11192-11195). A welcome message can already
// exist before a card is selected. It cannot establish a chat identity.
import assert from 'node:assert/strict';

// Settings readiness precedes extension initialization. The stock emitter
// replays APP_READY to late listeners (lib/eventemitter.js:48-58).
export async function waitForHelperReady(page) {
    await page.evaluate(async () => {
        const script = await import('./script.js');
        script.eventSource.once(script.event_types.APP_READY, () => { window.__helperAppReady = true; });
    });
    await page.waitForFunction(() => window.__helperAppReady === true
        && typeof window.TavernHelper?.replaceScriptTrees === 'function');
}

export async function openHelperChat(page, files = null) {
    const key = await page.evaluate(async () => {
        const script = await import('./script.js');
        const roster = script.characters.flatMap((card, id) =>
            card.name === 'Seraphina' ? [{ id: String(id), avatar: card.avatar }] : []);
        if (roster.length !== 1) throw Error('Expected the single stock Seraphina card: ' + JSON.stringify(roster));
        const picked = roster[0];
        const events = [];
        window.__helperChatEvents = events;
        script.eventSource.on(script.event_types.CHAT_LOADED, ({ detail }) => {
            events.push({ id: String(detail.id), avatar: detail.character.avatar, chat: detail.character.chat });
        });
        return picked;
    });
    const list = page.locator('#rm_button_characters');
    if (!await list.isVisible()) await page.locator('#rightNavDrawerIcon').click();
    await list.click();
    await page.locator('#rm_print_characters_block .character_select[data-chid="' + key.id + '"]').click();
    await page.waitForFunction(wanted => window.__helperChatEvents.some(
        event => event.id === wanted.id && event.avatar === wanted.avatar), key);

    // Use the stock chat picker action to open the planted history. The
    // generation probe uses the stock greeting and needs no saved history.
    const stem = key.avatar.replace(/\.png$/, '');
    const chatName = stem + ' - 2026-10-24';
    if (files) {
        assert.ok(files.includes('default-user/chats/' + stem + '/' + chatName + '.jsonl'));
        await page.evaluate(async name => (await import('./script.js')).openCharacterChat(name), chatName);
    }
    const observed = await page.evaluate(async () => {
        const script = await import('./script.js');
        const context = window.SillyTavern.getContext();
        const card = context.characters[context.characterId];
        return {
            id: String(context.characterId), avatar: card?.avatar, character: card?.name,
            chatId: context.chatId, characterChatName: card?.chat,
            chatLength: context.chat.length, texts: context.chat.map(message => message.mes),
            rendered: [...document.querySelectorAll('#chat .mes')].map(el => el.getAttribute('mesid')),
            loaded: window.__helperChatEvents, generating: script.isGenerating(),
        };
    });
    assert.equal(observed.id, key.id);
    assert.equal(observed.character, 'Seraphina');
    assert.equal(observed.avatar, key.avatar);
    assert.ok(observed.chatId && observed.chatId === observed.characterChatName);
    assert.deepEqual(observed.loaded.at(-1), { ...key, chat: observed.chatId });
    assert.equal(observed.generating, false);
    assert.ok(observed.chatLength > 0);
    assert.deepEqual(observed.rendered, observed.texts.map((_, index) => String(index)));
    if (files) {
        assert.equal(observed.chatId, chatName);
        assert.deepEqual(observed.texts, ['HELPER_PROBE_SEED_USER_1', 'HELPER_PROBE_SEED_ASSISTANT_1', 'HELPER_PROBE_SEED_USER_2']);
    }
    return observed;
}

// Drive the controls in the same order for each paired backend. An applied
// input alone does not establish a connection. Observe a completed status
// request and the selected option after the model list is populated.
export async function connectHelperPeer(page, baseURL, port) {
    const peerBase = 'http://127.0.0.1:' + port + '/v1';
    // THE CONNECTION, through the frontend's own controls. Each control is set and its binding is read
    // back from the page's own settings object, so "the request went to my peer" cannot be satisfied by
    // a control that silently refused the value.
    // The Helper's maximize_preset_context_length runs on the first
    // SETTINGS_UPDATED and triggers another source change (openai.js:6981).
    // Let the user-selected source settle BEFORE typing the endpoint. Both
    // model discovery and credential persistence then belong to Connect.
    await page.evaluate(() => {
        const source = document.querySelector('#chat_completion_source');
        source.value = 'custom';
        source.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // Playwright 1.56.1 tests the predicate's return value immediately.
    // A Promise for false is truthy and stops polling. Import once, then
    // read the live module binding synchronously on every animation frame.
    const openai = await page.evaluateHandle(() => import('./scripts/openai.js'));
    try {
        await page.waitForFunction(({ oai_settings: settings }) =>
            settings.chat_completion_source === 'custom' && settings.max_context_unlocked === true
            && settings.openai_max_context === 2000000, openai);
    } finally {
        await openai.dispose();
    }
    let connection = await page.evaluate(async config => {
        const { oai_settings: settings } = await import('./scripts/openai.js');
        // Sample in the same browser task that enters the URL. A later
        // SETTINGS_UPDATED can unlock the context and reconnect by itself.
        const beforeEndpoint = {
            source: settings.chat_completion_source,
            maxContext: settings.openai_max_context,
            unlocked: settings.max_context_unlocked,
        };
        const setControl = (selector, value, eventName) => {
            const element = document.querySelector(selector);
            if (!element) return { selector, found: false };
            element.value = value;
            element.dispatchEvent(new Event(eventName, { bubbles: true }));
            return { selector, found: true, value: element.value };
        };
        const applied = [{ selector: '#chat_completion_source', found: true,
            value: document.querySelector('#chat_completion_source').value }];
        applied.push(setControl('#custom_api_url_text', config.url, 'input'));
        applied.push(setControl('#custom_model_id', config.model, 'input'));
        const key = document.querySelector('#api_key_custom');
        applied.push(setControl('#api_key_custom', 'probe-synthetic-key', 'input'));
        return {
            beforeEndpoint,
            applied,
            apiKeyControlPresent: key !== null,
            observedSource: settings?.chat_completion_source ?? null,
            observedUrl: settings?.custom_url ?? null,
            observedModel: settings?.custom_model ?? null,
        };
    }, { url: peerBase, model: 'probe-model' });
    // Keep raw loopback ports and the synthetic secret out of the report.
    const connectionOk = connection.applied.length === 4 && connection.applied.every(item => item.found)
        && connection.observedSource === 'custom' && connection.observedModel === 'probe-model'
        && connection.observedUrl === peerBase;
    const redactLoopback = value => (typeof value === 'string'
        ? value.replace(/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?/i, '<loopback>')
        : value);
    connection = {
        ...connection,
        peerUrl: '<loopback>/v1',
        observedUrl: redactLoopback(connection?.observedUrl),
        applied: (connection?.applied ?? []).map(item => ({ ...item, value: item.selector === '#api_key_custom' ? '<synthetic>' : redactLoopback(item?.value) })),
    };
    const [status] = await Promise.all([
        page.waitForResponse(response => response.request().method() === 'POST'
            && response.url() === baseURL + '/api/backends/chat-completions/status'
            && response.request().postDataJSON()?.custom_url === peerBase),
        page.evaluate(() => document.querySelector('#api_button_openai').click()),
    ]);
    if (status.status() !== 200) throw Error('Connect returned HTTP ' + status.status());
    await page.waitForFunction(() => document.querySelector('#model_custom_select')?.value === 'probe-model');
    connection.ready = await page.evaluate(async () => {
        const { oai_settings: settings } = await import('./scripts/openai.js');
        return {
            model: document.querySelector('#model_custom_select').value,
            maxContext: settings.openai_max_context, unlocked: settings.max_context_unlocked,
        };
    });
    return { connection, connectionOk };
}
