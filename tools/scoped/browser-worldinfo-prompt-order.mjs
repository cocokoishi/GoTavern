// Offline Chromium/loopback test. It distinguishes worldbook content on the wire from
// the persisted book and from rendered chat. No real inference service or extension.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

export async function checkWorldInfoPromptOrder({stream, page, boot, stop, data, ...options}) {
    const key='月桂茶', absent='冬霜钟', book='双面茶谱 QA';
    const before='[茶谱甲・日出前]', after='[茶谱乙・午后]', forbidden='[无关条目・冬霜]';
    const depth='[茶谱丙・近处茶香]';
    const fixture=path.join(data,'default-user','worlds',book+'.json'), settingsFile=path.join(data,'default-user','settings.json');
    let first=true, fixtureHash;const wire=[];
    const sha=b=>createHash('sha256').update(b).digest('hex');
    const questions=['请介绍 '+key+' 的香气。','再来一杯 '+key+' 可以吗？'];
    async function ready(kind){
        if(first){
            first=false;assert.equal(kind,'stock');await boot('stock');
            // Use the same defaults as an entry created by the actual stock editor.
            const defaults=await page.evaluate(async()=>structuredClone((await import('/scripts/world-info.js')).newWorldInfoEntryTemplate));
            await stop();
            const entry=(uid,word,content,position,extra={})=>({...defaults,uid,key:[word],content,position,matchWholeWords:false,probability:100,useProbability:true,...extra});
            // Reverse declaration order on purpose: file order must not drive prompt slots.
            const bytes=JSON.stringify({entries:{0:entry(0,key,after,1),1:entry(1,absent,forbidden,0),2:entry(2,key,before,0),3:entry(3,key,depth,4,{depth:2,role:1})}},null,2)+'\n';
            await fs.writeFile(fixture,bytes,{flag:'wx'});fixtureHash=sha(bytes);
            const config=JSON.parse(await fs.readFile(settingsFile,'utf8'));assert.ok(config.world_info_settings.world_info);config.world_info_settings.world_info.globalSelect=[book];
            await fs.writeFile(settingsFile,JSON.stringify(config,null,4));
        }
        await boot(kind);
        assert.deepEqual(await page.locator('#world_info option:checked').allTextContents(),[book]);
        assert.equal(sha(await fs.readFile(fixture)),fixtureHash);
    }
    function observe({phase,messages}){
        const findOne=text=>{
            const found=[];
            messages.forEach((m,i)=>{
                if(typeof m.content!=='string')return;
                let p=-1;while((p=m.content.indexOf(text,p+1))!==-1)found.push({i,p,role:m.role});
            });
            assert.equal(found.length,1,'expected one wire occurrence: '+text);return found[0];
        };
        const lt=(a,b)=>a.i<b.i||(a.i===b.i&&a.p<b.p);
        const start=findOne(before),card=findOne('A tea taster.'),end=findOne(after),user=findOne(questions[phase]);
        assert.ok(lt(start,card)&&lt(card,end)&&lt(end,user),'worldbook slots must bracket the card and precede the user');
        assert.equal(user.role,'user');assert.equal(messages.some(m=>typeof m.content==='string'&&m.content.includes(forbidden)),false,'unmatched book entry reached wire');
        const embedded=findOne(depth);
        assert.equal(embedded.role,'user','atDepth 2 must carry role user');
        assert.ok(lt(end,embedded)&&lt(embedded,user),'atDepth marker must be in chat history before the latest user turn');
        // Measured on exact stock 1.19.1 for this fixture: the marker is followed
        // by one assistant row and the latest user row. Do not apply this offset
        // to other histories, prompt templates or the original 1.19.0 fixture.
        const offsetFromEnd=messages.length-1-embedded.i;
        assert.equal(offsetFromEnd,2,'atDepth 2 fixture offset from end');
        assert.equal(user.i,messages.length-1,'latest user message must be last');
        assert.equal(messages[embedded.i+1].role,'assistant','atDepth marker must precede an assistant row');
        const depthPlacement={requestedDepth:2, offsetFromEnd, role:embedded.role,
            nextRoles:messages.slice(embedded.i+1).map(message=>message.role)};
        const roles=[start.role,card.role,end.role,user.role];
        if(phase===1)assert.deepEqual(roles,wire[0].roles);
        wire.push({backend:phase===0?'stock':'go',ordinal:phase,roles,order:[before,'A tea taster.',after,depth,questions[phase]],depthPlacement,unmatchedAbsent:true});
    }
    const chat=await stream({...options,page,boot:ready,stop,data,questions,observe});
    assert.deepEqual(wire.map(item=>item.backend),['stock','go']);return {fixtureHash,wire,chat};
}
