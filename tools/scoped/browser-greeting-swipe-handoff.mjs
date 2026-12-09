// Switch only among pre-authored assistant greetings; no generation or provider.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
export async function checkGreetingSwipeHandoff({page,origin,openList,boot,stop,data}){
    const name='Café Cahier',greetings=['Un thé pour vous.','春茶来啦。','Encore une tasse ?'],other='Journal ancien.',reply='Merci pour le thé.';
    const dir=path.join(data,'default-user','chats',name),notes=[],rows=page.locator('#chat .mes_text');
    const generationAttempts=[];
    page.on('request',req=>{if(new URL(req.url()).pathname.endsWith('/generate'))generationAttempts.push(req.method());});
    async function render(...want){await rows.filter({hasText:want.at(-1)}).last().waitFor();assert.deepEqual((await rows.allInnerTexts()).map(s=>s.trim()),want);}
    async function pick(){await openList();await page.locator('.character_select').filter({hasText:name}).click();}
    async function send(s){const box=page.locator('#send_textarea');await box.fill('/send '+s);await box.press('Enter');}
    async function menu(s){await page.locator('#options_button').click();await page.locator(s).click();}
    async function load(){const files=[];for(const file of (await fs.readdir(dir)).filter(f=>f.endsWith('.jsonl')).sort()){
        const raw=await fs.readFile(path.join(dir,file)),messages=raw.toString().trimEnd().split('\n').map(JSON.parse).filter(x=>typeof x.mes==='string');
        files.push({file,hash:createHash('sha256').update(raw).digest('hex'),texts:messages.map(x=>x.mes),swipes:messages[0]?.swipes,index:messages[0]?.swipe_id,assistant:messages[0]?.is_user===false});}return files;}
    async function saved(index,...texts){for(let i=0;i<100;i++){const f=(await load()).find(f=>JSON.stringify(f.texts)===JSON.stringify(texts)&&f.index===index);
        if(f){assert.deepEqual(f.swipes,greetings);assert.equal(f.assistant,true);return f;} await delay(100);}assert.fail('expected persisted JSONL swipe '+index+' with '+texts);}
    async function choose(marker){await menu('#option_select_chat');const choices=page.locator('#select_chat_div .select_chat_block');await choices.filter({hasText:marker}).waitFor();assert.equal(await choices.count(),2);await choices.filter({hasText:marker}).click();await page.locator('#shadow_select_chat_popup').waitFor({state:'hidden'});}
    await boot('stock');await openList();await page.locator('#rm_button_create').click();await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(greetings[0]);
    await page.locator('.open_alternate_greetings').click();const dlg=page.locator('dialog[open]').filter({has:page.locator('.add_alternate_greeting')});
    for(const greeting of greetings.slice(1)){await dlg.locator('.add_alternate_greeting').click();await dlg.locator('.alternate_greeting_text').last().fill(greeting);}await dlg.locator('.popup-button-ok').click();await dlg.waitFor({state:'hidden'});
    const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(created.status(),200);
    await pick();await render(greetings[0]);await send(other);await render(greetings[0],other);const sib=await saved(0,greetings[0],other);
    await menu('#option_start_new_chat');await page.locator('dialog[open]').filter({hasText:'Start new chat?'}).locator('.popup-button-ok').click();
    await page.waitForFunction(()=>document.querySelectorAll('#chat .mes_text').length===1);await render(greetings[0]);const before=await saved(0,greetings[0]);assert.notEqual(before.file,sib.file);notes.push({phase:'stock-two-histories',sib,before});
    await stop();await boot('go');await pick();await render(greetings[0]);
    // Only swipe RIGHT to existing entries; never past the last variant.
    for(const [direction,index] of [['right',1],['right',2],['left',1]]){
        await page.locator('#chat .last_mes .swipe_'+direction).click();await render(greetings[index]);const f=await saved(index,greetings[index]);assert.equal(f.file,before.file);notes.push({phase:'go-'+direction,index,file:f});}
    await send(reply);await render(greetings[1],reply);const final=await saved(1,greetings[1],reply);assert.deepEqual(await saved(0,greetings[0],other),sib);
    await stop();await boot('stock');await pick();await render(greetings[1],reply);await choose(other);await render(greetings[0],other);await choose(reply);await render(greetings[1],reply);
    assert.notEqual(sib.index,final.index,'negative control: unedited history must not inherit the selected swipe');assert.equal(final.file,before.file);assert.deepEqual(generationAttempts,[],'pre-authored swipes must not request generation');assert.deepEqual(await saved(1,greetings[1],reply),final);assert.deepEqual(await saved(0,greetings[0],other),sib);notes.push({phase:'stock-selected-and-switched-both',final,sib,generationAttempts});await stop();return notes;
}
