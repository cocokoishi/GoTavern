// Stock creates two real character conversations. Go renames the active one through
// the history dialog; stock reopens it from the persisted card with no picker help.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkHistoryActiveRename({page, origin, openList, boot, stop, data}) {
    const name='Café History', greeting='两本日记。', other='La journée ancienne', target='Le thé de ce soir', renamed='Été 春茶';
    const folder=path.join(data,'default-user','chats',name);
    const rows=page.locator('#chat .mes_text'), choices=page.locator('#select_chat_div .select_chat_block');
    const notes=[], sha=b=>createHash('sha256').update(b).digest('hex');
    const pick=async()=>{await openList();await page.locator('.character_select').filter({hasText:name}).click();};
    const menu=async id=>{await page.locator('#options_button').click();await page.locator(id).click();};
    async function visible(...messages) {
        await rows.filter({hasText:messages.at(-1)}).last().waitFor();
        assert.deepEqual((await rows.allInnerTexts()).map(x=>x.trim()),messages);
    }
    async function send(text) {
        const input=page.locator('#send_textarea');await input.fill('/send '+text);await input.press('Enter');await visible(greeting,text);
    }
    async function disk(){
        const files=[];
        for(const file of (await fs.readdir(folder)).filter(x=>x.endsWith('.jsonl')).sort()){
            const raw=await fs.readFile(path.join(folder,file));
            files.push({file,sha256:sha(raw),messages:raw.toString().trimEnd().split('\n').map(JSON.parse).filter(x=>typeof x.mes==='string').map(x=>x.mes)});
        }
        return files;
    }
    async function ready(text){
        for(let i=0;i<100;i++){const f=(await disk().catch(e=>{if(e.code!=='ENOENT')throw e;return [];})).find(f=>f.messages.includes(text));if(f)return f;await delay(100);}
        assert.fail('missing saved chat '+text);
    }
    async function history(){await menu('#option_select_chat');await choices.filter({hasText:target}).waitFor();assert.equal(await choices.count(),2);}
    async function choose(marker){await choices.filter({hasText:marker}).click();await page.locator('#shadow_select_chat_popup').waitFor({state:'hidden'});await visible(greeting,marker);}
    await boot('stock');await openList();await page.locator('#rm_button_create').click();
    await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(greeting);
    const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(created.status(),200);
    await pick();await visible(greeting);await send(other);const sibling=await ready(other);
    await menu('#option_start_new_chat');await page.locator('dialog[open]').filter({hasText:'Start new chat?'}).locator('.popup-button-ok').click();
    await page.waitForFunction(()=>document.querySelectorAll('#chat .mes_text').length===1);
    await visible(greeting);await send(target);const before=await ready(target);assert.notEqual(before.file,sibling.file);assert.notEqual(before.sha256,sibling.sha256);
    notes.push({phase:'stock-created',before,sibling});
    await stop();await boot('go');await pick();await visible(greeting,target);await history();
    const row=choices.filter({hasText:target});const wrapper=row;
    await wrapper.locator('.renameChatButton').click();const dialog=page.locator('dialog[open]').filter({has:page.locator('.popup-input')});
    const input=dialog.locator('.popup-input');assert.equal(await input.inputValue(),before.file.slice(0,-6));await input.fill(renamed);
    const [response]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/chats/rename'),dialog.locator('.popup-button-ok').click()]);
    assert.equal(response.status(),200);assert.equal((await response.json()).error,undefined);
    await choices.filter({hasText:renamed}).waitFor();assert.equal(await choices.count(),2);
    const after={...before,file:renamed+'.jsonl'};
    async function preserved(){const files=await disk();assert.deepEqual(files,[after,sibling].sort((a,b)=>a.file<b.file?-1:1));return files;}
    notes.push({phase:'go-renamed',files:await preserved()});
    await stop();await boot('stock');await pick();await visible(greeting,target);await history();
    assert.equal(await choices.filter({hasText:target}).locator('.select_chat_block_filename').innerText(),renamed);
    await choose(other);await history();await choose(target);notes.push({phase:'stock-reopened-and-switched',files:await preserved()});await stop();return notes;
}
