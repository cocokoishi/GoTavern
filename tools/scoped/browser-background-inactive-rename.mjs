// One normal operation: rename an *inactive* uploaded background in both backends.
// Chromium drives all mutations; the two unrelated PNGs have different dimensions and bytes.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkBackgroundInactiveRename({page,boot,stop,data,origin}){
    const selected='Tea Room.png', old='Window Accent.png', middle='窗边 春.png', final='窗边 秋.png';
    const active=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAFElEQVR4nGPUSa5igAEmBiSAwgEAJpsBDxpYDy8AAAAASUVORK5CYII=','base64');
    const accent=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQWHUJAAKiAaVF7u1IAAAAAElFTkSuQmCC','base64');
    const hash=b=>createHash('sha256').update(b).digest('hex');
    const user=path.join(data,'default-user'), folder=path.join(user,'backgrounds'), settings=path.join(user,'settings.json');
    const fit=page.locator('#background_fitting'), menu='#bg_menu_content',tile=name=>page.locator(menu+' .bg_example[bgfile="'+name+'"]');
    const results=[];
    async function open(){
        if(!await fit.isVisible())await page.locator('#backgrounds-drawer-toggle').click();
        await fit.waitFor();await page.locator(menu+' .bg_example[bgfile]').first().waitFor();
    }
    async function upload(name,buffer){
        const chooser=page.waitForEvent('filechooser');await page.locator('#add_background_button_top').click();
        const wait=page.waitForResponse(r=>r.url()===origin+'/api/backgrounds/upload'&&r.request().method()==='POST');
        await (await chooser).setFiles({name,mimeType:'image/png',buffer});
        const r=await wait;assert.equal(r.status(),200);assert.equal(await r.text(),name);await tile(name).waitFor();
    }
    async function rename(from,to){
        const t=tile(from);await t.scrollIntoViewIfNeeded();await t.hover();await t.locator('.jg-edit').click();
        const pop=page.locator('dialog[open]').filter({hasText:'Enter new background name:'});
        const input=pop.locator('textarea,input:not([type=hidden])').first();
        assert.equal(await input.inputValue(),from.slice(0,-4));await input.fill(to.slice(0,-4));
        const response=page.waitForResponse(r=>r.url()===origin+'/api/backgrounds/rename'&&r.request().method()==='POST');
        await pop.locator('.popup-button-ok').click();const r=await response;assert.equal(r.status(),200);
        assert.deepEqual(r.request().postDataJSON(),{old_bg:from,new_bg:to});
        await tile(to).waitFor();await tile(from).waitFor({state:'detached'});await assert.rejects(fs.stat(path.join(folder,from)),{code:'ENOENT'});
    }
    async function verify(stage,accentName){
        const selectedTile=page.locator(menu+' .selected-background');await selectedTile.waitFor();assert.equal(await selectedTile.count(),1);
        assert.equal(await selectedTile.getAttribute('bgfile'),selected);
        assert.equal(await fit.inputValue(),'contain');
        let stored;for(let i=0;i<100;i++){stored=JSON.parse(await fs.readFile(settings,'utf8')).background;if(stored?.name===selected&&stored?.fitting==='contain')break;await sleep(100);}
        assert.equal(stored.name,selected);assert.equal(stored.fitting,'contain');
        assert.deepEqual(await fs.readFile(path.join(folder,selected)),active);
        assert.deepEqual(await fs.readFile(path.join(folder,accentName)),accent);
        assert.equal(await tile(accentName).count(),1);
        const screen=await page.locator('#bg1').evaluate(async(el,other)=>{
            const css=getComputedStyle(el).backgroundImage;
            const src=new URL(JSON.parse(css.slice(4,-1)),location.href);
            if(src.origin!==location.origin)throw Error('nonlocal selected image');
            async function inspect(url){
                const r=await fetch(url,{cache:'no-store'});if(!r.ok)throw Error('unavailable background: '+r.status);
                const b=await r.blob(),obj=URL.createObjectURL(b);
                try{const image=new Image();image.src=obj;await image.decode();return {size:[image.naturalWidth,image.naturalHeight],hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await b.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('')};}
                finally{URL.revokeObjectURL(obj);}
            }
            return {path:decodeURIComponent(src.pathname),actual:await inspect(src),other:await inspect('/backgrounds/'+encodeURIComponent(other))};
        },accentName);
        assert.equal(screen.path,'/backgrounds/'+selected);
        assert.deepEqual(screen.actual,{size:[4,3],hash:hash(active)});
        assert.deepEqual(screen.other,{size:[1,1],hash:hash(accent)});
        // Real negative control: the inactive file is valid and fetchable but must NOT
        // satisfy the oracle for the selected image, even if an implementation keeps the label.
        assert.notDeepEqual(screen.other,screen.actual);
        results.push({stage,selected,accentName,fitting:stored.fitting,...screen});
    }
    await boot('stock');await open();await upload(selected,active);await upload(old,accent);
    await tile(selected).locator('.thumbnail-clipper').click();await fit.selectOption('contain');
    await verify('stock-pair',old);await rename(old,middle);await verify('stock-renamed-inactive',middle);await stop();
    await boot('go');await open();await verify('go-reopened',middle);await rename(middle,final);await verify('go-renamed-inactive',final);await stop();
    await boot('stock');await open();await verify('stock-reopened',final);
    for(const gone of [old,middle]){assert.equal(await tile(gone).count(),0);await assert.rejects(fs.stat(path.join(folder,gone)),{code:'ENOENT'});}
    await stop();return results;
}
