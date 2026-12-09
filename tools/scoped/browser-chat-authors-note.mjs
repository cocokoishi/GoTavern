// Native per-chat Author's Note panel and JSONL headers. Never request generation.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
export async function checkChatAuthorsNote({page,origin,openList,boot,stop,data}){
    const name='Tea Notebooks',hello='Deux cahiers.',blue='Carnet bleu.',green='Carnet vert.',notes=[],generation=[];
    const A={prompt:'Écrire au matin.',depth:3,position:2,interval:5},B={prompt:'夜里的茶馆。',depth:7,position:1,interval:2},C={prompt:'Après la pluie · 春茶',depth:4,position:0,interval:3};
    const dir=path.join(data,'default-user','chats',name),text=page.locator('#extension_floating_prompt'),depth=page.locator('#extension_floating_depth'),interval=page.locator('#extension_floating_interval'),radios='input[name="extension_floating_position"]';
    const rows=page.locator('#chat .mes_text'),sha=b=>createHash('sha256').update(b).digest('hex');
    page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/generate'))generation.push(r.method());});
    async function pick(){await openList();await page.locator('.character_select').filter({hasText:name}).click();await rows.filter({hasText:hello}).waitFor();}
    async function visible(marker){await rows.filter({hasText:marker}).waitFor();assert.deepEqual((await rows.allInnerTexts()).map(s=>s.trim()),[hello,marker]);}
    async function send(marker){const box=page.locator('#send_textarea');await box.fill('/send '+marker);await box.press('Enter');await visible(marker);}
    async function menu(id){await page.locator('#options_button').click();await page.locator(id).click();}
    async function choose(marker){await menu('#option_select_chat');const list=page.locator('#select_chat_div .select_chat_block');await list.filter({hasText:marker}).waitFor();assert.equal(await list.count(),2);await list.filter({hasText:marker}).click();await page.locator('#shadow_select_chat_popup').waitFor({state:'hidden'});await visible(marker);}
    async function panel(){await menu('#option_toggle_AN');await text.waitFor();}
    async function close(){await page.locator('#ANClose').click();await text.waitFor({state:'hidden'});}
    async function values(){return {prompt:await text.inputValue(),depth:Number(await depth.inputValue()),position:Number(await page.locator(radios+':checked').inputValue()),interval:Number(await interval.inputValue())};}
    async function write(v){await text.fill(v.prompt);await depth.fill(String(v.depth));await interval.fill(String(v.interval));await page.locator(radios+'[value="'+v.position+'"]').check();assert.deepEqual(await values(),v);}
    async function snapshot(marker,expected){
        for(let i=0;i<120;i++){for(const file of (await fs.readdir(dir)).filter(f=>f.endsWith('.jsonl'))){
            const bytes=await fs.readFile(path.join(dir,file)),records=bytes.toString().trimEnd().split('\n').map(JSON.parse);
            const messages=records.filter(x=>typeof x.mes==='string');if(messages.at(-1)?.mes!==marker)continue;
            const m=records[0].chat_metadata;
            if(m.note_prompt!==expected.prompt||m.note_depth!==expected.depth||m.note_position!==expected.position||m.note_interval!==expected.interval)continue;
            assert.deepEqual(messages.map(x=>x.mes),[hello,marker]);return {file,hash:sha(bytes),messageHash:sha(JSON.stringify(messages)),values:expected};
        }await delay(100);}assert.fail('expected saved per-chat note for '+marker);
    }
    await boot('stock');await openList();await page.locator('#rm_button_create').click();await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(hello);
    const [r]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(r.status(),200);
    await pick();await send(blue);await panel();await write(A);const blueBefore=await snapshot(blue,A);await close();
    await menu('#option_start_new_chat');await page.locator('dialog[open]').filter({hasText:'Start new chat?'}).locator('.popup-button-ok').click();await page.waitForFunction(()=>document.querySelectorAll('#chat .mes_text').length===1);
    await send(green);await panel();assert.notEqual((await values()).prompt,A.prompt);await write(B);const sibling=await snapshot(green,B);await close();assert.notEqual(sibling.file,blueBefore.file);notes.push({phase:'stock-created-two-notes',blueBefore,sibling});
    await stop();await boot('go');await pick();await visible(green);await panel();assert.deepEqual(await values(),B);await close();await choose(blue);await panel();assert.deepEqual(await values(),A);await write(C);const changed=await snapshot(blue,C);await close();
    assert.equal(changed.file,blueBefore.file);assert.notEqual(changed.hash,blueBefore.hash);assert.equal(changed.messageHash,blueBefore.messageHash);assert.deepEqual(await snapshot(green,B),sibling);notes.push({phase:'go-edited-only-first',changed,sibling});
    await stop();await boot('stock');await pick();await visible(blue);await panel();assert.deepEqual(await values(),C);await close();await choose(green);await panel();assert.deepEqual(await values(),B);await close();
    assert.deepEqual(await snapshot(green,B),sibling);assert.deepEqual(await snapshot(blue,C),changed);assert.deepEqual(generation,[]);notes.push({phase:'stock-reopened-both',changed,sibling,generation});await stop();return notes;
}
