// Click both download buttons on an inactive history row. Synthetic chats, no model calls.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkInactiveTranscriptExport({page,origin,openList,boot,stop,data}) {
    const name='Notebook Export', greeting='Active notebook only.', marker='Blue volume stays open.';
    const stem='Evening notes・月',file=stem+'.jsonl',folder=path.join(data,'default-user','chats',name);
    const transcript=[
        {user_name:'Mira',character_name:name,chat_metadata:{}},
        {name:'Mira',is_user:true,mes:'First page.'},
        {name:name,is_system:true,mes:'Hidden stage note.'},
        {name:name,mes:'Raw inactive draft.',extra:{display_text:'Tea at dusk.\r\n来杯茶？'}},
    ];
    const raw=Buffer.from(transcript.map(x=>JSON.stringify(x)).join('\r\n')+'\r\n');
    const plain=Buffer.from('Mira: First page.\n\nNotebook Export: Tea at dusk.\n来杯茶？\n\n');
    const hash=b=>createHash('sha256').update(b).digest('hex');
    const trace=[],rows=page.locator('#chat .mes_text');
    let active;
    async function select(){await openList();await page.locator('.character_select').filter({hasText:name}).click();}
    async function assertActive(){
        await rows.filter({hasText:marker}).waitFor({state:'visible'});
        assert.deepEqual((await rows.allInnerTexts()).map(s=>s.trim()),[greeting,marker]);
    }
    async function capture(kind){
        await select();await assertActive();
        const activeBytes=await fs.readFile(path.join(folder,active));
        assert.ok(activeBytes.includes(Buffer.from(marker)));assert.ok(!activeBytes.equals(raw));
        await page.locator('#options_button').click();await page.locator('#option_select_chat').click();
        const picker=page.locator('#select_chat_div'),target=picker.locator('.select_chat_block_wrapper').filter({has:page.getByText(stem,{exact:true})});
        await target.waitFor({state:'visible'});assert.equal(await picker.locator('.select_chat_block').count(),2);
        for(const [format,button,expected] of [['txt','.exportChatButton',plain],['jsonl','.exportRawChatButton',raw]]){
            const [download,response]=await Promise.all([
                page.waitForEvent('download'),page.waitForResponse(r=>r.url()===origin+'/api/chats/export'&&r.request().method()==='POST'),target.locator(button).click()
            ]);
            assert.equal(response.status(),200);
            assert.deepEqual(response.request().postDataJSON(),{is_group:false,avatar_url:name+'.png',file,exportfilename:stem+'.'+format,format});
            assert.equal(download.suggestedFilename(),stem+'.'+format);assert.equal(await download.failure(),null);
            const local=await download.path();assert.ok(local);
            const actual=await fs.readFile(local);
            assert.deepEqual(actual,expected);assert.ok(!actual.includes(Buffer.from(marker)));
            assert.deepEqual(await fs.readFile(path.join(folder,file)),raw);
            assert.deepEqual(await fs.readFile(path.join(folder,active)),activeBytes);
            trace.push({kind,format,filename:download.suggestedFilename(),bytes:actual.length,sha256:hash(actual)});
            await download.delete();
        }
        await page.locator('#select_chat_cross').click();await page.locator('#shadow_select_chat_popup').waitFor({state:'hidden'});
        await assertActive();await stop();
        assert.deepEqual(await fs.readFile(path.join(folder,file)),raw);
        assert.deepEqual(await fs.readFile(path.join(folder,active)),activeBytes);
    }
    await boot('stock');await openList();await page.locator('#rm_button_create').click();
    await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(greeting);
    const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);
    assert.equal(created.status(),200);await created.finished();
    await select();await rows.filter({hasText:greeting}).waitFor();
    const box=page.locator('#send_textarea');await box.fill('/send '+marker);await box.press('Enter');
    await assertActive();
    for(let i=0;i<120;i++){
        const names=(await fs.readdir(folder).catch(e=>{if(e.code!=='ENOENT')throw e;return [];})).filter(x=>x.endsWith('.jsonl'));
        if(names.length===1&&(await fs.readFile(path.join(folder,names[0]))).includes(Buffer.from(marker))){active=names[0];break;}
        await sleep(100);
    }
    assert.ok(active);assert.notEqual(active,file);await stop();
    // An existing copied stock history with CRLF framing; never write while either backend is running.
    await fs.writeFile(path.join(folder,file),raw,{flag:'wx'});
    for(const kind of ['stock','go']){await boot(kind);await capture(kind);}
    return trace;
}
