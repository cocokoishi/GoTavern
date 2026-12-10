// Named Connection Profiles, distinct from sampler presets: capture only Start Reply With.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkConnectionProfileHandback({page,boot,stop,data}){
    const names=['春 · Notebook','秋 · Notebook'], values=['Morning tea','Evening tea'];
    const captureStops='["profile creation only"]', independent='["keep this throughout"]';
    const settings=path.join(data,'default-user','settings.json'), select=page.locator('#connection_profiles'), results=[];
    let baseline;
    async function open(){
        await select.waitFor({state:'attached',timeout:30000});
        if(!await select.isVisible())await page.locator('#API-status-top').click();
        await select.waitFor();
    }
    async function input(id,value){
        // Use the actual upstream settings input handler, including settings-save debounce.
        await page.locator(id).evaluate((el,value)=>{el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));},value);
    }
    async function arm(){
        await page.evaluate(async()=>{
            const {eventSource,event_types}=await import('/script.js');
            window.__observedConnectionProfile=null;
            eventSource.once(event_types.CONNECTION_PROFILE_LOADED,n=>{window.__observedConnectionProfile=n;});
        });
    }
    async function loaded(name){await page.waitForFunction(n=>window.__observedConnectionProfile===n,name);}
    async function capture(i){
        await input('#start_reply_with',values[i]);
        await page.locator('#create_connection_profile').click();
        const dialog=page.locator('dialog[open]').filter({hasText:'Creating a Connection Profile'});
        const checks=dialog.locator('input[name="exclude"]');
        await dialog.waitFor();
        assert.ok(await checks.count()>1);
        for(const cb of await checks.all())if(await cb.getAttribute('value')!=='Start Reply With')await cb.uncheck();
        assert.deepEqual(await dialog.locator('input[name="exclude"]:checked').evaluateAll(els=>els.map(e=>e.value)),['Start Reply With']);
        await dialog.locator('.popup-input').fill(names[i]);await arm();await dialog.locator('.popup-button-ok').click();await loaded(names[i]);
        return select.inputValue();
    }
    const read=async()=>JSON.parse(await fs.readFile(settings,'utf8'));
    async function persisted(i,ids,marker){
        let s,c;
        for(let n=0;n<110;n++){
            s=await read();c=s.extension_settings?.connectionManager;
            if(c?.selectedProfile===ids[i]&&s.power_user.user_prompt_bias===values[i]&&s.power_user.custom_stopping_strings===marker)break;
            await sleep(100);
        }
        assert.equal(c?.selectedProfile,ids[i]);assert.equal(await select.inputValue(),ids[i]);
        assert.equal(await page.locator('#start_reply_with').inputValue(),values[i]);
        assert.equal(s.power_user.user_prompt_bias,values[i]);assert.equal(s.power_user.custom_stopping_strings,marker);
        assert.equal(await page.locator('#custom_stopping_strings').inputValue(),marker);
        const profiles=c.profiles.filter(p=>ids.includes(p.id));
        assert.equal(profiles.length,2);
        for(let index=0;index<ids.length;index++){
            const p=profiles.find(x=>x.id===ids[index]);
            assert.equal(p.name,names[index]);assert.equal(p['start-reply-with'],values[index]);assert.ok(p.exclude.includes('stop-strings'));
            assert.deepEqual(Object.keys(p).sort(),['id','mode','exclude','name','start-reply-with'].sort());
        }
        if(!baseline)baseline=profiles;else assert.deepEqual(profiles,baseline);
    }
    async function choose(i,ids){
        await arm();await select.selectOption(ids[i]);await loaded(names[i]);await persisted(i,ids,independent);
        results.push({id:ids[i],name:names[i],prefix:values[i],excludedSetting:independent});
    }
    await boot('stock');await open();await input('#custom_stopping_strings',captureStops);
    const ids=[await capture(0),await capture(1)];
    for(const id of ids)assert.match(id,/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i);
    assert.notEqual(ids[0],ids[1]);
    await input('#custom_stopping_strings',independent);
    await persisted(1,ids,independent);await stop();
    await boot('go');await open();await persisted(1,ids,independent);
    await choose(0,ids);await choose(1,ids);await choose(0,ids);await stop();
    await boot('stock');await open();await persisted(0,ids,independent);await choose(1,ids);await stop();
    return {ids,stockCreated:names,selectionEvents:results,reopenedOriginalWith:names[0]};
}
