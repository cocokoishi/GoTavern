// Edit an early user message in a populated history, once per backend. No model is involved.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
export async function checkEarlierMessageEdit({page,origin,openList,boot,stop,data}){
    const name='Cahier',greeting='Bonjour au café.',original='Thé du matin.',revised='Thé de printemps.',final='春茶与薄荷。',answer='La tasse est prête.',last='Merci beaucoup.';
    const dir=path.join(data,'default-user','chats',name),notes=[],generationAttempts=[];
    let chatSaves=0;
    page.on('request',r=>{const url=new URL(r.url());if(url.pathname.endsWith('/generate'))generationAttempts.push(r.method());if(url.origin===origin&&url.pathname==='/api/chats/save'&&r.method()==='POST')chatSaves++;});
    const rows=page.locator('#chat .mes_text'), sha=b=>createHash('sha256').update(b).digest('hex');
    async function pick(){await openList();await page.locator('.character_select').filter({hasText:name}).click();await rows.filter({hasText:greeting}).waitFor();}
    async function render(texts){await rows.filter({hasText:texts.at(-1)}).last().waitFor();assert.deepEqual((await rows.allInnerTexts()).map(x=>x.trim()),texts);}
    async function add(command,texts){const box=page.locator('#send_textarea');await box.fill(command);await box.press('Enter');await render(texts);await page.waitForFunction(()=>!document.querySelector('#form_sheld').classList.contains('isExecutingCommandsFromChatInput')&&document.querySelector('#send_textarea').value==='');}
    async function edit(before,after,confirm){
        const row=page.locator('#chat .mes[mesid="1"]');assert.equal((await row.locator('.mes_text').innerText()).trim(),before);
        await row.hover();await row.locator('.mes_edit').click();const field=row.locator('.edit_textarea');assert.equal(await field.inputValue(),before);
        await field.fill(after);await row.locator(confirm?'.mes_edit_done':'.mes_edit_cancel').click();await field.waitFor({state:'detached'});
        await render([greeting,confirm?after:before,answer,last]);
    }
    async function saved(text){
        for(let i=0;i<120;i++){
            const files=(await fs.readdir(dir)).filter(f=>f.endsWith('.jsonl'));assert.equal(files.length,1);
            const bytes=await fs.readFile(path.join(dir,files[0])),lines=bytes.toString().trimEnd().split('\n').map(JSON.parse);
            const messages=lines.filter(x=>typeof x.mes==='string');
            if(messages.length===4&&messages[1].mes===text){
                assert.deepEqual(messages.map(x=>x.mes),[greeting,text,answer,last]);assert.deepEqual(messages.map(x=>x.is_user),[false,true,false,true]);
                return {file:files[0],hash:sha(bytes),messages};
            }await delay(100);
        }assert.fail('JSONL did not persist selected edit: '+text);
    }
    function checkUnaffected(before,after){assert.equal(after.file,before.file);for(const i of [0,2,3])assert.deepEqual(after.messages[i],before.messages[i],'an unedited message changed at index '+i);}
    function record(phase,doc){notes.push({phase,file:doc.file,hash:doc.hash,rows:doc.messages.map(x=>({mes:x.mes,is_user:x.is_user})),uneditedDigest:sha(JSON.stringify([0,2,3].map(i=>doc.messages[i])))});}
    await boot('stock');await openList();await page.locator('#rm_button_create').click();await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill(greeting);
    const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(created.status(),200);
    await pick();await render([greeting]);await add('/send '+original,[greeting,original]);await add('/sendas name=Cahier '+answer,[greeting,original,answer]);await add('/send '+last,[greeting,original,answer,last]);
    const baseline=await saved(original);record('stock-created',baseline);
    await stop();await boot('go');await pick();await render([greeting,original,answer,last]);await edit(original,revised,true);
    const changed=await saved(revised);checkUnaffected(baseline,changed);assert.notEqual(baseline.hash,changed.hash);record('go-edited-earlier-user',changed);
    await stop();await boot('stock');await pick();await render([greeting,revised,answer,last]);assert.equal((await saved(revised)).hash,changed.hash);
    // Stock emits MESSAGE_UPDATED when cancel has rebuilt the message and CHAT_CHANGED after close.
    // Capture both UI transitions and all local save requests through the next stock process.
    await page.evaluate(async()=>{
        const {eventSource,event_types}=await import('/scripts/events.js');
        window.__earlierEditCancel=false;window.__earlierEditClose=false;
        eventSource.once(event_types.MESSAGE_UPDATED,id=>{window.__earlierEditCancel=Number(id)===1;});
        eventSource.once(event_types.CHAT_CHANGED,()=>{window.__earlierEditClose=true;});
    });
    const savesBeforeCancel=chatSaves;
    await edit(revised,'Discard this draft.',false);await page.waitForFunction(()=>window.__earlierEditCancel);
    await page.locator('#options_button').click();await page.locator('#options #option_close_chat:visible').click();
    await page.waitForFunction(()=>window.__earlierEditClose);assert.equal(chatSaves,savesBeforeCancel);
    await stop();await boot('stock');await pick();await render([greeting,revised,answer,last]);
    assert.equal((await saved(revised)).hash,changed.hash,'cancelled draft changed durable file after stock restart');
    assert.equal(chatSaves,savesBeforeCancel,'cancel or closing/reopening triggered chat save');record('stock-restarted-after-cancel-without-save',changed);
    await edit(revised,final,true);const done=await saved(final);assert.ok(chatSaves>savesBeforeCancel,'save observer missed confirmed edit');checkUnaffected(baseline,done);record('stock-edited-earlier-user',done);
    await stop();await boot('go');await pick();await render([greeting,final,answer,last]);assert.equal((await saved(final)).hash,done.hash);assert.deepEqual(generationAttempts,[]);record('go-reopened-final',done);
    await stop();return notes;
}
