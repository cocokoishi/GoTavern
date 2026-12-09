// Export an edited live appearance, not merely the originally imported preset.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkLiveThemeExport({page,origin,data,boot,stop}) {
    const name='月灯 · Café', sibling='Rain Desk', variable='--offline-theme-marker';
    const css=':root { --offline-theme-marker: lunar-tea; }';
    const folder=path.join(data,'default-user'), preset=n=>fs.readFile(path.join(folder,'themes',n+'.json'));
    const settings=()=>fs.readFile(path.join(folder,'settings.json'),'utf8').then(JSON.parse).then(x=>x.power_user);
    const select=page.locator('#themes'),slider=page.locator('#font_scale'), records=[];
    const post=()=>page.waitForResponse(r=>r.url()===origin+'/api/themes/save'&&r.request().method()==='POST');
    const hash=b=>createHash('sha256').update(b).digest('hex');
    async function open(){if(!await select.isVisible()) await page.locator('#user-settings-button > .drawer-toggle').click();await select.waitFor({state:'visible'});}
    async function upload(obj){
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('#ui_preset_import_button').click()]);
        const [saved]=await Promise.all([post(),chooser.setFiles({name:obj.name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))})]);
        assert.equal(saved.status(),200);
        await page.waitForFunction(n=>Array.from(document.querySelector('#themes')?.options??[]).some(o=>o.value===n),obj.name);
    }
    function check(obj,scale){assert.equal(obj.name,name);assert.equal(obj.font_scale,scale);assert.equal(obj.custom_css,css);}
    async function checkLive(wanted){
        assert.equal(await select.inputValue(),name);
        await page.waitForFunction(({wanted,variable})=>Number(document.querySelector('#font_scale')?.value)===wanted &&
            Number(getComputedStyle(document.documentElement).getPropertyValue('--fontScale'))===wanted &&
            getComputedStyle(document.documentElement).getPropertyValue(variable).trim()==='lunar-tea',{wanted,variable});
        for(let i=0;i<100;i++){const s=await settings();if(s.font_scale===wanted&&s.theme===name&&s.custom_css===css)return;await sleep(80);}
        assert.fail('Live appearance was not persisted in settings');
    }
    async function edit(wanted){
        await slider.focus();await page.keyboard.press('Home');
        for(let i=0;i<Math.round((wanted-0.5)*100);i++)await page.keyboard.press('ArrowRight');
        await slider.dispatchEvent('mouseup');await checkLive(wanted);
    }
    let siblingBytes;
    async function download(kind,wanted){
        const [response,d]=await Promise.all([post(),page.waitForEvent('download'),page.locator('#ui_preset_export_button').click()]);
        assert.equal(response.status(),200);const posted=response.request().postDataJSON();check(posted,wanted);
        assert.equal(d.suggestedFilename(),name+'.json');assert.equal(await d.failure(),null);
        const bytes=await fs.readFile(await d.path());
        // The pinned frontend promises pretty JSON with four-space indentation and no trailing newline.
        assert.deepEqual(bytes,Buffer.from(JSON.stringify(posted,null,4)));
        assert.deepEqual(JSON.parse(await preset(name)),posted);
        assert.deepEqual(await preset(sibling),siblingBytes);
        assert.equal(await select.inputValue(),name);await d.delete();
        records.push({kind,name,scale:wanted,filename:d.suggestedFilename(),bytes:bytes.length,sha256:hash(bytes)});
    }
    await boot('stock');await open();
    await upload({name:sibling,font_scale:0.88});siblingBytes=await preset(sibling);
    await upload({name,font_scale:1.07,custom_css:css});await select.selectOption(name);await checkLive(1.07);
    await edit(1.23);check(JSON.parse(await preset(name)),1.07);
    await download('stock-edited',1.23);await stop();
    await boot('go');await open();await checkLive(1.23);await download('go-reopened',1.23);
    assert.equal(records[1].sha256,records[0].sha256);
    await edit(0.91);check(JSON.parse(await preset(name)),1.23);
    await download('go-edited',0.91);assert.notEqual(records[1].sha256,records[2].sha256);await stop();
    await boot('stock');await open();await checkLive(0.91);await download('stock-reopened',0.91);
    assert.equal(records[3].sha256,records[2].sha256);await stop();
    return records;
}
