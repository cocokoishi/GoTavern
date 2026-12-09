import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {handoffDeparture} from '../../tools/scoped/browser-handoff-departure.mjs';
function fixture(){
    const p=new EventEmitter(), work=[];
    p.dialog=type=>p.emit('dialog',{type:()=>type,accept:async()=>work.push('accept '+type),dismiss:async()=>work.push('dismiss '+type)});
    p.url=()=>'about:blank';p.goto=async()=>p.dialog('beforeunload');
    return {p,work,depart:handoffDeparture(p)};
}
test('affirm only intentional beforeunload',async()=>{const {p,work,depart}=fixture();await depart();assert.deepEqual(work,['accept beforeunload']);p.dialog('beforeunload');await assert.rejects(depart(),/unexpected native dialog: beforeunload/);assert.equal(work[1],'dismiss beforeunload');});
test('unexpected native prompt even during departure fails after dismissal',async()=>{const {p,work,depart}=fixture();p.goto=async()=>p.dialog('prompt');await assert.rejects(depart(),/unexpected native dialog: prompt/);assert.deepEqual(work,['dismiss prompt']);});
test('navigation failure is not swallowed and does not leave acceptance armed',async()=>{const {p,work,depart}=fixture();p.goto=async()=>{throw Error('cannot navigate');};await assert.rejects(depart(),/cannot navigate/);p.dialog('beforeunload');assert.deepEqual(work,['dismiss beforeunload']);});
test('failed native acknowledgement remains a failed browser proof', async()=>{
    const {p,depart}=fixture();
    p.goto=async()=>p.emit('dialog',{type:()=>'beforeunload',accept:async()=>{throw Error('browser rejected acknowledgement');}});
    await assert.rejects(depart(),/browser rejected acknowledgement/);
});
