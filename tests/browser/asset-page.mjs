// In 1.19.1 script.js:945-949 sets data-chid on the card button.
// Imported cards can have a different display name from the avatar file.
export async function openAssetChat(page, avatar) {
    const id = await page.evaluate(async file => {
        const script = await import('./script.js');
        const matches = script.characters.flatMap((card, id) => card.avatar === file ? [String(id)] : []);
        if (matches.length !== 1) throw Error('Expected a unique staged avatar: ' + file);
        window.__assetChats = [];
        script.eventSource.on(script.event_types.CHAT_LOADED, ({ detail }) => {
            window.__assetChats.push({
                id: String(detail.id), avatar: detail.character.avatar, chat: detail.character.chat,
            });
        });
        return matches[0];
    }, avatar);
    const selector = '#rm_print_characters_block .character_select[data-chid="' + id + '"]';
    await page.locator(selector).click();
    // The staged card contains scoped regex. Decline the named prompt
    // before waiting for CHAT_LOADED (extensions/regex/index.js:1606).
    const dialog = page.locator('dialog.popup[open]').filter({
        has: page.locator('[data-i18n="This character has embedded regex script(s)."]'),
    });
    await dialog.waitFor({ state: 'visible' });
    const selected = await page.evaluate(() => {
        const ctx = window.SillyTavern.getContext();
        return ctx.characters[ctx.characterId]?.avatar;
    });
    if (selected !== avatar) throw Error('Unexpected card at the regex prompt: ' + selected);
    await dialog.locator('.popup-button-cancel').click();
    await dialog.waitFor({ state: 'hidden' });
    // select_selected_character opens the card's lorebook prompt before
    // CHAT_CHANGED (script.js:7698,8822). checkEmbeddedWorld starts it
    // without awaiting the answer (scripts/world-info.js:5707-5716), so
    // it is still underneath the regex dialog even after CHAT_LOADED.
    const lore = page.locator('dialog.popup[open]').filter({
        has: page.getByRole('heading', { name: 'This character has an embedded World/Lorebook.', exact: true }),
    });
    await lore.locator('.popup-button-cancel').click({ timeout: 10000 });
    await lore.waitFor({ state: 'hidden' });
    await page.waitForFunction(({ id, avatar }) => {
        const last = window.__assetChats.at(-1);
        return last?.id === id && last.avatar === avatar;
    }, { id, avatar });
    return page.evaluate(() => {
        const ctx = window.SillyTavern.getContext();
        return {
            clicked: true, avatar: ctx.characters[ctx.characterId]?.avatar, id: String(ctx.characterId),
            chat: ctx.chatId, loaded: window.__assetChats.at(-1), length: ctx.chat.length,
            rendered: [...document.querySelectorAll('#chat .mes')].map(node => node.getAttribute('mesid')),
        };
    });
}

// backgrounds.js:160-189 creates a lazy CSS thumbnail. The delegated
// selector at :1733 applies the full-size image and moves the selection
// (:369-392,1640-1650). Observe these as separate events.
export async function chooseBackground(page, file) {
    const panel = page.locator('#Backgrounds');
    const alreadyOpen = await panel.evaluate(el => !el.classList.contains('closedDrawer'));
    if (!alreadyOpen) await page.locator('#backgrounds-drawer-toggle').click();
    const tile = panel.locator('#bg_menu_content .bg_example[bgfile="' + file + '"][custom="false"]');
    await tile.waitFor({ state: 'visible' });
    const before = await tile.evaluate(async element => {
        const { background_settings } = await import('./scripts/backgrounds.js');
        const selected = [...document.querySelectorAll('#bg_menu_content .bg_example.selected-background')];
        const clickHandlers = window.jQuery._data(document, 'events')?.click ?? [];
        const add = document.querySelector('#add_bg_button');
        return {
            status: 'observed',
            tileBgFile: element.getAttribute('bgfile'),
            tileThumbnailBeforeLoad: getComputedStyle(element.querySelector('.thumbnail-clipper')).backgroundImage,
            selectedTileBeforeClick: selected.map(el => el.getAttribute('bgfile')),
            delegatedBgClickBound: clickHandlers.some(h => h.selector === '.bg_example'),
            startupEvidence: {
                backgroundSettingsName: background_settings.name,
                addBgButtonBound: Boolean(window.jQuery._data(add, 'events')?.change?.length),
            },
        };
    });
    await tile.scrollIntoViewIfNeeded();
    const clipper = tile.locator('.thumbnail-clipper');
    await page.waitForFunction(name => {
        const node = document.querySelector('#bg_menu_content .bg_example[bgfile="' + name + '"] .thumbnail-clipper');
        return node && getComputedStyle(node).backgroundImage.includes(name);
    }, file);
    const thumbnail = await clipper.evaluate(el => getComputedStyle(el).backgroundImage);
    const gallery = await panel.evaluate(el => ({
        drawerOpen: !el.classList.contains('closedDrawer'),
        bgFiles: [...el.querySelectorAll('#bg_menu_content .bg_example')].map(tile => tile.getAttribute('bgfile')),
    }));
    const tileBox = await tile.boundingBox();
    await tile.click();
    await page.waitForFunction(name => {
        const selected = document.querySelector('#bg_menu_content .bg_example.selected-background');
        const css = getComputedStyle(document.querySelector('#bg1')).backgroundImage;
        // css/backgrounds.css:9 animates background-image. The intermediate
        // cross-fade already mentions the requested URL while still rendering
        // the previous image. Wait for the final single image before decoding.
        const target = new URL('/backgrounds/' + name, location.origin);
        return selected?.getAttribute('bgfile') === name && css === 'url("' + target.href + '")';
    }, file);
    const after = await page.evaluate(async () => {
        const { background_settings } = await import('./scripts/backgrounds.js');
        const { chat_metadata } = await import('./script.js');
        const css = getComputedStyle(document.querySelector('#bg1')).backgroundImage;
        const src = /^url\("([^"]+)"\)$/.exec(css)?.[1];
        if (!src || new URL(src).origin !== location.origin) throw Error('Invalid applied background ' + css);
        const image = new Image();
        image.src = src;
        await image.decode();
        return {
            appliedBackgroundImage: css,
            selectedTileAfterClick: document.querySelector('#bg_menu_content .bg_example.selected-background')?.getAttribute('bgfile'),
            backgroundSettingsName: background_settings.name,
            chatBackgroundLocked: Boolean(chat_metadata.custom_background),
            decoded: { width: image.naturalWidth, height: image.naturalHeight },
        };
    });
    return {
        ...before, ...after, clickPath: 'gallery tile', tileThumbnailAfterLoad: thumbnail,
        tileBox: { width: Math.round(tileBox.width), height: Math.round(tileBox.height) },
        gallery: {
            ...gallery, tiles: gallery.bgFiles.length, stagedTilePresent: gallery.bgFiles.includes(file),
            drawerOpenedByDrive: !alreadyOpen, drawerWasAlreadyOpen: alreadyOpen,
        },
    };
}
