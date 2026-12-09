// Ordinary persona editor only: one stable default ID, one independently named decoy.
// No inference, chat execution, imported persona bundles, or extensions.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
export async function checkPersonaDefaultRename({page,boot,stop,data}){
    const orig='Luna 春茶', fresh='Luna 秋茶', other='Sole 日茶';
    const desc='午后三点，窗边见。', otherDesc='午后四点，在门口。',title='记事员',otherTitle='来访者';
    const user=path.join(data,'default-user'), settingFile=path.join(user,'settings.json');
    const cards=page.locator('#user_avatar_block .avatar-container[data-avatar-id]');
    const card=name=>cards.filter({has:page.getByText(name,{exact:true})});
    const current=page.locator('#your_name'), field=page.locator('#persona_description');
    const observations=[];
    async function open(){if(!await page.locator('#create_dummy_persona').isVisible())await page.locator('#persona-management-button .drawer-toggle').click();await page.locator('#create_dummy_persona').waitFor();}
    async function create(name,title){
        await page.locator('#create_dummy_persona').click();
        const box=page.locator('dialog[open]').filter({hasText:'Enter a name for this persona:'});
        await box.locator('.popup-input').fill(name);await box.locator('#persona_title').fill(title);await box.locator('.popup-button-ok').click();
        await card(name).waitFor();const id=await card(name).getAttribute('data-avatar-id');
        assert.match(id,/^[0-9]+-[A-Za-z]+\.png$/);return id;
    }
    async function select(name){await card(name).click();await page.waitForFunction(n=>document.querySelector('#your_name')?.textContent===n,name);}
    async function readSettings(){return JSON.parse(await fs.readFile(settingFile,'utf8'));}
    async function photo(id){return createHash('sha256').update(await fs.readFile(path.join(user,'User Avatars',id))).digest('hex');}
    let focus,decoy,images;
    async function snapshot(stage,name,active=name){
        await page.waitForFunction(([n,a])=>document.querySelector('#user_avatar_block .avatar-container.default_persona .ch_name')?.textContent===n && document.querySelector('#your_name')?.textContent===a,[name,active]);
        const defaultCard=cards.and(page.locator('.default_persona'));
        assert.equal(await defaultCard.count(),1);assert.equal(await defaultCard.getAttribute('data-avatar-id'),focus);
        assert.equal(await card(other).getAttribute('data-avatar-id'),decoy);assert.notEqual(focus,decoy);
        assert.equal(await current.textContent(),active);assert.equal(await field.inputValue(),active===other?otherDesc:desc);
        assert.equal(await card(name).locator('.ch_additional_info').textContent(),title);
        assert.equal(await card(other).locator('.ch_additional_info').textContent(),otherTitle);
        let st;
        for(let i=0;i<100;i++){
            st=await readSettings();const p=st.power_user;
            if(st.username===active&&p.default_persona===focus&&p.personas[focus]===name&&p.persona_descriptions[focus]?.description===desc&&p.persona_descriptions[decoy]?.description===otherDesc)break;
            await sleep(100);
        }
        const p=st.power_user;
        assert.equal(st.username,active);assert.equal(p.default_persona,focus);
        assert.deepEqual([p.personas[focus],p.personas[decoy]],[name,other]);
        assert.deepEqual([p.persona_descriptions[focus].title,p.persona_descriptions[focus].description,p.persona_descriptions[decoy].title,p.persona_descriptions[decoy].description],[title,desc,otherTitle,otherDesc]);
        const avatars=await Promise.all([photo(focus),photo(decoy)]);images??=avatars;assert.deepEqual(avatars,images);
        if(name===fresh)assert.equal(await card(orig).count(),0);
        observations.push({stage,defaultId:focus,decoyId:decoy,name,current:active,title,description:desc,other,avatars});
    }
    await boot('stock');await open();focus=await create(orig,title);decoy=await create(other,otherTitle);
    await select(other);await field.fill(otherDesc);
    await select(orig);await field.fill(desc);await page.locator('#lock_persona_default').click();
    await snapshot('stock-created-two-and-locked-default',orig);await stop();
    await boot('go');await open();await snapshot('go-reopened-stock-default',orig);
    await page.locator('#persona_rename_button').click();const dialog=page.locator('dialog[open]').filter({hasText:'Enter a new name for this persona:'});
    assert.equal(await dialog.locator('.popup-input').inputValue(),orig);assert.equal(await dialog.locator('#persona_title').inputValue(),title);
    await dialog.locator('.popup-input').fill(fresh);await dialog.locator('.popup-button-ok').click();
    await snapshot('go-renamed-default',fresh);
    // A different real selection must not silently become the default.
    await select(other);await snapshot('go-selected-nondefault',fresh,other);
    await select(fresh);await snapshot('go-restored-selection',fresh);await stop();
    await boot('stock');await open();await snapshot('stock-restored-renamed-default',fresh);await stop();
    return observations;
}
