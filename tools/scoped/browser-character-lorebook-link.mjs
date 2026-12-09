// In-place character primary-lorebook switching via the native link dialog.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
export async function checkCharacterLorebookLink({page,origin,openList,boot,stop,data,source}){
    const {read}=await import(pathToFileURL(path.join(source,'src/character-card-parser.js')));
    const name='Bibliothécaire',hello='Bienvenue.',reply='Gardez ces deux livres.',books=['Herbier 春','Herbier 秋'],entries=['La menthe printanière.','Les feuilles rouges.'];
    const user=path.join(data,'default-user'),card=path.join(user,'characters',name+'.png'),chatDir=path.join(user,'chats',name),notes=[],generation=[];
    const rows=page.locator('#chat .mes_text'),drawer=page.locator('#WorldInfo'),sha=b=>createHash('sha256').update(b).digest('hex');
    page.on('request',req=>{if(new URL(req.url()).pathname.endsWith('/generate'))generation.push(req.method());});
    async function book(i){
        if(!await drawer.isVisible())await page.locator('#WIDrawerIcon').click();await drawer.locator('#world_create_button').click();
        const d=page.locator('dialog[open]').filter({hasText:'Enter a name for the new file'});await d.locator('textarea.popup-input').fill(books[i]);await d.locator('.popup-button-ok').click();
        await page.waitForFunction(n=>document.querySelector('#world_editor_select')?.selectedOptions[0]?.text===n,books[i]);await drawer.locator('#world_popup_new').click();
        const item=drawer.locator('.world_entry'),field=item.locator('textarea[name=content]');await item.waitFor();
        if(!await field.isVisible())await item.locator('.inline-drawer-toggle').first().click();
        const [r]=await Promise.all([page.waitForResponse(r=>{if(r.url()!==origin+'/api/worldinfo/edit')return false;const b=r.request().postDataJSON();return b.name===books[i]&&Object.values(b.data.entries).some(e=>e.content===entries[i]);}),field.fill(entries[i])]);
        assert.equal(r.status(),200);await r.finished();
    }
    async function showCharacter(){await openList();await page.locator('.character_select').filter({hasText:name}).click();await rows.filter({hasText:hello}).waitFor();}
    async function shown(){await rows.filter({hasText:reply}).waitFor();assert.deepEqual((await rows.allInnerTexts()).map(s=>s.trim()),[hello,reply]);}
    async function dialog(){
        await page.locator('#rm_button_selected_ch').filter({hasText:name}).click();
        await page.locator('#world_button').click({modifiers:['Shift']});const d=page.locator('dialog[open]').filter({has:page.locator('.character_world_info_selector')});
        assert.equal(await d.locator('.character_name').innerText(),name);await d.locator('.character_extra_world_info_selector.select2-hidden-accessible').waitFor({state:'attached'});return d;
    }
    async function link(previous,next){
        const d=await dialog(),sel=d.locator('.character_world_info_selector');assert.equal((await sel.locator('option:checked').innerText()).trim(),previous||'--- None ---');
        if(next!==undefined){
            const [r]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/characters/edit'&&r.request().method()==='POST'),sel.selectOption(next?{label:next}:{value:''})]);assert.equal(r.status(),200);await r.finished();
        }await d.locator('.popup-button-ok').click();await d.waitFor({state:'hidden'});
    }
    async function snap(expected){
        let cardBytes,world;
        for(let i=0;i<100;i++){cardBytes=await fs.readFile(card);const meta=JSON.parse(read(cardBytes)).data;assert.equal(meta.name,name);world=meta.extensions?.world??'';if(world===expected)break;await delay(75);}assert.equal(world,expected);
        const bookHashes=[];for(const [i,b] of books.entries()){const raw=await fs.readFile(path.join(user,'worlds',b+'.json'));assert.deepEqual(Object.values(JSON.parse(raw).entries).map(e=>e.content),[entries[i]]);bookHashes.push(sha(raw));}
        const files=(await fs.readdir(chatDir)).filter(n=>n.endsWith('.jsonl'));assert.equal(files.length,1);const bytes=await fs.readFile(path.join(chatDir,files[0]));
        assert.deepEqual(bytes.toString().trimEnd().split('\n').map(JSON.parse).filter(x=>typeof x.mes==='string').map(x=>x.mes),[hello,reply]);
        return {world,cardHash:sha(cardBytes),bookHashes,chat:files[0],chatHash:sha(bytes)};
    }
    await boot('stock');await book(0);await book(1);await page.locator('#WIDrawerIcon').click();await openList();await page.locator('#rm_button_create').click();await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(hello);
    const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(created.status(),200);
    await showCharacter();const box=page.locator('#send_textarea');await box.fill('/send '+reply);await box.press('Enter');await shown();await link('',books[0]);const initial=await snap(books[0]);notes.push({phase:'stock-bound',...initial});
    await stop();await boot('go');await showCharacter();await shown();await link(books[0],'');const removed=await snap('');notes.push({phase:'go-unlinked',...removed});
    await showCharacter();await link('',books[1]);const changed=await snap(books[1]);notes.push({phase:'go-bound-other',...changed});
    await stop();await boot('stock');await showCharacter();await shown();await link(books[1],undefined);const restored=await snap(books[1]);assert.deepEqual(restored,changed);
    for(const n of [removed,changed,restored]){assert.deepEqual(n.bookHashes,initial.bookHashes);assert.equal(n.chatHash,initial.chatHash);assert.equal(n.chat,initial.chat);}assert.deepEqual(generation,[]);notes.push({phase:'stock-reopened',...restored,generation});await stop();return notes;
}
