import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export async function runBrowserGroupHistory({page, boot, stop, openList, data, origin, reports, swapMuted=false}) {
    const people=['冬茶 Group QA','夏茶 Group QA'], original='茶室会・Group QA', rename='秋の茶室・Group QA';
    const turns=['二人にお茶を。','A second pot for both of you.'];
    const user=path.join(data,'default-user'), hash=b=>createHash('sha256').update(b).digest('hex');
    let id, history, stockDisplayOrder, stockStoredOrder;
    async function character(name){
        await openList();await page.locator('#rm_button_create').click();
        await page.locator('#character_name_pole').fill(name);
        await page.locator('#description_textarea').fill('A fictional tea guest.');
        await page.locator('#firstmessage_textarea').fill('Hello from '+name+'.');
        const [r]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);
        assert.equal(r.status(),200);
        await openList();await page.locator('.character_select').filter({hasText:name}).waitFor({state:'visible'});
    }
    async function pickGroup(name){
        await openList();
        const group=page.locator('.group_select').filter({has:page.locator('.ch_name',{hasText:name})});
        await group.click();
        await page.locator('#rm_group_chat_name').waitFor({state:'visible'});
        assert.equal(await page.locator('#rm_group_chat_name').inputValue(),name);
        const shown=await page.locator('#rm_group_members .group_member .ch_name').allTextContents();
        assert.deepEqual([...shown].sort(),[...people].sort());
        stockDisplayOrder??=shown;assert.deepEqual(shown,stockDisplayOrder);
    }
    const row=n=>page.locator('#rm_group_members .group_member').filter({has:page.getByText(n,{exact:true})});
    async function muted(names){const ids=names.map(n=>n+'.png').sort();let g;for(let i=0;i<100;i++){g=JSON.parse(await fs.readFile(path.join(user,'groups',id+'.json'),'utf8'));if(JSON.stringify([...g.disabled_members].sort())===JSON.stringify(ids))break;await delay(75);}assert.deepEqual([...g.disabled_members].sort(),ids);for(const p of people){assert.equal(await row(p).count(),1);assert.equal(await row(p).evaluate(e=>e.classList.contains('disabled')),names.includes(p));}return ids;}
    async function toggle(p,action){await row(p).hover();await row(p).locator('[data-action='+action+']').click();}
    async function send(text){
        const input=page.locator('#send_textarea');
        await input.fill('/send '+text);await input.press('Enter');
        await page.locator('#chat .mes_text').filter({hasText:text}).waitFor({state:'visible'});
    }
    async function snap(label, name, count){
        const file=path.join(user,'groups',id+'.json');
        let group,buf,rows;
        for(let i=0;i<100;i++){
            group=JSON.parse(await fs.readFile(file,'utf8'));
            if(!history)history=group.chat_id;
            buf=await fs.readFile(path.join(user,'group chats',history+'.jsonl')).catch(()=>null);
            if(buf){
                rows=buf.toString().trimEnd().split('\n').map(JSON.parse);
                if(group.name===name && rows.filter(r=>r.is_user).length===count)break;
            }await delay(75);
        }
        assert.equal(String(group.id),id);assert.equal(group.name,name);
        assert.deepEqual([...group.members].sort(),people.map(n=>n+'.png').sort());
        stockStoredOrder??=group.members;assert.deepEqual(group.members,stockStoredOrder);
        assert.deepEqual(group.chats,[history]);assert.equal(group.chat_id,history);
        const written=rows.filter(r=>r.is_user).map(r=>r.mes);
        assert.deepEqual(written,turns.slice(0,count));
        for(const t of written)await page.locator('#chat .mes_text').filter({hasText:t}).waitFor({state:'visible'});
        reports.push({label,id,...(swapMuted?{mutedIds:[...group.disabled_members]}:{}),chat_id:history,name,members:group.members,displayOrder:stockDisplayOrder,userTurns:written,historySha256:hash(buf)});
    }
    await boot('stock');for(const p of people)await character(p);
    await openList();await page.locator('#rm_button_group_chats').click();
    await page.locator('#rm_group_chat_name').fill(original);
    for(const p of people) {
        const member=page.locator('#rm_group_add_members .group_member').filter({hasText:p});
        await member.locator('[data-action=add]').click();
        await page.locator('#rm_group_members .group_member').filter({hasText:p}).waitFor({state:'attached'});
    }
    const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/groups/create'),page.locator('#rm_group_submit').click()]);
    assert.equal(created.status(),200);id=String((await created.json()).id);assert.match(id,/^\d+$/);
    await pickGroup(original);if(swapMuted){await muted([]);await toggle(people[0],'disable');await muted([people[0]]);}await send(turns[0]);await snap('stock-group-create',original,1);await stop();
    await boot('go');await pickGroup(original);if(swapMuted){await muted([people[0]]);await toggle(people[0],'enable');await muted([]);await toggle(people[1],'disable');await muted([people[1]]);}
    await page.locator('#chat .mes_text').filter({hasText:turns[0]}).waitFor({state:'visible'});
    await page.locator('#rm_group_chat_name').fill(rename);await page.locator('#rm_group_chat_name').press('Tab');
    await send(turns[1]);await snap('go-group-rename-and-append',rename,2);await stop();
    await boot('stock');await pickGroup(rename);if(swapMuted)await muted([people[1]]);await snap('stock-group-reopen',rename,2);await stop();
    assert.equal(reports.at(-2).historySha256,reports.at(-1).historySha256);
}
