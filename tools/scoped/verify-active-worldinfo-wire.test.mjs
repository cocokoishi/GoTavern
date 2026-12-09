import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {projectActiveWorldInfo} from './verify-active-worldinfo-wire.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const candidate='a'.repeat(40),binarySHA256='b'.repeat(64);
const contract=JSON.parse(readFileSync(new URL('../../tests/browser/worldinfo-same-history-1.19.1-contract.json',import.meta.url)));
const expectations={pin:contract.baseline,candidate,binarySHA256};
function synthetic() {
    const raw=Buffer.from('{"messages":[{"role":"user","content":"synthetic comparator test"}]}');
    const bodySHA256=sha(raw);
    const startingSHA256=Object.fromEntries(['history','character','settings','preset','worldbook'].map(k=>[k,sha(k)]));
    return {scenario:'worldinfo-same-history',goCommit:candidate,stock:expectations.pin.commit,
        goBinarySHA256:binarySHA256,browser:'141.0.7390.37',phases:{
            distinctCollectors:true,wireBodiesBase64:['stock','go'].map(subject=>({subject,body:raw.toString('base64')})),
            verdict:{semanticEqual:true,bodyEqual:true,match:true,stockBodySHA256:bodySHA256,goBodySHA256:bodySHA256},
            requestedDepth:2,depthOffset:2,startingSHA256,
            controlsRejected:[...contract.controlsRejected],
            reports:['stock','go'].map(backend=>({backend,bodySHA256,initialJSONL:startingSHA256.history})),
            driveReceipts:['stock','go'].map(subject=>({subject,method:'POST',requestPath:'/v1/chat/completions',
                collectorReceipt:sha(subject+'collector'),replySHA256:sha(subject+' reply'),driveSteps:[...contract.driveSteps]})),
        }};
}
test('project actual body digests and observed drive without including host-dependent identifiers',()=>{
    const r=synthetic(),p=projectActiveWorldInfo(r,expectations);
    assert.equal(p.bodySHA256,r.phases.verdict.stockBodySHA256);
    assert.equal(p.worldbookSHA256,r.phases.startingSHA256.worldbook);
    assert.equal(p.baseline.version,'1.19.1');
    assert.equal('candidate' in p,false);
    assert.equal(p.replies.length,2);
});
test('refuse a stale candidate and wrong binary before projection',()=>{
    let r=synthetic();r.goCommit='c'.repeat(40);
    assert.throws(()=>projectActiveWorldInfo(r,expectations),/wrong captured candidate/);
    r=synthetic();r.goBinarySHA256='d'.repeat(64);
    assert.throws(()=>projectActiveWorldInfo(r,expectations),/wrong captured binary digest/);
});
test('re-read raw bytes rather than trusting an optimistic report hash',()=>{
    let r=synthetic();r.phases.wireBodiesBase64[1].body=Buffer.from('different').toString('base64');
    assert.throws(()=>projectActiveWorldInfo(r,expectations),/raw model POST bodies differ/);
    r=synthetic();r.phases.wireBodiesBase64.forEach(x=>{x.body=Buffer.from('same other raw body').toString('base64');});
    assert.throws(()=>projectActiveWorldInfo(r,expectations),/unchecked raw verdict/);
});
test('missing named control, copied receipt and missing final drive checkpoint are not qualification',()=>{
    let r=synthetic();r.phases.controlsRejected.pop();
    assert.throws(()=>projectActiveWorldInfo(r,expectations),/mutation controls incomplete/);
    r=synthetic();r.phases.driveReceipts[1].collectorReceipt=r.phases.driveReceipts[0].collectorReceipt;
    assert.throws(()=>projectActiveWorldInfo(r,expectations),/duplicate ingress receipt/);
    r=synthetic();r.phases.driveReceipts[1].driveSteps.pop();
    assert.throws(()=>projectActiveWorldInfo(r,expectations),/incomplete drive/);
});
