// Offline UI scenario for the shared stock → Go → stock Chromium runner.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
export async function runBrowserTheme({page,boot,stop,data,origin,reports}) {
    const original='月下の喫茶 · Café', second='雨あがり · 朝';
    const root=path.join(data,'default-user');
    const select=page.locator('#themes');
    const saved=[]; const onSave=req=>{if(req.url()===origin+'/api/themes/save' && req.method()==='POST')saved.push(req.postDataJSON().name);};
    page.on('request', onSave);
    const theme=(name,blur)=>({name,blur_strength:blur,font_scale:1.05});
    async function open(){
        if(!await select.isVisible()) await page.locator('#user-settings-button > .drawer-toggle').click();
        await select.waitFor({state:'visible'});
    }
    async function importFile(value){
        const chooser=page.waitForEvent('filechooser');
        await page.locator('#ui_preset_import_button').click();
        await (await chooser).setFiles({name:value.name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
        await page.waitForFunction(()=>document.querySelector('#ui_preset_import_file')?.value==='');
    }
    async function importFresh(value){
        const done=page.waitForResponse(r=>r.url()===origin+'/api/themes/save'&&r.request().method()==='POST');
        await importFile(value);
        assert.equal((await done).status(),200);
        await select.locator('option').filter({hasText:value.name}).waitFor({state:'attached'});
    }
    async function selectPersisted(name){
        await select.selectOption({label:name});
        for(let i=0;i<80;i++){
            if(JSON.parse(await fs.readFile(path.join(root,'settings.json'),'utf8')).power_user.theme===name) return;
            await sleep(150);
        }
        assert.fail('Theme selection was not persisted: '+name);
    }
    async function snapshot(label,name){
        const bytes=await fs.readFile(path.join(root,'themes',name+'.json'));
        const parsed=JSON.parse(bytes);
        assert.equal(parsed.name,name); assert.equal(parsed.blur_strength,name===original?3:8);assert.equal(parsed.font_scale,1.05);
        const selected=await select.inputValue();
        assert.equal(JSON.parse(await fs.readFile(path.join(root,'settings.json'),'utf8')).power_user.theme,selected);
        const options=await select.locator('option').evaluateAll((list,n)=>list.filter(o=>o.value===n).length,name);
        assert.equal(options,1);
        const sha=createHash('sha256').update(bytes).digest('hex');
        reports.push({label,selected,name,options,blur:parsed.blur_strength,sha256:sha});
        return sha;
    }
    try {
        await boot('stock'); await open(); await importFresh(theme(original,3)); await selectPersisted(original);
        const first=await snapshot('stock-import-and-select',original); await stop();
        await boot('go'); await open(); assert.equal(await select.inputValue(),original); assert.equal(await snapshot('go-reopened',original),first);
        const before=saved.length;
        await importFile(theme(original,15));
        await page.getByText('Error: Theme with that name already exists',{exact:true}).waitFor({state:'visible'});
        assert.equal(saved.length,before); assert.equal(await snapshot('go-duplicate-refused',original),first);
        await importFresh(theme(second,8));await selectPersisted(second);
        const secondHash=await snapshot('go-new-selection',second); await stop();
        await boot('stock');await open();assert.equal(await select.inputValue(),second);
        assert.equal(await snapshot('stock-reopened-second',second),secondHash);assert.equal(await snapshot('stock-retained-first',original),first);
        assert.deepEqual(saved,[original,second]); await stop();
    } finally {page.off('request',onSave);}
}
