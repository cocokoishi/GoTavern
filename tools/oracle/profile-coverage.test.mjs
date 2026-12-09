import test from 'node:test';
import assert from 'node:assert/strict';
import {profileCoverage,incomplete} from './profile-coverage.mjs';
const version='1.19.1';
const make=name=>({name:name+'.json',recorder:'tools/'+name+'.mjs'});
const names=['z','unmapped','alias','owner','recorder','wrongname'];
function run(order){
    return profileCoverage('.',{
        read:()=>({errors:[],scopedProfiles:[{version,upstream:'a'.repeat(40),captures:order.map(make)}]}),
        select:(v,[name])=>{
            if(name==='unmapped')throw Error('no verified scoped recorder for '+v+'/'+name);
            return [{name:name==='wrongname'?'other':name,file:name==='alias'?'old.json':v+'/'+name+'.json',recorder:name==='recorder'?'wrong':make(name).recorder}];
        },
        owner:(_reg,_v,row)=>{if(row.name==='owner')throw Error('owner mismatch');}
    });
}
test('exact, absent, flat alias, recorder, owner and wrong row are distinguished without execution',()=>{
    const report=run(names),p=report.profiles[0];
    assert.deepEqual(report,run([...names].reverse()));
    assert.deepEqual(p.counts,{selectable:1,unmapped:1,mismatch:4});
    assert.deepEqual(p.rows.map(r=>r.reason??r.status),['fixture path mismatch','owner mismatch','recorder mismatch','no verified scoped recorder for 1.19.1/unmapped','plan did not return the requested single row','selectable']);
    assert.equal(incomplete(report),true);
    assert.equal(incomplete(run(['z'])),false);
});
test('malformed evidence is rejected before selection',()=>{
    assert.throws(()=>profileCoverage('.',{read:()=>({errors:['changed bytes']}),select:()=>assert.fail()}),/changed bytes/);
});
