// Move the actual conversation panel with the mouse and save two named MovingUI presets.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
export async function checkMovingLayoutPreset({page,origin,boot,stop,data}){
    const names=['Table gauche 春','Table droite 秋'],user=path.join(data,'default-user'),notes=[];
    const chooser=page.locator('#movingUIPresets'),mode=page.locator('#movingUImode'),toggle=page.locator('#user-settings-button .drawer-toggle').first(),handle=page.locator('#sheldheader'),generation=[];
    page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/generate'))generation.push(r.method());});
    async function settings(){if(!await mode.isVisible())await toggle.click();await mode.waitFor();}
    async function canvas(){if(await mode.isVisible())await toggle.click();await mode.waitFor({state:'hidden'});await handle.waitFor();}
    async function geometry(){return page.locator('#sheld').evaluate(e=>{const {x,y}=e.getBoundingClientRect();return {left:x,top:y};});}
    async function drag(dx){await canvas();const before=await geometry(),b=await handle.boundingBox();assert.ok(b);const x=b.x+b.width/2,y=b.y+b.height/2;
        await handle.hover();await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y,{steps:12});await page.mouse.up();const after=await geometry();
        assert.ok(Math.sign(dx)*(after.left-before.left)>30,JSON.stringify({before,after,dx}));return after;}
    async function save(name){await settings();await page.locator('#movingui-preset-save-button').click();const d=page.locator('dialog[open]').filter({hasText:'Enter a name for the MovingUI Preset:'});await d.locator('textarea.popup-input').fill(name);
        const [r]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/moving-ui/save'&&r.request().postDataJSON().name===name),d.locator('.popup-button-ok').click()]);assert.equal(r.status(),200);await r.finished();}
    async function file(name){const bytes=await fs.readFile(path.join(user,'movingUI',name+'.json')),v=JSON.parse(bytes);assert.equal(v.name,name);const pos=v.movingUIState.sheld;assert.ok(Number.isFinite(pos.left)&&Number.isFinite(pos.top));return {name,hash:createHash('sha256').update(bytes).digest('hex'),pos:{left:pos.left,top:pos.top}};}
    async function applied(layout){
        await settings();assert.equal(await chooser.inputValue(),layout.name);assert.equal(await mode.isChecked(),true);
        const match=p=>p&&Math.abs(layout.pos.left-p.left)<=1&&Math.abs(layout.pos.top-p.top)<=1;
        for(let i=0;i<120;i++){const p=JSON.parse(await fs.readFile(path.join(user,'settings.json'),'utf8')).power_user;const actual=await geometry();
            if(p.movingUI&&p.movingUIPreset===layout.name&&match(p.movingUIState?.sheld)&&match(actual))return actual;await delay(100);}
        assert.fail('Selected layout not restored in DOM and settings: '+JSON.stringify({layout,actual:await geometry()}));
    }
    await boot('stock');await settings();await mode.setChecked(true);const left=await drag(-87);await save(names[0]);const A=await file(names[0]);assert.ok(Math.abs(left.left-A.pos.left)<=1);await applied(A);
    const right=await drag(173);await save(names[1]);const B=await file(names[1]);assert.ok(Math.abs(right.left-B.pos.left)<=1);assert.ok(B.pos.left-A.pos.left>80);await applied(B);notes.push({phase:'stock-dragged-and-saved-both',A,B});
    await stop();await boot('go');const initial=await applied(B);await chooser.selectOption({label:A.name});const switched=await applied(A);assert.deepEqual(await file(A.name),A);assert.deepEqual(await file(B.name),B);notes.push({phase:'go-switched-to-left',initial,switched});
    await stop();await boot('stock');const restored=await applied(A);await chooser.selectOption({label:B.name});const control=await applied(B);assert.deepEqual(await file(A.name),A);assert.deepEqual(await file(B.name),B);assert.deepEqual(generation,[]);notes.push({phase:'stock-restored-and-switched-back',restored,control,generation});await stop();return notes;
}
