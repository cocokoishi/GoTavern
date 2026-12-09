// Compare real stock and Go local tokenizer responses and the stock counter's visible IDs.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
export async function checkTokenizerSelection({page,boot,stop,data,origin}){
    const text='喫茶店の窓辺 · Café\n猫 🐈 and tea 🍵.';
    const modes={1:{name:'GPT-2',route:'gpt2'},3:{name:'Llama 1/2',route:'llama'}};
    const captured={},phases=[];
    const picker=page.locator('#tokenizer'), drawer=page.locator('#advanced-formatting-button > .drawer-toggle');
    const prefs=async()=>JSON.parse(await fs.readFile(path.join(data,'default-user','settings.json'),'utf8')).power_user.tokenizer;
    async function ready(){
        const welcome=page.locator('dialog[open]').filter({hasText:'Before you get started, you must select a persona name.'});
        for(let i=0;i<450;i++){
            if(await welcome.isVisible()){
                await welcome.locator('input:not([type=hidden]),textarea').first().fill('Tokenizer Visitor');
                await welcome.locator('.popup-button-ok').click();await welcome.waitFor({state:'hidden'});
            }
            if(!await page.locator('dialog[open]').count()&&await page.locator('#extensionsMenuButton').isVisible())return;
            await pause(160);
        }
        assert.fail('token counter startup not ready');
    }
    async function run(label,mode,set){
        if(!await picker.isVisible())await drawer.click();
        if(set){await picker.selectOption(String(mode));}
        assert.equal(await picker.inputValue(),String(mode));
        for(let i=0;i<80&&await prefs()!==mode;i++)await pause(150);
        assert.equal(await prefs(),mode);await drawer.click();
        await page.locator('#extensionsMenuButton').click();await page.locator('#token_counter').click();
        const dialog=page.locator('dialog[open]').filter({has:page.locator('#token_counter_textarea')});
        assert.match(await dialog.locator('p').textContent(),new RegExp(modes[mode].name));
        const pathname='/api/tokenizers/'+modes[mode].route+'/encode';
        const next=page.waitForResponse(r=>r.url()===origin+pathname&&r.request().method()==='POST'&&r.request().postDataJSON()?.text===text);
        await dialog.locator('#token_counter_textarea').fill(text);
        const res=await next;assert.equal(res.status(),200);const actual=await res.json();
        assert.ok(Array.isArray(actual.ids)&&actual.ids.length>2);assert.equal(actual.count,actual.ids.length);
        await page.waitForFunction(n=>document.querySelector('#token_counter_result')?.textContent===String(n),actual.count);
        assert.deepEqual(JSON.parse(await dialog.locator('#token_counter_ids').inputValue()),actual.ids);
        if(captured[mode])assert.deepEqual(actual.ids,captured[mode]);else captured[mode]=actual.ids;
        phases.push({label,tokenizer:modes[mode].name,route:pathname,count:actual.count,ids:actual.ids});
        await dialog.locator('.popup-button-ok').click();await dialog.waitFor({state:'hidden'});
    }
    await boot('stock');await ready();await run('stock-select-gpt2',1,true);await stop();
    await boot('go');await ready();await run('go-reopen-gpt2',1,false);await run('go-select-llama',3,true);await stop();
    await boot('stock');await ready();await run('stock-reopen-llama',3,false);await stop();
    assert.notDeepEqual(captured[1],captured[3]);return phases;
}
