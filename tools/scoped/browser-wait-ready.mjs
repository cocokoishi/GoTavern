import assert from 'node:assert/strict';

// Both ordinary wire drives use the stock Custom form. Keep the live
// exports across polls. An async predicate stops at its first Promise
// in the pinned Playwright, even if that Promise resolves to false.
export async function waitForCustomConnection(page, endpoint, model) {
    const modules = await page.evaluateHandle(() => Promise.all([import('/script.js'), import('/scripts/openai.js')]));
    try {
        await page.waitForFunction(({ modules: [script, openai], endpoint, model }) => {
            const settings = openai.oai_settings;
            return script.main_api === 'openai' && settings.chat_completion_source === 'custom'
                && settings.custom_url === endpoint && settings.custom_model === model && !settings.reverse_proxy;
        }, { modules, endpoint, model });
    } finally {
        await modules.dispose();
    }
}

export async function waitForBrowserReady(page,persona,context){
    // In stock 1.19.1 getSettings awaits doOnboarding before APP_READY.
    // APP_READY is sticky in the stock emitter, even when subscribed after initialization.
    await page.evaluate(async()=>{
        const {eventSource,event_types}=await import('/scripts/events.js');
        window.__ordinaryBrowserReady=false;
        eventSource.once(event_types.APP_READY,()=>{window.__ordinaryBrowserReady=true;});
    });
    const marker='.onboarding [data-i18n="Before you get started, you must select a persona name."]';
    let handled=false;
    for(;;){
        const result=await page.waitForFunction(marker=>{
            const open=[...document.querySelectorAll('dialog[open]')];
            if(open.length){
                const d=open[open.length-1];
                // Before onboarding the real initialization splash owns the modal. Never click it.
                if(open.length===1&&d.matches('.transparent_dialogue_popup.wide_dialogue_popup.large_dialogue_popup.popup--animation-none')&&
                    (d.querySelector('#loader #load-spinner')||d.querySelector('.popup-content:empty')))return false; // hideOverlay removes #loader immediately before completing its display-only popup.
                if(open.length===1&&d.matches('dialog.popup.wider_dialogue_popup')&&d.querySelector(marker)&&d.querySelector('textarea.popup-input'))return {state:'welcome'};
                return {state:'unexpected',count:open.length,heading:d.querySelector('h1,h2,h3,h4')?.textContent?.trim().slice(0,100),classes:d.className};
            }
            return window.__ordinaryBrowserReady?{state:'ready'}:false;
        },marker,{timeout:120000});
        const state=await result.jsonValue();await result.dispose();
        if(state.state==='ready')return;
        assert.equal(state.state,'welcome','Unexpected modal during '+context+': '+JSON.stringify(state));
        assert.equal(handled,false,'Repeated onboarding during '+context);
        const welcome=page.locator('dialog[open].popup.wider_dialogue_popup').filter({has:page.locator(marker)});
        await welcome.locator('textarea.popup-input').fill(persona);
        await welcome.locator('.popup-button-ok').click();await welcome.waitFor({state:'hidden'});handled=true;
    }
}
