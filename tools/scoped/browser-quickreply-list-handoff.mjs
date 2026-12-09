// Stock's bundled Quick Reply editor only. The two entries are inert plain text;
// we edit and inspect them, but never click a reply or contact a model.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
export async function checkQuickReplyListHandoff({page,boot,stop,data,origin}){
    const setName='茶室便签 QA',fixed={label:'早茶 · 固定',message:'窗边有茶。'},before={label:'晚茶 · 初稿',message:'茉莉茶。'},after={label:'晚茶 · 修订',message:'茉莉茶，第二泡。'};
    const user=path.join(data,'default-user'),file=path.join(user,'QuickReplies',setName+'.json'),settings=path.join(user,'settings.json');
    const links=page.locator('#qr--global-setList .qr--item'), editor=page.locator('#qr--set'), rows=page.locator('#qr--set-qrList .qr--set-item');
    const enabled=page.locator('#qr--isEnabled');
    const phases=[];
    async function open(){
        await page.locator('#qr--settings').waitFor({state:'attached'});
        if(!await page.locator('#qr--settings .inline-drawer-header').isVisible())await page.locator('#extensions-settings-button > .drawer-toggle').click();
        if(!await editor.isVisible())await page.locator('#qr--settings .inline-drawer-header').click();
        await editor.waitFor();
    }
    async function fill(i,entry){
        await rows.nth(i).locator('.qr--set-itemLabel').fill(entry.label);
        await rows.nth(i).locator('.qr--set-itemMessage').fill(entry.message);
    }
    async function readRows(){
        return rows.evaluateAll(rs=>rs.map(r=>({label:r.querySelector('.qr--set-itemLabel').value,message:r.querySelector('.qr--set-itemMessage').value})));
    }
    async function chosenLink(){
        for(const link of await links.all())if(await link.locator('select').inputValue()===setName)return link;
        assert.fail('global quick reply set no longer linked');
    }
    async function verify(stage,second,shown){
        assert.equal(await editor.inputValue(),setName);assert.equal(await enabled.isChecked(),true);
        const items=await readRows();assert.deepEqual(items,[fixed,second]);
        const toggle=(await chosenLink()).locator('.qr--visible input');assert.equal(await toggle.isChecked(),shown);
        for(const entry of [fixed,second]){
            const label=page.locator('#qr--bar .qr--button-label').filter({hasText:entry.label});
            await label.waitFor({state:shown?'visible':'detached'});assert.equal(await label.count(),Number(shown));
        }
        if(second===after)assert.equal(await page.locator('#qr--bar .qr--button-label').filter({hasText:before.label}).count(),0);
        let bytes,record,link,config;
        for(let i=0;i<120;i++){
            try{bytes=await fs.readFile(file);record=JSON.parse(bytes);config=JSON.parse(await fs.readFile(settings,'utf8')).extension_settings?.quickReplyV2;link=config?.config?.setList.filter(x=>x.set===setName);}
            catch(e){if(e.code!=='ENOENT')throw e;}
            if(record?.qrList?.[1]?.message===second.message&&link?.length===1&&link[0].isVisible===shown&&config.isEnabled)break;
            await sleep(100);
        }
        assert.equal(record.version,2);assert.equal(record.name,setName);
        assert.deepEqual(record.qrList.map(({label,message})=>({label,message})),items);
        assert.deepEqual(link,[{set:setName,isVisible:shown}]);assert.equal(config.isEnabled,true);
        const ids=record.qrList.map(r=>r.id);assert.equal(new Set(ids).size,2);
        phases.push({stage,shown,items,ids,sha256:createHash('sha256').update(bytes).digest('hex')});
    }
    // Only expose the bundled Quick Reply module to this scenario, not other optional plugins.
    await page.route(origin+'/api/extensions/discover',async route=>{
        const source=await route.fetch({maxRedirects:0});
        assert.equal(source.status(),200);
        const sets=(await source.json()).filter(s=>s.name==='quick-reply'&&s.type==='system');
        assert.equal(sets.length,1);await route.fulfill({json:sets});
    });
    await boot('stock');await open();await enabled.setChecked(true);
    await page.locator('#qr--set-new').click();
    const popup=page.locator('dialog[open]').filter({hasText:'Create a new Quick Reply Set'});
    await popup.locator('textarea,input:not([type=hidden])').first().fill(setName);await popup.locator('.popup-button-ok').click();
    await page.waitForFunction(n=>document.querySelector('#qr--set')?.value===n,setName);
    await page.locator('#qr--set-add').click();await rows.nth(1).waitFor();await fill(0,fixed);await fill(1,before);
    await page.locator('#qr--global-setListAdd').click();await links.last().locator('.qr--set').selectOption(setName);
    await verify('stock-created-and-enabled',before,true);await stop();
    await boot('go');await open();await editor.selectOption(setName);await verify('go-reopened',before,true);
    // Observe the real stale row before editing. A title-only check could let its old message survive.
    const beforeEdit=await readRows();
    assert.throws(()=>assert.deepEqual(beforeEdit,[fixed,{...after,label:before.label}]),assert.AssertionError);
    await fill(1,after);await (await chosenLink()).locator('.qr--visible input').setChecked(false);await verify('go-edited-and-hid',after,false);await stop();
    await boot('stock');await open();await editor.selectOption(setName);await verify('stock-reopened-hidden',after,false);
    const hiddenToggle=(await chosenLink()).locator('.qr--visible input');
    const actualVisible=await hiddenToggle.isChecked();
    assert.throws(()=>assert.equal(actualVisible,true),assert.AssertionError);
    await (await chosenLink()).locator('.qr--visible input').setChecked(true);await verify('stock-shows-edited-replies',after,true);await stop();
    assert.equal(phases[0].sha256,phases[1].sha256);assert.equal(phases[2].sha256,phases[3].sha256);assert.equal(phases[3].sha256,phases[4].sha256);
    for(const p of phases)assert.deepEqual(p.ids,phases[0].ids);return phases;
}
