// The loader can disappear before onboarding. In script.js:8037-8047
// getSettings waits on that dialog before character loading, background
// bindings and APP_READY (script.js:750-790). Use the same first-run path
// for layout and image observations.
export async function finishStockStartup(page, report, user) {
    const prompt = page.locator('dialog.popup[open]').filter({ has: page.locator('.onboarding') });
    const script = await page.evaluateHandle(() => import('./script.js'));
    try {
        await page.waitForFunction(stock => {
            return stock.settingsReady || !!document.querySelector('dialog.popup[open] .onboarding');
        }, script, { timeout: 30000 });
        report.onboardingCompleted = false;
        if (await prompt.count()) {
            await prompt.locator('.popup-input').fill(user, { timeout: 10000 });
            await prompt.locator('.popup-button-ok').click({ timeout: 10000 });
            await prompt.waitFor({ state: 'hidden', timeout: 10000 });
            report.onboardingCompleted = true;
        }
        await page.waitForFunction(stock => stock.settingsReady === true, script, { timeout: 30000 });
        report.settingsReady = await script.evaluate(stock => stock.settingsReady);
    } finally {
        await script.dispose();
    }
    // APP_READY follows the roster and persona render. events.js marks
    // it for replay to late subscribers, so this also works if the last
    // initialization step completed while the popup was closing.
    await page.evaluate(async () => {
        const { eventSource, event_types } = await import('./scripts/events.js');
        window.__stockAppReady = false;
        eventSource.once(event_types.APP_READY, () => { window.__stockAppReady = true; });
    });
    await page.waitForFunction(() => window.__stockAppReady === true, null, { timeout: 30000 });
    report.appReady = true;
}
