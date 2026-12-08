// Short companion for the uninterrupted soak, never a qualification or resumed-duration receipt.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {bootSubject,startInstalledSubject,stopSubject,provisionUsers,loginExistingUsers,settingsBody,chatBody} from './m5-eight-users.mjs';

const handles=Array.from({length:8},(_,i)=>'custody'+i);
const stamp=b=>createHash('sha256').update(b).digest('hex');
const phases=['beforeStop','coldRead','continued','afterStop'];
const canonical=x=>Array.isArray(x)?x.map(canonical):x!==null&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
export function expected(handle,phase){
    const wave=phases.indexOf(phase)<2?1:2;
    const settings=JSON.parse(settingsBody(handle,wave,4096).text);
    settings.extension_settings={demo:{owner:handle,notes:['合成',wave]}};
    const {body}=chatBody(handle,1);
    if(wave===2)body.chat.push(...chatBody(handle,2).body.chat.slice(1));
    return {settings,body};
}
export const semantic=x=>stamp(JSON.stringify(canonical(x)));
export function verifyReceipts(receipts){
    assert.equal(receipts.length,handles.length*phases.length,'incomplete account/phase matrix');
    for(const handle of handles){
        let previous;
        for(const phase of phases){
            const matches=receipts.filter(r=>r.handle===handle&&r.phase===phase);
            assert.equal(matches.length,1,'missing or duplicate '+handle+'/'+phase);
            const r=matches[0], {settings,body}=expected(handle,phase);
            assert.equal(r.settings,semantic(settings),'settings custody');
            assert.equal(r.chat,semantic(body.chat),'full chat history custody');
            for(const k of ['diskSettings','diskChat']) assert.match(r[k],/^[a-f0-9]{64}$/);
            if(phase!=='afterStop'){
                assert.equal(r.servedSettings,r.settings,'HTTP settings custody');
                assert.equal(r.servedChat,r.chat,'HTTP chat custody');
            }
            if(phase==='coldRead'||phase==='afterStop'){
                assert.equal(r.diskSettings,previous.diskSettings,'settings file changed at restart/stop');
                assert.equal(r.diskChat,previous.diskChat,'chat file changed at restart/stop');
            }
            previous=r;
        }
    }
}

export function verifyRestartReport(report){
    assert.equal(report.profile,'restart-custody-smoke');
    assert.equal(report.qualifiedSoak,false,'a restart is not uninterrupted qualification');
    assert.match(report.binaryHash,/^[a-f0-9]{64}$/);
    assert.equal(report.processes.length,2,'two completed process lifetimes required');
    for(const p of report.processes){
        assert.ok(Number.isSafeInteger(p.pid)&&p.pid>0,'invalid subject PID');
        assert.equal(p.stopMode,'sigterm');assert.equal(p.exitCode,0);
    }
    assert.notEqual(report.processes[0].pid,report.processes[1].pid,'same process cannot witness a fresh start');
    verifyReceipts(report.receipts);
}

async function post(session,route,body){
    const r=await session.post(route,body);assert.equal(r.status,200,route);return r.body;
}
async function activity(subject,sessions,phase,save){
    return Promise.all(handles.map(async handle=>{
        const {settings,body}=expected(handle,phase);
        const dir=path.join(subject.dataRoot,handle);
        const session=sessions?.get(handle);
        if(save){
            await post(session,'/api/settings/save',settings);
            await post(session,'/api/chats/save',body);
        }
        const rawSettings=await fs.readFile(path.join(dir,'settings.json'));
        const rawChat=await fs.readFile(path.join(dir,'chats','M5Card','m5.jsonl'));
        const receipt={handle,phase,settings:semantic(JSON.parse(rawSettings)),
            chat:semantic(rawChat.toString('utf8').trimEnd().split('\n').map(line=>JSON.parse(line))),
            diskSettings:stamp(rawSettings),diskChat:stamp(rawChat)};
        if(session){
            const settingsReply=await post(session,'/api/settings/get',{});
            receipt.servedSettings=semantic(JSON.parse(settingsReply.settings));
            receipt.servedChat=semantic(await post(session,'/api/chats/get',{avatar_url:body.avatar_url,file_name:body.file_name}));
        }
        return receipt;
    }));
}
async function run(binary,output){
    if(process.platform!=='linux')throw Error('SIGTERM restart smoke requires Linux');
    const report={profile:'restart-custody-smoke',qualifiedSoak:false,status:'running',receipts:[],processes:[]};
    await fs.writeFile(output,JSON.stringify(report),{flag:'wx'});
    const work=await fs.mkdtemp(path.join(os.tmpdir(),'gotavern-restart-custody-'));
    let subject;
    async function stop(){
        const {stopMode}=await stopSubject(subject);
        assert.equal(stopMode,'sigterm');assert.equal(subject.child.exitCode,0);
        report.processes.push({pid:subject.child.pid,stopMode,exitCode:subject.child.exitCode});
    }
    try{
        report.binaryHash=stamp(await fs.readFile(binary));
        subject=await bootSubject({binary,workRoot:work});
        const install=subject.installPath,configHash=stamp(await fs.readFile(subject.configPath));
        let sessions=await provisionUsers({origin:subject.origin,dataRoot:subject.dataRoot,handles});
        report.receipts.push(...await activity(subject,sessions,'beforeStop',true));
        await stop();
        subject=await startInstalledSubject(subject);
        assert.notEqual(subject.child.pid,report.processes[0].pid);
        assert.equal(stamp(await fs.readFile(install)),report.binaryHash);
        assert.equal(stamp(await fs.readFile(subject.configPath)),configHash);
        sessions=await loginExistingUsers(subject.origin,handles);
        report.receipts.push(...await activity(subject,sessions,'coldRead',false));
        report.receipts.push(...await activity(subject,sessions,'continued',true));
        await stop();
        report.receipts.push(...await activity(subject,null,'afterStop',false));
        verifyRestartReport(report);report.status='passed';
    }catch(error){report.status='failed';report.error=String(error);throw error;}
    finally{
        if(subject&&subject.child.exitCode===null&&subject.child.signalCode===null)await stopSubject(subject);
        await fs.writeFile(output,JSON.stringify(report,null,2)+'\n');
        await fs.rm(work,{recursive:true,force:true});
    }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
    assert.equal(process.argv.length,4,'usage: node restart-custody.mjs BINARY NEW_REPORT');
    await run(path.resolve(process.argv[2]),path.resolve(process.argv[3]));
}
