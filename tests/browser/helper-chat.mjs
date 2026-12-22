// shared by the two Helper drives. Stock builds the card button with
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
