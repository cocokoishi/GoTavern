// Real stock → Go → stock. The downloaded preset is the saved preset, not unsaved controls.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export async function checkOpenAIPresetExport({page,boot,stop,data,origin,rejectCollision=false,control=null}) {
    const old='Summer tea', renamed='秋茶 · Export', sibling='Winter tea';
    const folder=path.join(data,'default-user','OpenAI Settings');
    const read=name=>fs.readFile(path.join(folder,name+'.json'));
    const hash=b=>createHash('sha256').update(b).digest('hex');
    const menu=page.locator('#settings_preset_openai'), temp=page.locator('#temp_counter_openai');
    async function open(){
        const api=page.locator('#main_api');
        if(await api.inputValue()!=='openai'){
            if(!await api.isVisible())await page.locator('#API-status-top').click();
            await api.selectOption('openai');await page.locator('#API-status-top').click();
        }
        if(!await menu.isVisible())await page.locator('#leftNavDrawerIcon').click();
        await menu.waitFor();
    }
    async function setTemp(n){await temp.fill(String(n));await temp.press('Tab');assert.equal(Number(await page.locator('#temp_openai').inputValue()),n);}
    const selected=name=>page.waitForFunction(n=>document.querySelector('#settings_preset_openai')?.selectedOptions[0]?.textContent===n,name);
    async function persisted(name){
        const file=path.join(data,'default-user','settings.json');
        for(let i=0;i<120;i++){
            if(JSON.parse(await fs.readFile(file)).oai_settings?.preset_settings_openai===name)return;
            await new Promise(done=>setTimeout(done,100));
        }
        assert.fail('Selected preset did not persist: '+name);
    }
    async function create(name,n){
        await setTemp(n);await page.locator('#new_oai_preset').click();
        const d=page.locator('dialog[open]').filter({hasText:'Preset name:'});
        await d.locator('.popup-input').fill(name);await d.locator('.popup-button-ok').click();
        await selected(name);assert.equal(JSON.parse(await read(name)).temperature,n);
    }
    async function checkNames(){
        const names=await page.evaluate(async()=>{
            const {getRequestHeaders}=await import('/script.js');
            const r=await fetch('/api/settings/get',{method:'POST',headers:getRequestHeaders(),body:'{}'});
            if(!r.ok)throw Error('settings/get returned '+r.status);
            return (await r.json()).openai_setting_names;
        });
        for(const list of [names,await menu.locator('option').allTextContents()]){
            assert.ok(Array.isArray(list));assert.equal(list.filter(n=>n===renamed).length,1);
            assert.equal(list.filter(n=>n===sibling).length,1);assert.ok(!list.includes(old));
        }
        await assert.rejects(read(old),{code:'ENOENT'});await selected(renamed);
    }
    async function downloadBytes(){
        await page.locator('#export_oai_preset').click();
        const firstDialog=page.locator('dialog[open]');
        await firstDialog.waitFor();
        if((await firstDialog.innerText()).includes('remove these fields before exporting')){
            await firstDialog.locator('.popup-button-cancel').click(); // No: retain synthetic defaults.
        }
        const d=page.locator('dialog[open]').filter({has:page.locator('#export_connection_data_yes')});
        await d.locator('#export_connection_data_yes').check();
        const [file]=await Promise.all([page.waitForEvent('download'), d.locator('.popup-button-ok').click()]);assert.equal(file.suggestedFilename(),renamed+'.json');
        const bytes=await fs.readFile(await file.path());const json=JSON.parse(bytes);
        assert.equal(bytes.toString(),JSON.stringify(json,null,4));
        return bytes;
    }
    async function download() {
        const bytes = await downloadBytes();
        assert.equal(JSON.parse(bytes).temperature, 0.41);
        return bytes;
    }
    async function rejectSameName(){
        const before=await read(old), dup='SÚMMER TEA';
        const dialog=page.locator('dialog[open]').filter({hasText:'Rename preset'});
        await page.locator('[data-preset-manager-rename="openai"]').click();
        await dialog.locator('.popup-input').fill(dup);
        await dialog.locator('.popup-button-ok').click();
        await page.getByText('Name not accepted, as it is the same as before (ignoring case and accents).',{exact:true}).waitFor();
        await selected(old);
        assert.deepEqual(await read(old),before);
        assert.deepEqual(await read(sibling),siblingBytes);
        await assert.rejects(read(dup),{code:'ENOENT'});
        assert.equal((await menu.locator('option').allTextContents()).filter(n=>n===old).length,1);
        return hash(before);
    }
    await boot('stock');await open();await create(sibling,0.73);await create(old,0.41);
    const siblingBytes=await read(sibling);await persisted(old);const stockRejectedSHA256=rejectCollision ? await rejectSameName() : undefined;await stop();
    const actor = control ?? 'go';
    await boot(actor);
    await open();
    await selected(old);
    const rejected = rejectCollision ? await rejectSameName() : undefined;
    assert.equal(rejected, stockRejectedSHA256);

    // preset-manager.js renames, writes the extension field, emits
    // PRESET_RENAMED and only then triggers #update_oai_preset. The old
    // file can already be absent while the selected preset is incomplete.
    const url = origin + '/api/presets/save';
    const isUpdate = request => {
        if (request.url() !== url || request.method() !== 'POST') return false;
        const { apiId, name, preset } = request.postDataJSON();
        return apiId === 'openai' && name === renamed && Object.hasOwn(preset, 'temperature');
    };
    const success = page.getByText('Preset updated', {exact: true});
    assert.equal(await success.count(), 0, 'stale update notification');
    const popup = page.locator('dialog[open]').filter({hasText: 'Rename preset'});
    await page.locator('[data-preset-manager-rename="openai"]').click();
    await popup.locator('.popup-input').fill(renamed);

    // The two control drives use separate, fresh trees. Hold only the final
    // write to demonstrate what the earlier selection and deletion checks saw.
    // Continue the original request unchanged and require the normal checks.
    const hold = Promise.withResolvers();
    let held = 0, early;
    const intercept = async route => {
        if (isUpdate(route.request())) {
            held++;
            await hold.promise;
        }
        await route.fallback();
    };
    if (control) await page.route(url, intercept);
    const deleted = page.waitForResponse(r => r.url() === origin + '/api/presets/delete'
        && r.request().postDataJSON()?.name === old);
    const update = page.waitForResponse(r => isUpdate(r.request()));
    try {
        const [request, deletion] = await Promise.all([
            page.waitForRequest(isUpdate), deleted, popup.locator('.popup-button-ok').click(),
        ]);
        assert.equal(deletion.status(), 200);
        assert.equal(request.postDataJSON().preset.temperature, 0.41, 'saved temperature sent by the page');
        await checkNames();
        if (control) {
            assert.equal(held, 1, 'final save held after delete');
            assert.equal(await success.count(), 0, 'UI must still be waiting for the save');
            const bytes = await downloadBytes();
            const incomplete = JSON.parse(bytes);
            const disk = JSON.parse(await read(renamed));
            assert.equal(Object.hasOwn(incomplete, 'temperature'), false, 'premature export lacks the saved temperature');
            assert.equal(Object.hasOwn(disk, 'temperature'), false, 'intermediate file lacks the saved temperature');
            early = { bytes: bytes.length, sha256: hash(bytes), fields: Object.keys(incomplete) };
            console.log('Before final save', actor, early);
        }
    } finally {
        hold.resolve();
    }
    const response = await update;
    assert.equal(response.status(), 200);
    assert.equal((await response.json()).name, renamed);
    // openai.js emits this only after installing the returned preset into
    // openai_settings. Export reads a clone of that in-memory entry.
    await success.waitFor({state: 'visible'});
    if (control) {
        await page.unroute(url, intercept);
        assert.equal(held, 1);
    }
    assert.equal(JSON.parse(await read(renamed)).temperature, 0.41, 'final save on disk');
    await setTemp(0.88);
    const first=await download(),saved=await read(renamed);
    assert.deepEqual(JSON.parse(first),JSON.parse(saved));assert.deepEqual(await read(sibling),siblingBytes);await persisted(renamed);await stop();
    await boot('stock');await open();await checkNames();const second=await download();
    assert.deepEqual(JSON.parse(second),JSON.parse(first));assert.deepEqual(await read(sibling),siblingBytes);assert.deepEqual(await read(renamed),saved);
    // In clean 1.19.1 an in-memory export and a reloaded export order the
    // "extensions" key differently. Preserve the independently observed stock
    // bytes for *each phase* instead of requiring an incorrect cross-phase hash.
    assert.deepEqual([hash(first),hash(second)],[
        'd72cafa99c6c29a3088001709880d7741e9b6b38c5974c4081b08a28ff0a621c',
        'e1d9a0d5fb6a701f3307516a6f937f7a84e760a9459743e01f0051cea8716b9d',
    ]);
    await stop();return [{renameActor:actor, finalSaveStatus:response.status(), updateVisible:true, early,
        caseAccentRejectionSHA256:rejected,filename:renamed+'.json',bytes:first.length,firstSHA256:hash(first),secondSHA256:hash(second),byteIdentical:first.equals(second),siblingSHA256:hash(siblingBytes),unsavedTemperature:0.88,savedTemperature:0.41,semanticallyIdenticalDownloads:2}];
}
