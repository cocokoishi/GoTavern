// Synthetic inert quick replies on two chats. Select sets from chat scope, never execute replies.
import assert from 'node:assert/strict';
import {openQuickReplyEditor} from './browser-extension-drawer.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
export async function checkQuickReplyChatLink({page,origin,openList,boot,stop,data}){
    const name='Cahiers QR',hello='Bonjour.',markers=['Carnet du matin.','Carnet du soir.'],sets=['Feuilles 春','Feuilles 秋'],labels=['Bouton printemps','Bouton automne'];
    const user=path.join(data,'default-user'),dir=path.join(user,'chats',name),notes=[],generation=[];
    const rows=page.locator('#chat .mes_text'),links=page.locator('#qr--chat-setList .qr--item'),sha=b=>createHash('sha256').update(b).digest('hex');
    await page.route(origin+'/api/extensions/discover',async route=>{const r=await route.fetch({maxRedirects:0});assert.equal(r.status(),200);const only=(await r.json()).filter(e=>e.type==='system'&&e.name==='quick-reply');assert.equal(only.length,1);await route.fulfill({json:only});});
    page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/generate'))generation.push(r.method());});
    const qr=()=>openQuickReplyEditor(page);
    async function makeSet(i){
        await page.locator('#qr--set-new').click();const d=page.locator('dialog[open]').filter({hasText:'Create a new Quick Reply Set'});await d.locator('textarea.popup-input').fill(sets[i]);await d.locator('.popup-button-ok').click();
        await page.waitForFunction(n=>document.querySelector('#qr--set')?.value===n,sets[i]);const row=page.locator('#qr--set-qrList .qr--set-item');assert.equal(await row.count(),1);await row.locator('.qr--set-itemLabel').fill(labels[i]);await row.locator('.qr--set-itemMessage').fill(markers[i]);
    }
    async function definitions(){const hashes=[];for(const [i,n] of sets.entries()){let ok=false;for(let j=0;j<100;j++){try{const bytes=await fs.readFile(path.join(user,'QuickReplies',n+'.json'));const set=JSON.parse(bytes);if(set?.qrList?.length===1&&set.qrList[0].label===labels[i]&&set.qrList[0].message===markers[i]){hashes.push(sha(bytes));ok=true;break;}}catch(e){if(e.code!=='ENOENT')throw e;}await delay(100);}assert.ok(ok,n);}return hashes;}
    async function pick(){await openList();await page.locator('.character_select').filter({hasText:name}).click();await rows.filter({hasText:hello}).waitFor();}
    async function visible(i){await rows.filter({hasText:markers[i]}).waitFor();assert.deepEqual((await rows.allInnerTexts()).map(x=>x.trim()),[hello,markers[i]]);}
    async function send(i){const box=page.locator('#send_textarea');await box.fill('/send '+markers[i]);await box.press('Enter');await visible(i);}
    async function menu(id){await page.locator('#options_button').click();await page.locator(id).click();}
    async function choose(i){await menu('#option_select_chat');const list=page.locator('#select_chat_div .select_chat_block');await list.filter({hasText:markers[i]}).waitFor();assert.equal(await list.count(),2);await list.filter({hasText:markers[i]}).click();await page.locator('#shadow_select_chat_popup').waitFor({state:'hidden'});await visible(i);}
    async function select(i,add=false){await qr();if(add){assert.equal(await links.count(),0);await page.locator('#qr--chat-setListAdd').click();}await links.locator('.qr--set').selectOption(sets[i]);}
    async function linked(i){
        await qr();assert.equal(await links.count(),1);assert.equal(await links.locator('.qr--set').inputValue(),sets[i]);const bar=page.locator('#qr--bar .qr--button-label');
        await bar.filter({hasText:labels[i]}).waitFor();assert.equal(await bar.filter({hasText:labels[1-i]}).count(),0);
        const global=await page.locator('#qr--global-setList select').evaluateAll(rs=>rs.map(r=>r.value));for(const n of sets)assert.ok(!global.includes(n));
    }
    async function disk(i,s){
        for(let j=0;j<100;j++){for(const file of (await fs.readdir(dir)).filter(f=>f.endsWith('.jsonl'))){const bytes=await fs.readFile(path.join(dir,file)),rec=bytes.toString().trimEnd().split('\n').map(JSON.parse),messages=rec.filter(x=>typeof x.mes==='string');
            if(messages.at(-1)?.mes!==markers[i])continue;const links=rec[0]?.chat_metadata?.quickReply?.setList;if(links?.length!==1||links[0].set!==sets[s])continue;assert.deepEqual(links,[{set:sets[s],isVisible:true}]);assert.deepEqual(messages.map(x=>x.mes),[hello,markers[i]]);return {file,hash:sha(bytes),messageHash:sha(JSON.stringify(messages)),links};
        }await delay(100);}assert.fail('missing per-chat link '+i+'/'+s);
    }
    await boot('stock');await qr();await page.locator('#qr--isEnabled').setChecked(true);await makeSet(0);await makeSet(1);const files=await definitions();
    // Reopen immediately, while a closing drawer can still report a visible
    // editor. Check real pointer actionability without adding a link yet.
    await page.locator('#extensions-settings-button > .drawer-toggle').click();
    await page.locator('#rm_extensions_block.closedDrawer').waitFor({state:'attached'});
    await qr();
    await page.locator('#rm_extensions_block.openDrawer #qr--chat-setListAdd').click({trial:true});
    await openList();await page.locator('#rm_button_create').click();await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(hello);
    const [r]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(r.status(),200);await pick();await send(0);await select(0,true);await linked(0);const sibling=await disk(0,0);
    await menu('#option_start_new_chat');await page.locator('dialog[open]').filter({hasText:'Start new chat?'}).locator('.popup-button-ok').click();await page.waitForFunction(()=>document.querySelectorAll('#chat .mes_text').length===1);await send(1);await select(1,true);await linked(1);const before=await disk(1,1);assert.notEqual(before.file,sibling.file);notes.push({phase:'stock-independent',sibling,before,files});
    await stop();await boot('go');await pick();await visible(1);await linked(1);await select(0);await linked(0);const interim=await disk(1,0);assert.equal(interim.file,before.file);assert.notEqual(interim.hash,before.hash);assert.deepEqual(await disk(0,0),sibling);notes.push({phase:'go-selected-other',interim});
    await select(1);await linked(1);const restored=await disk(1,1);assert.equal(restored.messageHash,before.messageHash);assert.deepEqual(await definitions(),files);notes.push({phase:'go-restored',restored});
    await stop();await boot('stock');await pick();await visible(1);await linked(1);assert.deepEqual(await disk(1,1),restored);await choose(0);await linked(0);assert.deepEqual(await disk(0,0),sibling);assert.deepEqual(await definitions(),files);assert.deepEqual(generation,[]);notes.push({phase:'stock-reopened-both',restored,sibling,generation});await stop();return notes;
}
