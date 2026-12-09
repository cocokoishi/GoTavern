import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkSettingsSnapshotHandoff({page,origin,boot,stop,data}) {
    const user=path.join(data,'default-user'), file=path.join(user,'settings.json');
    const digest=b=>createHash('sha256').update(b).digest('hex');
    const slider=page.locator('#font_scale'), panel=page.locator('#user-settings-button > .drawer-toggle');
    const dialog=page.locator('dialog[open]');
    const api=(route,timeout=20000)=>page.waitForResponse(r=>r.url()===origin+'/api/settings/'+route&&r.request().method()==='POST',{timeout});
    const scale=raw=>JSON.parse(raw).power_user?.font_scale;
    const snapshot=name=>fs.readFile(path.join(user,'backups',name));
    const trace=[];
    async function openSettings(){
        if(!await slider.isVisible()) await panel.click();
        await slider.waitFor({state:'visible'});
    }
    async function verify(value){
        await openSettings();
        await page.waitForFunction(value=>Number(document.querySelector('#font_scale')?.value)===value,value);
        assert.equal(scale(await fs.readFile(file)),value);
        const effective=await page.evaluate(()=>Number(getComputedStyle(document.documentElement).getPropertyValue('--fontScale')));
        assert.equal(effective,value);
    }
    async function modify(wanted){
        await openSettings();
        assert.notEqual(Number(await slider.inputValue()),wanted);
        const saved=api('save');
        await slider.focus();
        await page.keyboard.press('Home');
        for(let i=0;i<Math.round((wanted-0.5)*100);i++) await page.keyboard.press('ArrowRight');
        assert.equal(Number(await slider.inputValue()),wanted);
        await slider.dispatchEvent('mouseup');
        assert.ok((await saved).ok());
        for(let i=0;i<120;i++){
            if(scale(await fs.readFile(file))===wanted)return;
            await sleep(80);
        }
        assert.equal(scale(await fs.readFile(file)),wanted,'debounced edit must reach the settings file');
    }
    async function manager(){
        await openSettings();
        await page.locator('#account_button').click();
        const [list]=await Promise.all([api('get-snapshots'),page.locator('dialog[open] .userSettingsSnapshotsButton').click()]);
        assert.ok(list.ok());
        await dialog.locator('.makeSnapshotButton').waitFor({state:'visible'});
        const expected=(await list.json()).map(x=>x.name);
        await page.waitForFunction(n=>document.querySelectorAll('dialog[open] .snapshotList .snapshotName').length===n,expected.length);
        return expected;
    }
    function row(name){return dialog.locator('.snapshotList .snapshot').filter({has:page.locator('.snapshotName').getByText(name,{exact:true})});}
    async function capture(wanted){
        const before=new Set(await manager());
        const [made,listed]=await Promise.all([api('make-snapshot'),api('get-snapshots'),dialog.locator('.makeSnapshotButton').click()]);
        assert.ok(made.ok()&&listed.ok());
        const added=(await listed.json()).map(x=>x.name).filter(name=>!before.has(name));
        assert.equal(added.length,1);const [name]=added;assert.match(name,/^[^/\\]+\.json$/);
        await page.getByText(name,{exact:true}).waitFor({state:'visible'});
        const bytes=await snapshot(name);assert.equal(scale(bytes),wanted);
        return {name,digest:digest(bytes),wanted};
    }
    async function preview(record){
        const r=row(record.name);await r.waitFor({state:'visible'});
        const [loaded]=await Promise.all([api('load-snapshot'),r.locator('.inline-drawer-toggle').click()]);
        assert.ok(loaded.ok());
        await page.waitForFunction(name=>Array.from(document.querySelectorAll('dialog[open] .snapshotList .snapshot')).some(
            e=>e.querySelector('.snapshotName')?.textContent===name&&e.querySelector('.snapshotContent')?.value),record.name);
        assert.equal(scale(await r.locator('.snapshotContent').inputValue()),record.wanted);
    }
    async function restore(record,modified){
        await manager();await preview(record);
        const button=row(record.name).locator('.snapshotRestoreButton');
        const confirmation=dialog.filter({hasText:`Are you sure you want to restore the settings from "${record.name}"?`});
        const confirm=confirmation.getByRole('button',{name:'Restore',exact:true});
        const cancel=confirmation.getByRole('button',{name:'Cancel',exact:true});
        const before=digest(await fs.readFile(file));
        let writes=0,navigations=0;
        const onRequest=r=>{if(r.url()===origin+'/api/settings/restore-snapshot'&&r.method()==='POST')writes++;};
        const onNavigation=frame=>{if(frame===page.mainFrame())navigations++;};
        page.on('request',onRequest);page.on('framenavigated',onNavigation);
        try{
            await button.click();
            await cancel.waitFor({state:'visible'});
            await cancel.click();
            await cancel.waitFor({state:'hidden'});
            // Opening the confirmation again proves that the original manager
            // and selected row are still usable after the cancelled operation.
            await button.click();await confirm.waitFor({state:'visible'});
            assert.equal(writes,0,'cancelling emitted a restore request');
            assert.equal(navigations,0,'cancelling reloaded the page');
            const current=await fs.readFile(file);
            assert.equal(digest(current),before,'cancelling changed settings on disk');
            assert.equal(scale(current),modified);
            assert.equal(digest(await snapshot(record.name)),record.digest);
        }finally{
            page.off('request',onRequest);page.off('framenavigated',onNavigation);
        }
        const [res,load]=await Promise.all([api('restore-snapshot'),api('get'),page.waitForNavigation({waitUntil:'domcontentloaded',timeout:20000}),confirm.click()]);
        assert.ok(res.ok()&&load.ok());
        assert.deepEqual(res.request().postDataJSON(),{name:record.name});
        await verify(record.wanted);
        assert.equal(digest(await snapshot(record.name)),record.digest);
    }
    await boot('stock');await modify(1.18);const first=await capture(1.18);await stop();
    await boot('go');await verify(1.18);await modify(0.76);await restore(first,0.76);
    trace.push({writer:'stock',restorer:'go',changed:0.76,cancelPreserved:true,...first});
    await modify(1.31);const second=await capture(1.31);assert.notEqual(second.name,first.name);await stop();
    await boot('stock');await verify(1.31);await modify(0.89);await restore(second,0.89);
    trace.push({writer:'go',restorer:'stock',changed:0.89,cancelPreserved:true,...second});
    assert.equal(digest(await snapshot(first.name)),first.digest);await stop();
    await boot('go');await verify(1.31);
    assert.equal(digest(await snapshot(second.name)),second.digest);await stop();
    return trace;
}
