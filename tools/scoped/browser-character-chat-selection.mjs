// Offline form and history-picker handoff. One normal character, two real chat files,
// one browser context and the same installation/data through stock -> Go -> stock.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

export async function checkCharacterChatSelection({page,origin,openList,boot,stop,data,source}) {
    const {read}=await import(pathToFileURL(path.join(source,'src/character-card-parser.js')));
    const name='Moon Tea QA', greeting='欢迎坐下。', first='First notebook · 月', second='Second notebook · 日', continued='Go continues the older notebook.';
    const description='Tea for two.', edited='两本手账，仍是同一张角色卡。';
    const user=path.join(data,'default-user'), chats=path.join(user,'chats',name), cardPath=path.join(user,'characters',name+'.png');
    const notes=[], box=page.locator('#send_textarea'), rows=page.locator('#chat .mes_text');
    const digest=b=>createHash('sha256').update(b).digest('hex');
    async function observedRows(){return (await rows.allInnerTexts()).map(x=>x.trim());}
    async function visible(want){
        await rows.filter({hasText:want.at(-1)}).last().waitFor({state:'visible'});
        assert.deepEqual(await observedRows(),want,'visible chat selection changed or contains the other notebook');
    }
    async function postForm(action,operation) {
        const event=page.waitForResponse(r=>r.url()===origin+'/api/characters/'+action&&r.request().method()==='POST');
        const [r]=await Promise.all([event,operation()]);assert.equal(r.status(),200);await r.finished();
    }
    async function pick(){await openList();await page.locator('.character_select').filter({hasText:name}).click();}
    async function note(text){await box.fill('/send '+text);await box.press('Enter');await rows.filter({hasText:text}).last().waitFor();}
    async function menu(action){await page.locator('#options_button').click();await page.locator(action).click();}
    async function history(marker){
        await menu('#option_select_chat');const choices=page.locator('#select_chat_div .select_chat_block');
        await choices.filter({hasText:marker}).waitFor();assert.equal(await choices.count(),2);
        const chosen=choices.filter({hasText:marker});const filename=await chosen.getAttribute('file_name');
        assert.ok(filename);await chosen.click();await page.locator('#shadow_select_chat_popup').waitFor({state:'hidden'});return filename.endsWith('.jsonl')?filename:filename+'.jsonl';
    }
    async function contents(){
        const files=[];
        for(const file of (await fs.readdir(chats)).filter(x=>x.endsWith('.jsonl')).sort()){
            const raw=await fs.readFile(path.join(chats,file));
            const messages=raw.toString('utf8').trimEnd().split('\n').map(JSON.parse).filter(x=>typeof x.mes==='string');
            files.push({file,rows:messages.map(x=>x.mes),roles:messages.map(x=>x.is_user),sha256:digest(raw)});
        }
        return files;
    }
    async function saved(marker,want){
        for(let i=0;i<150;i++){
            const files=await contents().catch(e=>{if(e.code!=='ENOENT')throw e;return [];});
            const f=files.find(x=>x.rows.includes(marker));
            if(f&&f.rows.length===want.length){assert.deepEqual(f.rows,want);assert.deepEqual(f.roles,want.map((_,i)=>i!==0));return f;}
            await sleep(100);
        }
        assert.fail('local JSONL never reached intended state: '+marker);
    }
    async function snapshot(phase,selected,cardDescription){
        const files=await contents(),png=await fs.readFile(cardPath),metadata=JSON.parse(read(png)).data;
        assert.equal(metadata.name,name);assert.equal(metadata.description,cardDescription);assert.equal(metadata.first_mes,greeting);
        assert.equal(files.length,2);notes.push({phase,selected,cardDescription,files});return files;
    }
    await boot('stock');await openList();await page.locator('#rm_button_create').click();
    await page.locator('#character_name_pole').fill(name);await page.locator('#description_textarea').fill(description);await page.locator('#firstmessage_textarea').fill(greeting);
    await postForm('create',()=>page.locator('#create_button_label').click());await pick();await visible([greeting]);
    await note(first);const a=await saved(first,[greeting,first]);
    await menu('#option_start_new_chat');const popup=page.locator('dialog[open]').filter({hasText:'Start new chat?'});
    await popup.locator('.popup-button-ok').click();
    await page.waitForFunction(()=>document.querySelectorAll('#chat .mes_text').length===1);
    await visible([greeting]);await note(second);const b=await saved(second,[greeting,second]);
    assert.notEqual(a.file,b.file);await visible([greeting,second]);await snapshot('stock-created-two',b.file,description);
    await stop();await boot('go');await pick();await visible([greeting,second]);
    // A real non-target history is on screen. A greeting-only check would incorrectly accept it.
    const wrongView=await observedRows();
    assert.throws(()=>assert.deepEqual(wrongView,[greeting,first]),assert.AssertionError);
    assert.equal(await history(first),a.file);await visible([greeting,first]);
    await pick();await visible([greeting,first]);
    await page.locator('#rm_button_selected_ch').filter({hasText:name}).click();
    await postForm('edit',()=>page.locator('#description_textarea').fill(edited));
    await visible([greeting,first]);await note(continued);
    const active=await saved(first,[greeting,first,continued]);assert.equal(active.file,a.file);
    assert.deepEqual(await saved(second,[greeting,second]),b,'editing another chat changed the inactive chat');
    await snapshot('go-edited-card-continued-older',a.file,edited);
    await stop();await boot('stock');await pick();await visible([greeting,first,continued]);
    assert.deepEqual(await saved(first,[greeting,first,continued]),active);assert.deepEqual(await saved(second,[greeting,second]),b);
    assert.equal(await history(second),b.file);await visible([greeting,second]);
    assert.equal(await history(continued),a.file);await visible([greeting,first,continued]);
    await snapshot('stock-restored-and-switched-both',a.file,edited);
    await stop();assert.deepEqual(notes[1].files,notes[2].files);
    return notes;
}
