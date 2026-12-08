import assert from 'node:assert/strict';
import test from 'node:test';
import {expected,semantic,verifyRestartReport} from './restart-custody.mjs';

// Pure synthetic control data for the evidence validator, not a process receipt.
function control(){
    const receipts=[];
    for(let n=0;n<8;n++){
        const handle='custody'+n;
        for(const phase of ['beforeStop','coldRead','continued','afterStop']){
            const {settings,body}=expected(handle,phase);
            const a=semantic(settings),b=semantic(body.chat);
            receipts.push({handle,phase,settings:a,chat:b,diskSettings:a,diskChat:b,...(phase==='afterStop'?{}:{servedSettings:a,servedChat:b})});
        }
    }
    return {profile:'restart-custody-smoke',qualifiedSoak:false,binaryHash:'4'.repeat(64),processes:[12,14].map(pid=>({pid,stopMode:'sigterm',exitCode:0})),receipts};
}
test('custody receipt matrix requires both lifetimes and each account before and after writes',()=>{
    assert.doesNotThrow(()=>verifyRestartReport(control()));
    for(const [why,mutate] of [
        ['missing cold read',r=>r.receipts.splice(1,1)],
        ['duplicate receipt hiding omission',r=>{r.receipts[1]=r.receipts[0]}],
        ['another account returned',r=>{r.receipts[1].servedSettings=r.receipts[5].settings}],
        ['previous chat lost after append',r=>{r.receipts[2].chat=semantic(expected('custody0','continued').body.chat.slice(-2))}],
        ['same content but rewritten bytes at stop',r=>{r.receipts[3].diskChat='0'.repeat(64)}],
        ['cold read replaced by disk-only lookup',r=>{delete r.receipts[1].servedChat}],
        ['no graceful second exit',r=>{r.processes[1].stopMode='sigkill'}],
        ['not a fresh process',r=>{r.processes[1].pid=r.processes[0].pid}],
        ['unsafe classification',r=>{r.qualifiedSoak=true}],
    ]){
        const r=control();mutate(r);assert.throws(()=>verifyRestartReport(r),undefined,why);
    }
});
