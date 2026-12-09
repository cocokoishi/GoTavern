import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

export async function checkStreamHandoff({page, openList, boot, stop, data, origin, partial=false, setEndpoint}) {
    const name='Stream Tea QA', greeting='Welcome to the tea tasting.', model='local-qa-stream';
    const turns=[
        {user:'Please describe jasmine tea.',first:'Jasmine blooms',last:' in warm water.'},
        {user:'And what about roasted tea?',first:'Roasted leaves',last:' smell like toasted grain.'},
    ];
    const observations=[]; let phase=-1, release=null, active=null; const upstreamClosed=[];
    const server=http.createServer(async(req,res)=>{
        console.error('mock request',req.method,req.url);
        if(req.method==='GET' && req.url==='/v1/models'){
            res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({object:'list',data:[{id:model,object:'model',owned_by:'fixture'}]})); return;
        }
        if(req.method!=='POST'||req.url!=='/v1/chat/completions'||phase<0||phase>1||active===phase){res.writeHead(404).end();return;}
        try {
            const chunks=[];for await(const chunk of req)chunks.push(chunk);
            const b=JSON.parse(Buffer.concat(chunks));
            assert.equal(b.stream,true);assert.equal(b.model,model);
            const t=turns[phase];assert.ok(b.messages.some(m=>m.role==='user'&&typeof m.content==='string'&&m.content.includes(t.user)));
            if(phase===1) assert.ok(b.messages.some(m=>m.role==='assistant'&&m.content.includes(turns[0].first+(partial?'':turns[0].last))));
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
        if(!await page.locator('#main_api').isVisible()) await page.locator('#API-status-top').click();
        await page.locator('#main_api').selectOption('openai');
        await page.locator('#chat_completion_source').selectOption('custom');
        await page.locator('#custom_api_url_text').fill(endpoint);
        await page.locator('#custom_model_id').fill(model);
        const status=page.waitForResponse(r=>r.url()===origin+'/api/backends/chat-completions/status'&&r.request().postDataJSON()?.custom_url===endpoint);
        await page.locator('#api_button_openai').click();
        assert.equal((await status).status(),200);
        await page.locator('#API-status-top').click();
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
        observations.push({label,...(partial?{upstreamDisconnects:upstreamClosed.length}:{}),rows:actual,sha256:createHash('sha256').update(buf).digest('hex')});
    }
    try{
        await boot('stock');await openList();await page.locator('#rm_button_create').click();
        await page.locator('#character_name_pole').fill(name);await page.locator('#description_textarea').fill('A tea taster.');await page.locator('#firstmessage_textarea').fill(greeting);
        await page.locator('#create_button_label').click();await openCard();await connect();await generate(0);await snapshot('stock-stream',1);await stop();
        await boot('go');await openCard();await connect();await generate(1);await snapshot('go-stream',2);await stop();
        await boot('stock');await openCard();await snapshot('stock-reopen',2);await stop();
        assert.equal(observations[1].sha256,observations[2].sha256);
        return observations;
    } finally {release?.();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
