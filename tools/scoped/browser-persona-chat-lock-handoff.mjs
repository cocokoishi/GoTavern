// A synthetic user's two conversations with the same character. Never contact a provider.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function checkPersonaChatLockHandoff({page,origin,openList,boot,stop,data}) {
    const character='Tea Archivist', hello='Good afternoon.', x='Blue notebook.', y='Green notebook.';
    const a='Mina 春', b='Noa 夏', phases=[], generation=[];
    const rows=page.locator('#chat .mes_text'), cards=page.locator('#user_avatar_block .avatar-container');
    const card=n=>cards.filter({has:page.getByText(n,{exact:true})});
    const toggle=page.locator('#persona-management-button .drawer-toggle'), create=page.locator('#create_dummy_persona');
    const dir=path.join(data,'default-user','chats',character);
    page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/generate'))generation.push(r.method());});
    async function panel(show){if(await create.isVisible()!==show)await toggle.click();await create.waitFor({state:show?'visible':'hidden'});}
    async function add(n){
        await create.click();const dialog=page.locator('dialog[open]').filter({hasText:'Enter a name for this persona:'});
        await dialog.locator('.popup-input').fill(n);await dialog.locator('.popup-button-ok').click();await card(n).waitFor();
        return await card(n).getAttribute('data-avatar-id');
    }
    async function active(n){await page.waitForFunction(v=>document.querySelector('#your_name')?.textContent===v,n);}
    async function pick(){await openList();await page.locator('.character_select').filter({hasText:character}).click();await rows.filter({hasText:hello}).waitFor();}
    async function menu(id){await page.locator('#options_button').click();await page.locator(id).click();}
    async function send(marker){const box=page.locator('#send_textarea');await box.fill('/send '+marker);await box.press('Enter');await rows.filter({hasText:marker}).waitFor();}
    async function choose(marker){await menu('#option_select_chat');const list=page.locator('#select_chat_div .select_chat_block');
        await list.filter({hasText:marker}).waitFor();assert.equal(await list.count(),2);await list.filter({hasText:marker}).click();
        await page.locator('#shadow_select_chat_popup').waitFor({state:'hidden'});await rows.filter({hasText:marker}).waitFor();}
    async function saved(marker,id){
        for(let i=0;i<100;i++){for(const f of (await fs.readdir(dir)).filter(f=>f.endsWith('.jsonl'))){
            const records=(await fs.readFile(path.join(dir,f),'utf8')).trimEnd().split('\n').map(JSON.parse);
            if(records.at(-1)?.mes!==marker||records[0].chat_metadata?.persona!==id)continue;
            assert.deepEqual(records.slice(1).map(r=>r.mes),[hello,marker]);return {file:f,id:id??null,marker};
        }await delay(100);}assert.fail('missing persisted persona state for '+marker);
    }
    await boot('stock');await openList();await page.locator('#rm_button_create').click();await page.locator('#character_name_pole').fill(character);await page.locator('#firstmessage_textarea').fill(hello);
    const [response]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(response.status(),200);
    await pick();await send(x);await panel(true);const aid=await add(a),bid=await add(b);assert.ok(aid&&bid&&aid!==bid);
    await card(a).click();await active(a);await page.locator('#lock_persona_default').click();await cards.filter({hasText:a}).and(page.locator('.default_persona')).waitFor();
    await card(b).click();await active(b);await page.locator('#lock_user_name').click();const locked=await saved(x,bid);await panel(false);
    await menu('#option_start_new_chat');await page.locator('dialog[open]').filter({hasText:'Start new chat?'}).locator('.popup-button-ok').click();
    await page.waitForFunction(()=>document.querySelectorAll('#chat .mes_text').length===1);await active(a);await send(y);const sibling=await saved(y,undefined);assert.notEqual(sibling.file,locked.file);
    phases.push({stage:'stock-created',locked,sibling});await stop();await boot('go');await pick();await rows.filter({hasText:y}).waitFor();await active(a);
    await choose(x);await active(b);await panel(true);await card(b).and(page.locator('.locked_to_chat')).waitFor();await page.locator('#lock_user_name').click();
    const unlocked=await saved(x,undefined);assert.equal(unlocked.file,locked.file);await panel(false);await choose(y);await active(a);assert.deepEqual(await saved(y,undefined),sibling);
    phases.push({stage:'go-unlocked-first',unlocked,sibling});await stop();await boot('stock');await pick();await active(a);await choose(x);await active(a);
    assert.deepEqual(await saved(x,undefined),unlocked);await choose(y);await active(a);assert.deepEqual(await saved(y,undefined),sibling);assert.deepEqual(generation,[]);
    phases.push({stage:'stock-reopened',unlocked,sibling,generation});await stop();return phases;
}
