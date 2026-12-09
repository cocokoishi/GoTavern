import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

// Ordinary UI and a disposable book, without generation, remote services, or plugins.
export async function runBrowserWorldInfo({page, boot, stop, data, origin, reports}) {
    const book='茶室手帳・Lore QA', filename=path.join(data,'default-user','worlds',book+'.json');
    const first={comment:'春の茶会 🍵',content:'雨后品茶。\nCafé au jardin.',key:['春茶','tea room']};
    const next={comment:'秋の茶会 🍂',content:'二煎は少し長め。\nCafe\u0301 sous la pluie.',key:['秋茶','roasted tea']};
    const drawer=page.locator('#WorldInfo');
    const entry=drawer.locator('#world_popup_entries_list .world_entry');
    async function showDrawer(){
        if(!await drawer.isVisible())await page.locator('#WIDrawerIcon').click();
        await drawer.locator('#world_create_button').waitFor({state:'visible'});
    }
    async function selectBook(){
        await showDrawer();
        await drawer.locator('#select2-world_editor_select-container').click();
        await page.locator('.select2-results__option').getByText(book,{exact:true}).or(page.locator('.select2-results__option').filter({hasText:book})).first().click();
        await entry.waitFor({state:'visible'});
    }
    async function fields(){
        const content=entry.locator('textarea[name=content]');
        if(!await content.isVisible())await entry.locator('.inline-drawer-toggle').first().click();
        await content.waitFor({state:'visible'});
        const keys=entry.locator('.keyprimary textarea[name=key]');
        if(!await keys.isVisible())await entry.locator('.keyprimary .switch_input_type_icon').click();
        await keys.waitFor({state:'visible'});
        return {comment:entry.locator('textarea[name=comment]'),content,key:keys};
    }
    async function readForm(expect){
        const form=await fields();
        assert.equal(await form.comment.inputValue(),expect.comment);
        assert.equal(await form.content.inputValue(),expect.content);
        assert.deepEqual((await form.key.inputValue()).split(',').map(t=>t.trim()),expect.key);
    }
    async function edit(expect){
        const form=await fields();
        const save=page.waitForResponse(r=>{
            if(r.url()!==origin+'/api/worldinfo/edit'||r.request().method()!=='POST')return false;
            const b=r.request().postDataJSON(), es=Object.values(b?.data?.entries||{});
            return b?.name===book&&es.length===1&&es[0].content===expect.content&&es[0].comment===expect.comment&&JSON.stringify(es[0].key)===JSON.stringify(expect.key);
        },{timeout:20000});
        await Promise.all([save.then(async r=>{assert.equal(r.status(),200);await r.finished();}),(async()=>{
            await form.comment.fill(expect.comment);
            await form.key.fill(expect.key.join(', '));await form.key.press('Tab');
            await form.content.fill(expect.content);await form.content.press('Tab');
        })()]);
        await readForm(expect);
    }
    async function capture(label,expect){
        let bytes,record;
        for(let i=0;i<100;i++){
            bytes=await fs.readFile(filename);
            const es=Object.values(JSON.parse(bytes).entries);
            if(es.length===1&&es[0].content===expect.content){record=es[0];break;}
            await delay(50);
        }
        assert.ok(record);assert.equal(record.uid,0);
        assert.deepEqual({comment:record.comment,content:record.content,key:record.key},expect);
        reports.push({label,book,uid:record.uid,...expect,sha256:createHash('sha256').update(bytes).digest('hex')});
        return record;
    }
    await boot('stock');await showDrawer();await drawer.locator('#world_create_button').click();
    const dialog=page.locator('dialog[open]').filter({hasText:'Enter a name for the new file'});
    await dialog.locator('textarea,input:not([type=hidden])').first().fill(book);
    await dialog.locator('.popup-button-ok').click();
    await page.waitForFunction(n=>document.querySelector('#world_editor_select')?.selectedOptions[0]?.text===n,book);
    await drawer.locator('#world_popup_new').click();
    await edit(first);const initial=await capture('stock-create',first);await stop();
    await boot('go');await selectBook();await readForm(first);await edit(next);
    const edited=await capture('go-edit',next);
    // The existing UID and non-edited entry attributes survive the Go save.
    for (const prop of Object.keys(initial)) if(!['comment','content','key'].includes(prop)) assert.deepEqual(edited[prop],initial[prop],prop);
    await stop();
    await boot('stock');await selectBook();await readForm(next);await capture('stock-reopen',next);await stop();
    assert.equal(reports.at(-2).sha256,reports.at(-1).sha256);
}
