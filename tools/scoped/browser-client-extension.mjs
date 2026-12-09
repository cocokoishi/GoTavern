// Ordinary trusted client asset fixture. No server plugin, updates, or provider access.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
export async function checkClientExtension({page,boot,stop,data,origin}){
    const slug='tea-room-badge', id='third-party/'+slug, base='/scripts/extensions/'+id+'/';
    const folder=path.join(data,'default-user','extensions',slug);
    const label='茶室 · Tea room', marker=page.locator('#tea-room-badge');
    const manifest={display_name:'Tea Room Badge',loading_order:10,requires:[],optional:[],js:'badge.js',css:'badge.css',author:'Synthetic QA',version:'1.0.0'};
    const files={'manifest.json':JSON.stringify(manifest)+'\n','badge.js':"const n=document.createElement('aside');n.id='tea-room-badge';n.textContent='茶室 · Tea room';document.body.appendChild(n);\n",'badge.css':'#tea-room-badge {position:fixed; bottom:2px; left:2px; z-index:1; pointer-events:none; color:rgb(12, 92, 113);}\n'};
    await fs.mkdir(folder,{recursive:true});
    for(const [k,v] of Object.entries(files))await fs.writeFile(path.join(folder,k),v,{flag:'wx'});
    const phases=[], seen=new Map();let phase='';
    const observe=r=>{if(r.url().startsWith(origin+base)){const f=new URL(r.url()).pathname.slice(base.length);seen.get(phase)?.push([f,r.status()]);}};
    page.on('response',observe);
    async function ready(){
        const welcome=page.locator('dialog[open]').filter({hasText:'Before you get started, you must select a persona name.'});
        for(let i=0;i<450;i++){
            if(await welcome.isVisible()){
                await welcome.locator('input:not([type=hidden]),textarea').first().fill('Extension Visitor');await welcome.locator('.popup-button-ok').click();await welcome.waitFor({state:'hidden'});
            }
            if(!await page.locator('dialog[open]').count()&&await page.locator('#send_textarea').isVisible())return;
            await pause(160);
        }
        assert.fail('application startup incomplete');
    }
    const disabled=async()=>JSON.parse(await fs.readFile(path.join(data,'default-user','settings.json'),'utf8')).extension_settings?.disabledExtensions??[];
    async function state(kind,enabled){
        phase=kind;seen.set(phase,[]);
        await boot(kind==='go'?'go':'stock');await ready();
        if(enabled){
            await marker.waitFor({state:'visible'});assert.equal(await marker.textContent(),label);
            await page.waitForFunction(()=>getComputedStyle(document.querySelector('#tea-room-badge')).color==='rgb(12, 92, 113)');
        }else assert.equal(await marker.count(),0);
        assert.equal((await disabled()).includes(id),!enabled);
        const traffic=seen.get(phase);
        assert.ok(traffic.some(([f,s])=>f==='manifest.json'&&s===200),JSON.stringify(traffic));
        for(const name of ['badge.js','badge.css'])assert.equal(traffic.some(([f,s])=>f===name&&s===200),enabled,JSON.stringify(traffic));
        for(const [k,v] of Object.entries(files))assert.equal(await fs.readFile(path.join(folder,k),'utf8'),v);
        phases.push({phase,enabled,loaded:[...new Set(traffic.filter(x=>x[1]===200).map(x=>x[0]))].sort(),manifestSHA256:createHash('sha256').update(files['manifest.json']).digest('hex')});
    }
    async function toggle(to){
        const manage=page.locator('#extensions_details');
        if(!await manage.isVisible())await page.locator('#extensions-settings-button > .drawer-toggle').click();
        await manage.click();
        const popup=page.locator('dialog[open]').filter({has:page.locator('.extensions_info')});
        const cb=popup.locator('.extension_toggle input[data-name="'+id+'"]');
        assert.equal(await cb.isChecked(),!to);await cb.click();assert.equal(await cb.isChecked(),to);
        await popup.locator('.popup-button-ok').click();
        for(let i=0;i<80;i++){if((await disabled()).includes(id)===!to)return;await pause(120);}
        assert.fail('extension activation not persisted');
    }
    try{
        await state('stock',true);await stop();
        await state('go',true);await toggle(false);await stop();
        await state('stock-disabled',false);await toggle(true);await stop();
        await state('stock-reenabled',true);await stop();
        return phases;
    }finally{page.off('response',observe);}
}
