// stock/public/style.css keeps a closing drawer rendered throughout its
// discrete display transition. isVisible() can therefore be true after the
// navbar has already removed openDrawer and restored the chat's hit area.
export async function openExtensionsDrawer(page) {
    const expanded = page.locator('#rm_extensions_block.openDrawer');
    if (await expanded.count() === 0) {
        await page.locator('#extensions-settings-button > .drawer-toggle').click();
    }
    await expanded.waitFor({state: 'visible'});
}

export async function openQuickReplyEditor(page) {
    const section = page.locator('#qr--settings');
    await section.waitFor({state: 'attached'});
    await openExtensionsDrawer(page);
    const header = section.locator('.inline-drawer-header');
    if (await header.locator('.inline-drawer-icon.down').count()) {
        await header.click();
    }
    await header.locator('.inline-drawer-icon.up').waitFor({state: 'visible'});
    await section.locator('#qr--set').waitFor({state: 'visible'});
}
