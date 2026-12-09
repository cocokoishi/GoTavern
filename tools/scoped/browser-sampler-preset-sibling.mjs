// Edit two decimal sampler controls without starting a model. Test the browser's
// selection, the selected settings profile, and the independent on-disk preset.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkSamplerPresetSibling({page,boot,stop,data,origin}){
    const name='春茶 · Low', other='冬茶 · Mild';
    const first=[0.41,0.79], sibling=[0.63,0.91], edited=[0.27,0.68];
    const user=path.join(data,'default-user'), folder=path.join(user,'OpenAI Settings'), phases=[];
    const dropdown=page.locator('#settings_preset_openai');
    const counters=['#temp_counter_openai','#top_p_counter_openai'].map(s=>page.locator(s));
    const sliders=['#temp_openai','#top_p_openai'].map(s=>page.locator(s));
    const values=async controls=>Promise.all(controls.map(async c=>Number(await c.inputValue())));
    const sha=b=>createHash('sha256').update(b).digest('hex');
    const writes=[];
    page.on('request',r=>{if(r.url()===origin+'/api/presets/save'&&r.method()==='POST')writes.push(r.postDataJSON().name);});
    async function open(){
        const api=page.locator('#main_api');
        if(await api.inputValue()!=='openai'){
            if(!await api.isVisible())await page.locator('#API-status-top').click();
            await api.selectOption('openai');await page.locator('#API-status-top').click();
        }
        if(!await dropdown.isVisible())await page.locator('#leftNavDrawerIcon').click();
        await dropdown.waitFor();
    }
    async function setValues(pair){
        for(let i=0;i<counters.length;i++){await counters[i].fill(String(pair[i]));await counters[i].press('Tab');}
        assert.deepEqual(await values(sliders),pair);assert.deepEqual(await values(counters),pair);
    }
    async function save(n,asNew){
        const waiting=page.waitForResponse(r=>r.url()===origin+'/api/presets/save'&&r.request().method()==='POST'&&r.request().postDataJSON().name===n);
        if(asNew){
            await page.locator('#new_oai_preset').click();
            const d=page.locator('dialog[open]').filter({hasText:'Preset name:'});
            await d.locator('.popup-input').fill(n);await d.locator('.popup-button-ok').click();
        }else await page.locator('#update_oai_preset').click();
        const res=await waiting;assert.equal(res.status(),200);assert.equal((await res.json()).name,n);
        await page.waitForFunction(wanted=>document.querySelector('#settings_preset_openai')?.selectedOptions[0]?.textContent===wanted,n);
    }
    async function read(n){
        const bytes=await fs.readFile(path.join(folder,n+'.json')),p=JSON.parse(bytes);
        return {values:[p.temperature,p.top_p],sha:sha(bytes)};
    }
    async function check(stage,which,pair,expectedTarget){
        assert.equal(await dropdown.locator('option:checked').textContent(),which);
        assert.deepEqual(await values(counters),pair);assert.deepEqual(await values(sliders),pair);
        let o;for(let i=0;i<120;i++){o=JSON.parse(await fs.readFile(path.join(user,'settings.json'),'utf8')).oai_settings;
            if(o.preset_settings_openai===which&&o.temp_openai===pair[0]&&o.top_p_openai===pair[1])break;await sleep(100);}
        assert.deepEqual([o.preset_settings_openai,o.temp_openai,o.top_p_openai],[which,...pair]);
        const selected=await read(name),untouched=await read(other);
        assert.deepEqual(selected.values,expectedTarget);assert.deepEqual(untouched.values,sibling);
        assert.notDeepEqual(untouched.values,selected.values,'wrong sibling must be distinguishable even when both presets are valid');
        phases.push({stage,which,pair,target:selected,sibling:untouched});
    }
    await boot('stock');await open();
    await setValues(sibling);await save(other,true);
    await setValues(first);await save(name,true);await check('stock-created-two',name,first,first);await stop();
    await boot('go');await open();await check('go-reopened-active',name,first,first);
    await setValues(edited);await save(name,false);await check('go-updated-selected-only',name,edited,edited);
    await page.reload({waitUntil:'domcontentloaded'});await page.locator('#send_textarea').waitFor({timeout:60000});await open();
    await check('go-browser-reload',name,edited,edited);await stop();
    await boot('stock');await open();await check('stock-reopened-edited',name,edited,edited);
    await dropdown.selectOption({label:other});await check('stock-read-untouched-sibling',other,sibling,edited);
    await dropdown.selectOption({label:name});await check('stock-returned-to-edited',name,edited,edited);await stop();
    for(const p of phases)assert.equal(p.sibling.sha,phases[0].sibling.sha,'unused sibling file was rewritten');
    assert.notEqual(phases[0].target.sha,phases[2].target.sha);
    for(const p of phases.slice(2))assert.equal(p.target.sha,phases[2].target.sha);
    assert.deepEqual(writes,[other,name,name]);return phases;
}
