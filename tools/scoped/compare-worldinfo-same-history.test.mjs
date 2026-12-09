// Synthetic comparator tests, not a stock 1.19.1 execution or a formal run.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {compareWorldInfoOnSameHistory as judge,worldDriveSteps} from './compare-worldinfo-same-history.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const upstream='82b64a45c34facbc98ff4b9f33c067d3ccab6a17',candidate='a'.repeat(40);
const body = dto => Buffer.from(JSON.stringify(dto));
const copy = x => Buffer.from(x);
const standard=()=>{
    const starting = Object.fromEntries(['history','character','worldbook','preset','settings'].map(k=>[k,Buffer.from('synthetic '+k)]));
    starting.worldbook=body({entries:{3:{uid:3,position:4,depth:2,role:1,content:'[inside history]'}}});
    const fixture = {upstream, startingSHA256:Object.fromEntries(Object.entries(starting).map(([k,v])=>[k,sha(v)])),
        requestedDepth:2,depthOffset:2,depthRole:'user',neighborRole:'assistant',
        markers:{before:'[opening]',card:'[the card]',after:'[ending]',depth:'[inside history]',user:'[latest ask]',
            forbidden:'[never selected]',neighbor:'[older reply]'}};
    const request={model:'local-fixture',temperature:0.42,messages:[
        {role:'system',content:'[opening]'},{role:'system',content:'[the card]'},{role:'system',content:'[ending]'},
        {role:'user',content:'[inside history]'},{role:'assistant',content:'[older reply]'},{role:'user',content:'[latest ask]'},
    ]};
    const pathInfo={method:'POST',requestPath:'/v1/chat/completions',driveSteps:[...worldDriveSteps]};
    const stock={subject:'stock',upstream,collectorReceipt:sha('test stock'),replySHA256:sha('stock reply'),starting,body:body(request),...pathInfo};
    const go={subject:'go',upstream,candidate,collectorReceipt:sha('test go'),replySHA256:sha('Go reply'),...pathInfo,
        starting:Object.fromEntries(Object.entries(starting).map(([k,v])=>[k,copy(v)])),body:body(request)};
    return {candidate,fixture,stock,go,request};
};

test('both exact compact bodies and their semantic request match',()=>{
    const v=standard(), verdict=judge(v);
    assert.deepEqual(verdict,{semanticEqual:true,bodyEqual:true,match:true,stockBodySHA256:sha(v.stock.body),goBodySHA256:sha(v.go.body)});
});
test('same semantics but a byte difference does not qualify',()=>{
    const v=standard(), {model,temperature,messages}=v.request;
    v.go.body=body({messages,temperature,model});
    const result=judge(v);
    assert.equal(result.semanticEqual,true);
    assert.equal(result.bodyEqual,false);
    assert.equal(result.match,false);
});
test('non-message parameters remain significant',()=>{
    const v=standard();
    v.go.body=body({...v.request,temperature:0.71});
    assert.equal(judge(v).semanticEqual,false);
    v.go.body=body({...v.request,optional:null});
    assert.equal(judge(v).match,false);
});
test('both captures folding the worldbook sandwich into one system message fail',()=>{
    const v=standard();
    v.request.messages.splice(0,3,{role:'system',content:'[opening] [the card] [ending]'});
    v.stock.body=v.go.body=body(v.request);
    assert.throws(()=>judge(v),/stock: before and after must occupy different messages/);
});
test('both captures putting a separate system row after at-depth injection fail',()=>{
    const v=standard();
    // Keep the expected distance, both designated neighbor/last rows and roles.
    v.fixture.depthOffset=3;
    v.request.messages.splice(5,0,{role:'system',content:'unexpected late system row'});
    v.stock.body=v.go.body=body(v.request);
    assert.throws(()=>judge(v),/stock: atDepth must follow the last system message/);
});
test('same wrong at-depth role on both sides does not pass',()=>{
    const v=standard();
    v.request.messages[3].role='system';
    v.stock.body=v.go.body=body(v.request);
    assert.throws(()=>judge(v),/stock: atDepth role/);
});
test('same wrong at-depth placement on both sides does not pass',()=>{
    const v=standard();
    v.request.messages.splice(4,0,{role:'assistant',content:'unwanted extra row'});
    v.stock.body=v.go.body=body(v.request);
    assert.throws(()=>judge(v),/stock: atDepth distance/);
});
test('cannot copy the receipt, change baseline or start on other data',()=>{
    let v=standard(); v.go.collectorReceipt=v.stock.collectorReceipt;
    assert.throws(()=>judge(v),/copied collector receipt/);
    v=standard();v.go.candidate='b'.repeat(40);
    assert.throws(()=>judge(v),/candidate mismatch/);
    v=standard();v.stock.upstream='06bde939fb1e9c4c8d8641d810f0a916b5bce127';
    assert.throws(()=>judge(v),/stock capture pin mismatch/);
    v=standard();v.go.starting.history=Buffer.from('other history');
    assert.throws(()=>judge(v),/starting history mismatch/);
});
test('a duplicate required marker is not equivalent to one occurrence',()=>{
    const v=standard();v.request.messages[3].content+=' [inside history]';
    v.go.body=body(v.request);
    assert.throws(()=>judge(v),/go: atDepth must occur exactly once/);
});
test('raw JSON with repeated keys or unreadable bytes is rejected',()=>{
    let v=standard();
    v.stock.body=Buffer.from(v.stock.body.toString().replace('{"model"','{"model":"shadow","model"'));
    assert.throws(()=>judge(v),/ambiguous request JSON/);
    v=standard();v.go.body=Buffer.from('{bad request');
    assert.throws(()=>judge(v),/invalid request JSON/);
    v=standard();v.go.body=Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),v.go.body]);
    assert.throws(()=>judge(v),/invalid request JSON/);
});


test('both captures with the same wrong starting book depth still fail after matching its digest',()=>{
    const v=standard();
    const altered=body({entries:{3:{uid:3,position:4,depth:1,role:1,content:'[inside history]'}}});
    v.stock.starting.worldbook=altered;v.go.starting.worldbook=altered;v.fixture.startingSHA256.worldbook=sha(altered);
    assert.throws(()=>judge(v),/stock: starting worldbook requested depth/);
});
test('missing actual steps, copied reply and wrong request target are distinct refusals',()=>{
    let v=standard();v.go.driveSteps=worldDriveSteps.slice(0,-1);
    assert.throws(()=>judge(v),/go: incomplete actual drive/);
    v=standard();v.go.replySHA256=v.stock.replySHA256;
    assert.throws(()=>judge(v),/model replies do not distinguish/);
    v=standard();v.go.requestPath='/not-the-model';
    assert.throws(()=>judge(v),/go: wrong captured path/);
});
