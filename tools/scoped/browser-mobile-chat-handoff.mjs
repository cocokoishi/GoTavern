// Android Chromium emulation, not a physical device or software-keyboard test.
// Offline upstream hides its paper-plane button; explicitly enable Enter to Send in the UI.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
export async function checkMobileChatHandoff({page,origin,boot,stop,data}){
    const name='Carnet mobile',hello='Bonjour au jardin.',first='春の窓辺。',second='Après la pluie.',notes=[],generation=[];
    const rows=page.locator('#chat .mes_text'),box=page.locator('#send_textarea'),drawer=page.locator('#right-nav-panel'),nav=page.locator('#rightNavDrawerIcon'),settings=page.locator('#user-settings-button .drawer-toggle').first();
    const user=path.join(data,'default-user'),dir=path.join(user,'chats',name);
    page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/generate'))generation.push(r.method());});
    async function device(){
        const m=await page.evaluate(async()=>({width:innerWidth,height:innerHeight,touch:navigator.maxTouchPoints,coarse:matchMedia('(pointer:coarse)').matches,mobile:(await import('/scripts/RossAscends-mods.js')).isMobile()}));
        assert.equal(m.width,390);assert.equal(m.height,844);assert.ok(m.touch>0&&m.coarse&&m.mobile,JSON.stringify(m));return m;
    }
    async function list(){if(!await drawer.isVisible())await nav.tap();await page.locator('#rm_button_characters').tap();}
    async function pick(){await list();await page.locator('.character_select').filter({hasText:name}).tap();await rows.filter({hasText:hello}).waitFor();
        if(await drawer.isVisible())await nav.tap();await drawer.waitFor({state:'hidden'});}
    async function visible(target){await rows.filter({hasText:target.at(-1)}).waitFor();assert.deepEqual((await rows.allInnerTexts()).map(x=>x.trim()),target);}
    async function send(text,target){await box.tap();await box.fill('/send '+text);await box.press('Enter');await visible(target);
        await page.waitForFunction(()=>!document.querySelector('#form_sheld').classList.contains('isExecutingCommandsFromChatInput')&&document.querySelector('#send_textarea').value==='');}
    async function saved(target){for(let i=0;i<100;i++){const files=(await fs.readdir(dir)).filter(f=>f.endsWith('.jsonl'));assert.equal(files.length,1);
        const raw=await fs.readFile(path.join(dir,files[0])),messages=raw.toString().trimEnd().split('\n').map(JSON.parse).filter(x=>typeof x.mes==='string');
        if(messages.length===target.length){assert.deepEqual(messages.map(x=>x.mes),target);assert.deepEqual(messages.map(x=>x.is_user),target.map((_,i)=>i!==0));return {file:files[0],hash:createHash('sha256').update(raw).digest('hex'),messages};}
        await delay(100);}assert.fail('mobile chat did not reach disk');}
    await boot('stock');const stock=await device();await settings.tap();const enter=page.locator('#send_on_enter');assert.equal(await enter.inputValue(),'0');const [prefs]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/settings/save'&&r.request().postDataJSON()?.power_user?.send_on_enter===1,{timeout:20000}),enter.selectOption('1')]);assert.equal(prefs.status(),200);await prefs.finished();await settings.tap();await enter.waitFor({state:'hidden'});
    await list();await page.locator('#rm_button_create').tap();await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(hello);
    const [r]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').tap()]);assert.equal(r.status(),200);
    await pick();await visible([hello]);await send(first,[hello,first]);const a=await saved([hello,first]);notes.push({phase:'stock-created',device:stock,file:a.file,hash:a.hash,texts:a.messages.map(x=>x.mes)});
    const setting=JSON.parse(await fs.readFile(path.join(user,'settings.json'),'utf8')).power_user.send_on_enter;assert.equal(setting,1);await stop();await boot('go');const go=await device();await pick();await visible([hello,first]);assert.deepEqual(await saved([hello,first]),a);
    await send(second,[hello,first,second]);const b=await saved([hello,first,second]);assert.equal(a.file,b.file);assert.deepEqual(b.messages.slice(0,-1),a.messages);assert.notEqual(a.hash,b.hash);notes.push({phase:'go-continued',device:go,file:b.file,hash:b.hash,texts:b.messages.map(x=>x.mes)});
    await stop();await boot('stock');const returned=await device();await pick();await visible([hello,first,second]);assert.deepEqual(await saved([hello,first,second]),b);assert.deepEqual(generation,[]);notes.push({phase:'stock-reopened',device:returned,file:b.file,hash:b.hash,generation});await stop();return notes;
}
