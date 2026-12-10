// Exercise message attachments from both writers and open each from its own chat row.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
export async function checkChatTextAttachmentHandoff({page,origin,openList,boot,stop}){
    const name='Notes de voyage',greeting='Carnet ouvert.',cases=[
        {message:'First notebook',file:'Thé du matin.txt',text:'Premier jour.\n早安，茶。\n'},
        {message:'Second notebook',file:'旅のメモ.txt',text:'Deuxième jour.\nまた明日。\n'},
    ],phases=[],generations=[];
    const sha=b=>createHash('sha256').update(b).digest('hex');
    page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/generate'))generations.push(r.method());});
    const row=i=>page.locator('#chat .mes').filter({has:page.locator('.mes_text',{hasText:cases[i].message})});
    async function pick(){
        await openList();await page.locator('.character_select').filter({hasText:name}).click();
        await page.locator('#chat .mes_text').filter({hasText:greeting}).waitFor();
    }
    async function attach(i){
        const c=cases[i],box=page.locator('#send_textarea');await box.fill('/send '+c.message);await box.press('Enter');
        const r=row(i);await r.waitFor();await r.hover();
        if(!await r.locator('.mes_embed').isVisible())await r.locator('.extraMesButtonsHint').click();
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),r.locator('.mes_embed').click()]);
        const saved=page.waitForResponse(v=>v.url()===origin+'/api/chats/save'&&v.request().postData()?.includes(c.file));
        await chooser.setFiles({name:c.file,mimeType:'text/plain',buffer:Buffer.from(c.text)});
        assert.equal((await saved).status(),200);
    }
    async function read(i){
        const r=row(i),c=cases[i];assert.equal(await r.count(),1);
        await r.locator('.mes_file_name').filter({hasText:c.file}).waitFor();assert.deepEqual(await r.locator('.mes_file_name').allTextContents(),[c.file]);
        const [response]=await Promise.all([page.waitForResponse(v=>v.url().startsWith(origin+'/user/files/')&&v.request().method()==='GET'),r.locator('.mes_file_open').click()]);
        assert.equal(response.status(),200);const bytes=await response.body();assert.deepEqual(bytes,Buffer.from(c.text));
        const dialog=page.locator('dialog[open]').filter({has:page.locator('.file_modal')});
        assert.equal(await dialog.locator('code.txt').textContent(),c.text);await dialog.locator('.popup-button-ok').click();await dialog.waitFor({state:'hidden'});
        return {message:c.message,name:c.file,sha256:sha(bytes),bytes:bytes.length};
    }
    await boot('stock');await openList();await page.locator('#rm_button_create').click();await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(greeting);
    const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(created.status(),200);
    await pick();await attach(0);const first=await read(0);phases.push({phase:'stock-attached',first});await stop();
    await boot('go');await pick();assert.deepEqual(await read(0),first);await attach(1);
    const second=await read(1);assert.deepEqual(await read(0),first);assert.notEqual(first.sha256,second.sha256);phases.push({phase:'go-read-and-attached',first,second});await stop();
    await boot('stock');await pick();assert.deepEqual(await read(0),first);assert.deepEqual(await read(1),second);
    assert.equal(await page.locator('#chat .mes_file_name').count(),2);assert.deepEqual(generations,[]);phases.push({phase:'stock-opened-both',first,second});await stop();return phases;
}
