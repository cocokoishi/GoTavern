// One normal avatar replacement using the character editor and its crop dialog.
// Assert thumbnail pixels (not filename alone), conversation continuity, and unaffected sibling.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
export async function checkCharacterAvatarRefresh({page,origin,openList,boot,stop,data}){
    const name='Tea Portrait',sibling='Tea Neighbor',hello='Bienvenue au thé.',line='Carnet de printemps.';
    const root=path.join(data,'default-user'),notes=[],sha=b=>createHash('sha256').update(b).digest('hex');
    const cards=n=>path.join(root,'characters',n+'.png'),chatDir=path.join(root,'chats',name);
    async function image(color){return Buffer.from(await page.evaluate(color=>{const c=document.createElement('canvas');c.width=96;c.height=144;const ctx=c.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,96,144);return c.toDataURL('image/png').split(',')[1];},color),'base64');}
    async function uploaded(png){
        await page.locator('#add_avatar_button').setInputFiles({name:'portrait.png',mimeType:'image/png',buffer:png});
        const dlg=page.locator('dialog[open]').filter({hasText:'Set the crop position'});await dlg.locator('.cropper-crop-box').waitFor();await dlg.locator('.popup-button-ok').click();await dlg.waitFor({state:'hidden'});
    }
    async function create(n,color){
        await openList();await page.locator('#rm_button_create').click();await page.locator('#character_name_pole').fill(n);await page.locator('#firstmessage_textarea').fill(hello);
        const [r]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(r.status(),200);await r.finished();await openList();await page.locator('.character_select').filter({hasText:n}).click();await page.locator('#rm_button_selected_ch').filter({hasText:n}).click();const png=await image(color);const [edit]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/characters/edit'),uploaded(png)]);assert.equal(edit.status(),200);await edit.finished();
    }
    async function pick(){await openList();await page.locator('.character_select').filter({hasText:name}).click();await page.locator('#chat .mes_text').filter({hasText:hello}).waitFor();}
    async function chat(){return (await page.locator('#chat .mes_text').allInnerTexts()).map(x=>x.trim());}
    async function chatFile(){const files=(await fs.readdir(chatDir)).filter(f=>f.endsWith('.jsonl'));assert.equal(files.length,1);return {name:files[0],sha256:sha(await fs.readFile(path.join(chatDir,files[0])))};}
    async function thumbs(n){
        await openList();const img=page.locator('.character_select').filter({hasText:n}).locator('.avatar img').first();
        await img.waitFor();return await img.evaluate(async el=>{await el.decode();const c=document.createElement('canvas');c.width=c.height=1;const ctx=c.getContext('2d');ctx.drawImage(el,0,0,1,1);return {rgb:[...ctx.getImageData(0,0,1,1).data].slice(0,3),url:new URL(el.currentSrc).pathname};});
    }
    function color(s,c){assert.equal(s.url,'/thumbnail');s.rgb.forEach((v,i)=>assert.ok(Math.abs(v-c[i])<=8,JSON.stringify({observed:s.rgb,expected:c})));}
    const red=[211,34,51],green=[32,190,60],blue=[44,70,201];
    await boot('stock');await create(sibling,'#2c46c9');await create(name,'#d32233');await pick();
    const input=page.locator('#send_textarea');await input.fill('/send '+line);await input.press('Enter');await page.locator('#chat .mes_text').filter({hasText:line}).waitFor();
    assert.deepEqual(await chat(),[hello,line]);const initial=await thumbs(name),neighbor=await thumbs(sibling);color(initial,red);color(neighbor,blue);
    const first=sha(await fs.readFile(cards(name))),other=sha(await fs.readFile(cards(sibling)));const saved=await chatFile();
    notes.push({phase:'stock-created',initial,neighbor,first,other,saved});
    await stop();await boot('go');await pick();assert.deepEqual(await chat(),[hello,line]);color(await thumbs(name),red);await pick();
    await page.locator('#rm_button_selected_ch').filter({hasText:name}).click();
    const png=await image('#20be3c');const [edit]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/characters/edit'),uploaded(png)]);assert.equal(edit.status(),200);await edit.finished();
    async function verify(phase){
        await pick();assert.deepEqual(await chat(),[hello,line]);const seen=await thumbs(name),sib=await thumbs(sibling);color(seen,green);color(sib,blue);
        const current=sha(await fs.readFile(cards(name)));assert.notEqual(current,first);assert.equal(sha(await fs.readFile(cards(sibling))),other);assert.deepEqual(await chatFile(),saved);
        notes.push({phase,current,seen,sib,chat:saved});return current;
    }
    const changed=await verify('go-replaced');await stop();await boot('stock');assert.equal(await verify('stock-handback'),changed);await stop();return notes;
}
