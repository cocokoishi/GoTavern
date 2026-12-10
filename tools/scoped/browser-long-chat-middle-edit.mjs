// Seed 1,025 alternating synthetic turns via the stock client's actual save path.
// Exercise the ordinary paginated editor, not raw JSON patching, for the edit.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

export async function checkLongChatMiddleEdit({page,origin,openList,boot,stop,data}) {
    const name='Paper Archive', count=1025, middle=512, original='Paper archive 0512 · 茶', changed='春茶 · revised 0512';
    const turns=Array.from({length:count},(_,i)=>({
        name:i%2?name:'Browser Visitor',is_user:i%2===0,is_system:false,
        send_date:new Date(Date.UTC(2024,0,1,0,i)).toISOString(),
        mes:'Paper archive '+String(i).padStart(4,'0')+' · 茶',extra:{},
    }));
    // Use stock-native assistant rows; rendering otherwise initializes missing swipe metadata.
    for(const t of turns)if(!t.is_user)Object.assign(t,{swipe_id:0,swipes:[t.mes],swipe_info:[{send_date:t.send_date,extra:{}}]});
    const dir=path.join(data,'default-user','chats',name), phases=[], generation=[];
    const sha=x=>createHash('sha256').update(x).digest('hex');
    page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/generate'))generation.push(r.method());});
    async function open(){await openList();await page.locator('.character_select').filter({hasText:name}).click();}
    async function get(){
        return page.evaluate(async()=>{
            const {characters,this_chid,getRequestHeaders}=await import('/script.js');
            const c=characters[this_chid];
            const res=await fetch('/api/chats/get',{method:'POST',headers:getRequestHeaders(),body:JSON.stringify({ch_name:c.name,file_name:c.chat,avatar_url:c.avatar})});
            if(!res.ok)throw Error('chat get '+res.status);
            return res.json();
        });
    }
    async function persisted(expected){
        let raw,lines,filename;
        for(let n=0;n<100;n++){
            const files=(await fs.readdir(dir)).filter(x=>x.endsWith('.jsonl'));
            assert.equal(files.length,1);filename=files[0];raw=await fs.readFile(path.join(dir,filename));
            lines=raw.toString().trimEnd().split('\n').map(JSON.parse);
            if(lines.length===count+1&&lines[middle+1].mes===expected)break;
            await delay(100);
        }
        assert.equal(lines.length,count+1);assert.equal(lines[middle+1].mes,expected);
        assert.deepEqual(await get(),lines,'API and on-disk ordered records differ');
        return {lines,filename,hash:sha(raw)};
    }
    function record(phase,doc){phases.push({phase,rows:count,targetIndex:middle,file:doc.filename,sha256:doc.hash,otherMessagesSHA256:sha(JSON.stringify(doc.lines.slice(1).filter((_,i)=>i!==middle)))});}
    async function reveal(){
        await page.locator('#chat .mes[mesid="1024"] .mes_text').filter({hasText:turns[1024].mes}).waitFor();
        // Use the original frontend's real history loader to render the window.
        await page.evaluate(async()=>{const {showMoreMessages}=await import('/script.js');await showMoreMessages(520);});
        return page.locator('#chat .mes[mesid="512"]');
    }
    async function edit(row,before,after,save){
        assert.equal((await row.locator('.mes_text').innerText()).trim(),before);
        await row.hover();await row.locator('.mes_edit').click();const input=row.locator('.edit_textarea');
        assert.equal(await input.inputValue(),before);await input.fill(after);
        await row.locator(save?'.mes_edit_done':'.mes_edit_cancel').click();await input.waitFor({state:'detached'});
        assert.equal((await row.locator('.mes_text').innerText()).trim(),save?after:before);
    }
    await boot('stock');await openList();await page.locator('#rm_button_create').click();
    await page.locator('#character_name_pole').fill(name);await page.locator('#firstmessage_textarea').fill('Archive greeting.');
    const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/characters/create'),page.locator('#create_button_label').click()]);assert.equal(created.status(),200);
    await open();await page.locator('#chat .mes_text').filter({hasText:'Archive greeting.'}).waitFor();
    await page.evaluate(async t=>{const {saveChat}=await import('/script.js');await saveChat({chatData:t});},turns);
    const stock=await persisted(original);assert.deepEqual(stock.lines.slice(1),turns);record('stock-seeded',stock);
    await stop();await boot('go');await open();const row=await reveal();
    assert.deepEqual((await persisted(original)).lines,stock.lines);
    await edit(row,original,changed,true);
    const go=await persisted(changed);
    assert.equal(go.filename,stock.filename);assert.notEqual(go.hash,stock.hash);
    const expected=structuredClone(stock.lines);expected[middle+1].mes=changed;
    // Stock updateMessage records an empty bias on edited user text and taints the chat header.
    expected[middle+1].extra.bias='';expected[0].chat_metadata.tainted=true;
    assert.deepEqual(go.lines,expected,'editing one message changed other durable fields');record('go-edited',go);
    await stop();await boot('stock');await open();const reopened=await reveal();
    assert.equal((await persisted(changed)).hash,go.hash);await edit(reopened,changed,'Discard this draft.',false);
    await stop();await boot('stock');await open();const cold=await reveal();
    assert.equal((await cold.locator('.mes_text').innerText()).trim(),changed);
    const after=await persisted(changed);assert.equal(after.hash,go.hash);record('stock-restarted-after-cancel',after);
    assert.deepEqual(generation,[]);await stop();return phases;
}
