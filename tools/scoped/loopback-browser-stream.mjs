import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

export async function checkStreamHandoff({page, openList, boot, stop, data, origin, partial=false, restart=false, setEndpoint, questions, observe}) {
    const name='Stream Tea QA', greeting='Welcome to the tea tasting.', model='local-qa-stream';
    const turns=[
        {user:'Please describe jasmine tea.',first:'Jasmine blooms',last:' in warm water.'},
        {user:'And what about roasted tea?',first:'Roasted leaves',last:' smell like toasted grain.'},
    ];
    if(questions){assert.equal(questions.length,turns.length);turns.forEach((turn,i)=>{turn.user=questions[i];});}
    const prompts=[];
    let sound;
    if(restart){assert.equal(partial,false);turns.push({user:'Which tea goes with an evening meal?',first:'Choose roasted tea',last:' for a mellow finish.'});}
    const observations=[]; let phase=-1, release=null, active=null; const upstreamClosed=[];
    const server=http.createServer(async(req,res)=>{
        console.error('mock request',req.method,req.url);
        if(req.method==='GET' && req.url==='/v1/models'){
            res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({object:'list',data:[{id:model,object:'model',owned_by:'fixture'}]})); return;
        }
        if(req.method!=='POST'||req.url!=='/v1/chat/completions'||phase<0||phase>=turns.length||active===phase){res.writeHead(404).end();return;}
        try {
            const chunks=[];for await(const chunk of req)chunks.push(chunk);
            const b=JSON.parse(Buffer.concat(chunks));
            assert.equal(b.stream,true);assert.equal(b.model,model);
            const t=turns[phase];assert.ok(b.messages.some(m=>m.role==='user'&&typeof m.content==='string'&&m.content.includes(t.user)));
            if(phase===1) assert.ok(b.messages.some(m=>m.role==='assistant'&&m.content.includes(turns[0].first+(partial?'':turns[0].last))));
            if(restart){
                const wanted=turns.slice(0,phase).flatMap(t=>[{role:'user',text:t.user},{role:'assistant',text:t.first+t.last}]);
                wanted.push({role:'user',text:t.user});
                // Match the chronological sequence in the actual HTTP request to the model,
                // not in a second read from UI/storage. Templates may prepend a speaker name.
                let cursor=-1;
                for(const {role,text} of wanted){
                    const i=b.messages.findIndex((m,j)=>j>cursor&&m.role===role&&typeof m.content==='string'&&m.content.includes(text));
                    assert.ok(i>cursor,'model request missing ordered turn: '+text);
                    cursor=i;
                }
                prompts.push({phase,orderedMessages:wanted});
            }
            observe?.({phase,messages:b.messages});
            active=phase;
            const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id:'sample-'+phase,object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta,finish_reason}]})+'\n\n');
            res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});
            const goOn=new Promise(resolve=>{release=resolve; res.once('close',()=>{if (!res.writableEnded) upstreamClosed.push(phase); resolve();});});
            // Valid SSE comment avoids browser content sniff buffering a tiny first packet.
            res.write(': ' + ' '.repeat(2048) + '\n\n');
            send({role:'assistant',content:''}); await delay(160);
            send({content:t.first});
            await goOn; if (res.destroyed || partial) return; send({content:t.last}); send({},'stop'); res.end('data: [DONE]\n\n');
        }catch(e){console.error('loopback fixture:',e.message); if(!res.headersSent)res.writeHead(422);res.end();}
    });
    server.listen(0,'127.0.0.1'); await once(server,'listening');
    const endpoint='http://127.0.0.1:'+server.address().port+'/v1';setEndpoint(endpoint);
    page.on('request',r=>{if(r.url().includes('/backends/'))console.error('browser backend',r.url());});
    page.on('response',r=>{if(r.url().includes('/backends/'))console.error('browser backend status',r.status(),r.url());});
    const mes=()=>page.locator('#chat .mes_text');
    async function openCard(){
        await openList();await page.locator('.character_select').filter({hasText:name}).click();
        await mes().filter({hasText:greeting}).waitFor({state:'visible'});
    }
    async function connect(){
        const main=page.locator('#main_api'),source=page.locator('#chat_completion_source'),url=page.locator('#custom_api_url_text'),modelId=page.locator('#custom_model_id');
        if(!await main.isVisible())await page.locator('#API-status-top').click();
        if(restart&&phase>=0){
            assert.deepEqual(await Promise.all([main.inputValue(),source.inputValue(),url.inputValue(),modelId.inputValue()]),
                ['openai','custom',endpoint,model],'restart did not restore the previously saved fixture connection');
        }
        // Re-selecting even the already-selected source fires change, cancels status, and
        // calls reconnectOpenAi. Avoid racing that implicit request with our explicit click.
        if(await main.inputValue()!=='openai')await main.selectOption('openai');
        if(await source.inputValue()!=='custom')await source.selectOption('custom');
        if(await url.inputValue()!==endpoint)await url.fill(endpoint);
        if(await modelId.inputValue()!==model)await modelId.fill(model);
        await page.waitForFunction(async({endpoint,model})=>{
            const [{main_api},{oai_settings:o}]=await Promise.all([import('/script.js'),import('/scripts/openai.js')]);
            return main_api==='openai'&&o.chat_completion_source==='custom'&&o.custom_url===endpoint&&o.custom_model===model&&!o.reverse_proxy;
        },{endpoint,model});
        const button=page.locator('#api_button_openai:not(.disabled)');
        // Keep any preceding drawer transition/loading time outside the status-response wait.
        await button.click({trial:true});
        const [r]=await Promise.all([page.waitForResponse(r=>{
            if(r.url()!==origin+'/api/backends/chat-completions/status'||r.request().method()!=='POST')return false;
            const b=r.request().postDataJSON();return b.chat_completion_source==='custom'&&b.custom_url===endpoint&&!b.reverse_proxy;
        }),button.click()]);
        assert.equal(r.status(),200);assert.ok((await r.json()).data.some(x=>x.id===model),'loopback status did not return the fixture model');
        await page.locator('#model_custom_select option').filter({hasText:model}).waitFor({state:'attached'});
        // Stock saves preferences on a debounce. A rendered completion does not guarantee
        // they survived stopping the process. Wait for this exact real configuration on disk.
        const settingsFile=path.join(data,'default-user','settings.json');
        let saved=false;
        for(let i=0;i<100&&!saved;i++){
            const {main_api,oai_settings:o}=JSON.parse(await fs.readFile(settingsFile,'utf8'));
            saved=main_api==='openai'&&o?.chat_completion_source==='custom'&&o.custom_url===endpoint&&o.custom_model===model&&!o.reverse_proxy;
            if(!saved)await delay(80);
        }
        assert.ok(saved,'custom local connection was not durably saved');
        await page.locator('#API-status-top').click();await main.waitFor({state:'hidden'});
    }
    async function generate(i){
        phase=i;const t=turns[i];
        await page.locator('#send_textarea').fill(t.user);
        await page.locator('#send_textarea').press('Enter');
        await mes().filter({hasText:t.first}).last().waitFor({state:'visible',timeout:25000});
        assert.equal(active,i);assert.ok(release);
        assert.equal(await mes().filter({hasText:t.first}).last().innerText(),t.first);
        if (partial) {
            await page.locator('#mes_stop').click();
            await page.locator('#mes_stop').waitFor({state:'hidden'});
            for (let n=0;n<100&&!upstreamClosed.includes(i);n++) await delay(50);
            assert.ok(upstreamClosed.includes(i),'local upstream was not disconnected by Stop');
            release=null;return;
        }
        release(); release=null;
        await mes().filter({hasText:t.first+t.last}).last().waitFor({state:'visible'});
        await page.locator('#mes_stop').waitFor({state:'hidden'});
    }
    async function soundSetting(toggle=false){
        const icon=page.locator('#user-settings-button .drawer-toggle').first();
        if(!await page.locator('#user-settings-block').isVisible())await icon.click();
        const box=page.locator('#play_message_sound');
        if(toggle){
            sound=!await box.isChecked();
            await box.setChecked(sound);
        }
        assert.equal(await box.isChecked(),sound,'message-sound control drifted');
        const file=path.join(data,'default-user','settings.json');
        let saved;
        for(let i=0;i<100;i++){
            const settings=JSON.parse(await fs.readFile(file,'utf8'));
            saved=settings.power_user?.play_message_sound;
            if(saved===sound)break;
            await delay(80);
        }
        assert.equal(saved,sound,'persisted message-sound preference');
        await icon.click();await page.locator('#user-settings-block').waitFor({state:'hidden'});
    }
    async function snapshot(label,count){
        const expected=[greeting,...turns.slice(0,count).flatMap(t=>[t.user,t.first+(partial?'':t.last)])];
        const dir=path.join(data,'default-user','chats',name);
        let actual,buf;
        for(let n=0;n<100;n++){
            const files=(await fs.readdir(dir)).filter(f=>f.endsWith('.jsonl')); assert.equal(files.length,1);
            buf=await fs.readFile(path.join(dir,files[0]));
            actual=buf.toString().trimEnd().split('\n').map(JSON.parse).filter(row=>typeof row.mes==='string').map(row=>({user:row.is_user,text:row.mes}));
            if(actual.length===expected.length&&actual.at(-1).text===expected.at(-1)) break;
            await delay(80);
        }
        assert.deepEqual(actual.map(r=>r.text),expected);assert.deepEqual(actual.map(r=>r.user),expected.map((_,i)=>i%2===1));
        for(const text of expected)await mes().filter({hasText:text}).last().waitFor({state:'visible'});
        if(restart)assert.deepEqual((await mes().allInnerTexts()).map(t=>t.trim()),expected,'rendered visible message order');
        observations.push({label,...(restart?{messageSound:sound}:{}),...(partial?{upstreamDisconnects:upstreamClosed.length}:{}),rows:actual,sha256:createHash('sha256').update(buf).digest('hex')});
    }
    try{
        await boot('stock');await openList();await page.locator('#rm_button_create').click();
        await page.locator('#character_name_pole').fill(name);await page.locator('#description_textarea').fill('A tea taster.');await page.locator('#firstmessage_textarea').fill(greeting);
        await page.locator('#create_button_label').click();await openCard();if(restart)await soundSetting(true);await connect();await generate(0);await snapshot('stock-stream',1);await stop();
        await boot('go');await openCard();if(restart){await soundSetting();await snapshot('go-reopen-before-turn-two',1);}await connect();await generate(1);await snapshot('go-stream',2);await stop();
        if(restart){
            await boot('go');await openCard();await soundSetting();await snapshot('go-restarted-before-turn-three',2);
            assert.equal(observations.at(-2).sha256,observations.at(-1).sha256);
            await connect();await generate(2);await snapshot('go-restarted-third-turn',3);await stop();
            assert.equal(prompts.length,3);observations.at(-1).modelRequests=prompts;
        }
        await boot('stock');await openCard();if(restart)await soundSetting();await snapshot('stock-reopen',restart?3:2);await stop();
        assert.equal(observations.at(-2).sha256,observations.at(-1).sha256);
        return observations;
    } finally {release?.();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
