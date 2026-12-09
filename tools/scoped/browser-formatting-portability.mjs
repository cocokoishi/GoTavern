// Chromium, real file chooser + downloads, no model calls. Requires the scoped handoff runner.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
export async function runBrowserFormatting({page,boot,stop,data,reports}){
    const stockValue={value:'海沿いの喫茶店 · Café\n第二行 🐈',show:true};
    const goValue={value:'午後の手紙 · Thé\nまた明日。',show:false};
    const bundle=v=>Buffer.from(JSON.stringify({srw:v},null,4));
    const prefs=async()=>JSON.parse(await fs.readFile(path.join(data,'default-user','settings.json'),'utf8')).power_user;
    const userSettings=async()=>{const p=await prefs();return {value:p.user_prompt_bias,show:p.show_user_prompt_bias};};
    const control=page.locator('#start_reply_with'), show=page.locator('#chat-show-reply-prefix-checkbox');
    async function open(){
        const welcome=page.locator('dialog[open]').filter({hasText:'Before you get started, you must select a persona name.'});
        for(let i=0;i<400;i++){
            if(await welcome.isVisible()){
                await welcome.locator('input:not([type=hidden]),textarea').first().fill('Formatting Visitor');
                await welcome.locator('.popup-button-ok').click();await welcome.waitFor({state:'hidden'});
            }
            if(!await page.locator('dialog[open] .splash-screen').isVisible()&&!await page.locator('dialog[open]').count())break;
            await pause(150);
        }
        if(!await page.locator('#af_master_export').isVisible())await page.locator('#advanced-formatting-button > .drawer-toggle').click();}
    async function check(label,v,theme){
        for(let i=0;i<80;i++){const s=await userSettings();if(s.value===v.value&&s.show===v.show)break;await pause(150);}
        assert.deepEqual(await userSettings(),v);assert.equal((await prefs()).theme,theme);
        assert.equal(await control.inputValue(),v.value);assert.equal(await show.isChecked(),v.show);
        reports.push({label,...v,theme});
    }
    async function upload(bytes,confirm=true){
        const chooser=page.waitForEvent('filechooser');
        await page.locator('#af_master_import').click();await (await chooser).setFiles({name:'携帯用 · Formatting.json',mimeType:'application/json',buffer:bytes});
        const popup=page.locator('dialog[open]').filter({hasText:'Choose what to import'});
        await popup.waitFor();assert.deepEqual(await popup.locator('input:checked').evaluateAll(x=>x.map(n=>n.value)),['srw']);
        await popup.locator(confirm?'.popup-button-ok':'.popup-button-cancel').click();
        await popup.waitFor({state:'hidden'});
        await page.waitForFunction(()=>!document.querySelector('#af_master_import_file').value);
    }
    async function download(v){
        await page.locator('#af_master_export').click();
        const pop=page.locator('dialog[open]').filter({hasText:'Choose what to export'});
        const flags=pop.locator('input[type=checkbox]');await flags.first().waitFor();
        assert.equal(await pop.locator('input[value="srw"]').isChecked(),false);
        for(const flag of await flags.all())await flag.setChecked(await flag.getAttribute('value')==='srw');
        const next=page.waitForEvent('download');await pop.locator('.popup-button-ok').click();
        const dl=await next;assert.match(dl.suggestedFilename(),/^ST-formatting-\d{4}-\d{2}-\d{2}\.json$/);
        assert.equal(await dl.failure(),null);const bytes=await fs.readFile(await dl.path());assert.deepEqual(JSON.parse(bytes),{srw:v});
        reports.push({label:'selective-download',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
        return bytes;
    }
    await boot('stock');await open();const theme=(await prefs()).theme;
    await upload(bundle(stockValue));await check('stock-seeded',stockValue,theme);const stockFile=await download(stockValue);await stop();
    await boot('go');await open();await check('go-reopened',stockValue,theme);
    await upload(bundle(goValue),false);await check('go-cancelled',stockValue,theme);
    await upload(bundle(goValue));await check('go-edited',goValue,theme);const goFile=await download(goValue);
    await upload(stockFile);await check('go-restored-stock-download',stockValue,theme);await stop();
    await boot('stock');await open();await check('stock-reopened-restored',stockValue,theme);
    await upload(goFile);await check('stock-imported-go-download',goValue,theme);await stop();
}
