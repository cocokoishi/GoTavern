// A normal 4 × 3 synthetic PNG is uploaded through the stock UI; Go reuses it in place.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
export async function checkBrowserBackground({page,boot,stop,data,origin}){
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAFElEQVR4nGPUSa5igAEmBiSAwgEAJpsBDxpYDy8AAAAASUVORK5CYII=','base64');
    const name='Afternoon Tea.png', phases=[];
    const panel=page.locator('#backgrounds-drawer-toggle'), tiles=page.locator('#bg_menu_content .bg_example[bgfile]');
    const fit=page.locator('#background_fitting');
    async function open(){
        const welcome=page.locator('dialog[open]').filter({hasText:'Before you get started, you must select a persona name.'});
        for(let i=0;i<450;i++){
            if(await welcome.isVisible()){
                await welcome.locator('input:not([type=hidden]),textarea').first().fill('Background Visitor');
                await welcome.locator('.popup-button-ok').click();await welcome.waitFor({state:'hidden'});
            }
            if(!await page.locator('dialog[open]').count()&&await panel.isVisible())break;
            await pause(160);
        }
        if(!await fit.isVisible())await panel.click();
        await tiles.first().waitFor({state:'attached'});
    }
    const settings=async()=>JSON.parse(await fs.readFile(path.join(data,'default-user','settings.json'),'utf8')).background;
    async function snapshot(label,file,fitting){
        let persisted;
        for(let i=0;i<90;i++){persisted=await settings();if(persisted?.name===file&&persisted?.fitting===fitting)break;await pause(150);}
        assert.equal(persisted.name,file);assert.equal(persisted.fitting,fitting);assert.equal(await fit.inputValue(),fitting);
        const selected=page.locator('#bg_menu_content .selected-background');
        assert.equal(await selected.count(),1);assert.equal(await selected.getAttribute('bgfile'),file);
        const rendered=await page.locator('#bg1').evaluate(async el=>{
            const css=getComputedStyle(el).backgroundImage;
            const url=new URL(JSON.parse(css.slice(4,-1)),location.href);
            if(url.origin!==location.origin)throw Error('expected local background');
            const img=new Image();img.src=url.href;await img.decode();
            return {path:decodeURIComponent(url.pathname),width:img.naturalWidth,height:img.naturalHeight,fitting:el.className};
        });
        assert.equal(rendered.path,'/backgrounds/'+file);assert.ok(rendered.width>0&&rendered.height>0);
        if(fitting!=='classic')assert.ok(rendered.fitting.split(/\s+/).includes(fitting));
        if(file===name){assert.equal(rendered.width,4);assert.equal(rendered.height,3);}
        assert.deepEqual(await fs.readFile(path.join(data,'default-user','backgrounds',name)),png);
        phases.push({label,file,fitting,width:rendered.width,height:rendered.height,pngSHA256:createHash('sha256').update(png).digest('hex')});
    }
    await boot('stock');await open();
    const before=await fit.inputValue();
    const chooser=page.waitForEvent('filechooser');await page.locator('#add_background_button_top').click();
    const uploaded=page.waitForResponse(r=>r.url()===origin+'/api/backgrounds/upload'&&r.request().method()==='POST');
    await (await chooser).setFiles({name,mimeType:'image/png',buffer:png});
    const res=await uploaded;assert.equal(res.status(),200);assert.equal(await res.text(),name);
    const image=page.locator('#bg_menu_content .bg_example[bgfile="Afternoon Tea.png"] .thumbnail-clipper');
    await image.click();await snapshot('stock-upload-and-select',name,before);await stop();
    await boot('go');await open();await snapshot('go-reopen',name,before);
    const other=tiles.filter({hasNotText:'Afternoon Tea'}).first();const otherName=await other.getAttribute('bgfile');
    assert.ok(otherName&&otherName!==name);await other.locator('.thumbnail-clipper').click();await snapshot('go-select-stock-image',otherName,before);
    await image.click();await fit.selectOption('contain');await snapshot('go-set-contain',name,'contain');await stop();
    await boot('stock');await open();await snapshot('stock-reopen-go-selection',name,'contain');await stop();
    return phases;
}
