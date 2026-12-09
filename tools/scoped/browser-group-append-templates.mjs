import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

// Offline group metadata editing only; no message generation or external providers.
export async function checkGroupAppendTemplates({page,origin,openList,boot,stop,data}) {
    const a={name:'茶会・Templates',prefix:'前奏 {{char}}\n春の茶 🍵',suffix:'Cafe\u0301\n終幕。'};
    const b={name:'読書会・Templates',prefix:'書庫 A\n{{char}}',suffix:'\n余韻 🍂'};
    const siblingSuffix='閉館・別室\nAu revoir.';
    const mode=page.locator('#rm_group_generation_mode'),prefix=page.locator('#rm_group_generation_mode_join_prefix'),suffix=page.locator('#rm_group_generation_mode_join_suffix');
    const trace=[];
    async function create(g){
        await openList();await page.locator('#rm_button_group_chats').click();
        await page.locator('#rm_group_chat_name').fill(g.name);
        const member=page.locator('#rm_group_add_members .group_member').first();
        await member.locator('[data-action=add]').click();
        const [r]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/groups/create'&&r.request().method()==='POST'),page.locator('#rm_group_submit').click()]);
        assert.equal(r.status(),200);g.id=String((await r.json()).id);assert.match(g.id,/^\d+$/);
    }
    async function open(g){
        await openList();
        await page.locator('.group_select').filter({has:page.getByText(g.name,{exact:true})}).click();
        await page.waitForFunction(name=>document.querySelector('#rm_group_chat_name')?.value===name,g.name);
    }
    const stored=g=>fs.readFile(path.join(data,'default-user','groups',g.id+'.json'),'utf8').then(JSON.parse);
    const fields=o=>[o.generation_mode,o.generation_mode_join_prefix,o.generation_mode_join_suffix];
    function verify(record,g,expect){
        assert.equal(record.name,g.name);assert.equal(String(record.id),g.id);
        assert.deepEqual(fields(record),expect,g.name+' on disk');
    }
    async function checkDisk(g,expect){
        let record;
        for(let i=0;i<100;i++){
            record=await stored(g);
            if(JSON.stringify(fields(record))===JSON.stringify(expect))break;
            await delay(65);
        }
        verify(record,g,expect);
        return record;
    }
    async function checkUI(g,expect){
        assert.equal(await mode.inputValue(),String(expect[0]),g.name+' mode');
        await prefix.waitFor({state:expect[0]===0?'hidden':'visible'});
        await suffix.waitFor({state:expect[0]===0?'hidden':'visible'});
        if(expect[0]!==0)assert.deepEqual([await prefix.inputValue(),await suffix.inputValue()],expect.slice(1),g.name+' in browser');
        await checkDisk(g,expect);
    }
    async function setTemplates(g,m){
        await mode.selectOption(String(m));await prefix.fill(g.prefix);await suffix.fill(g.suffix);
        await checkUI(g,[m,g.prefix,g.suffix]);
    }
    async function capture(label,ma,mb,last){
        const ra=await checkDisk(a,[ma,a.prefix,a.suffix]);
        const rb=await checkDisk(b,[mb,b.prefix,last]);
        // Negative control: the verification used on actual disk data must reject
        // a primary record carrying only the neighbor's suffix.
        assert.throws(()=>verify({...ra,generation_mode_join_suffix:rb.generation_mode_join_suffix},a,[ma,a.prefix,a.suffix]),{code:'ERR_ASSERTION'});
        assert.notEqual(ra.id,rb.id);assert.notEqual(ra.generation_mode_join_prefix,rb.generation_mode_join_prefix);
        assert.notEqual(ra.generation_mode_join_suffix,rb.generation_mode_join_suffix);
        trace.push({label,groups:[ra,rb].map(r=>({id:r.id,name:r.name,mode:r.generation_mode,prefix:r.generation_mode_join_prefix,suffix:r.generation_mode_join_suffix}))});
    }
    await boot('stock');
    await create(a);await open(a);await setTemplates(a,1);
    await create(b);await open(b);await setTemplates(b,2);
    await capture('stock-saved-distinct-join-templates',1,2,b.suffix);await stop();
    await boot('go');await open(a);await checkUI(a,[1,a.prefix,a.suffix]);
    await mode.selectOption('0');await checkUI(a,[0,a.prefix,a.suffix]);
    await open(b);await checkUI(b,[2,b.prefix,b.suffix]);await suffix.fill(siblingSuffix);await checkUI(b,[2,b.prefix,siblingSuffix]);
    await capture('go-swapped-primary-and-edited-sibling',0,2,siblingSuffix);await stop();
    await boot('stock');await open(a);await checkUI(a,[0,a.prefix,a.suffix]);
    await mode.selectOption('1');await checkUI(a,[1,a.prefix,a.suffix]);
    await open(b);await checkUI(b,[2,b.prefix,siblingSuffix]);
    await capture('stock-restored-both-after-handback',1,2,siblingSuffix);await stop();
    return trace;
}
