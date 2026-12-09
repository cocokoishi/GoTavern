// Deterministic active receipt projection. Keep the historical 1.19.0
// comparison immutable. Do not compare ephemeral PIDs, ports or chat dates.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {readUpstreamPin} from '../lib/upstream-pin.mjs';
import {worldDriveSteps} from './compare-worldinfo-same-history.mjs';

const root=path.resolve(import.meta.dirname,'../..');
const sha=b=>createHash('sha256').update(b).digest('hex');
const digest=/^[a-f0-9]{64}$/;
const subjects=['stock','go'];
const controls=[
    'joint wrong role','move depth one position','swap before and after',
    'drop depth','move depth inside system block','merge the distinct system slots',
    'one subject changes non-message request bytes',
];

export function projectActiveWorldInfo(report,{pin,candidate,binarySHA256}) {
    assert.equal(report?.scenario,'worldinfo-same-history','wrong active-world scenario');
    assert.match(candidate ?? '',/^[a-f0-9]{40}$/,'missing exact candidate');
    assert.equal(report.goCommit,candidate,'wrong captured candidate');
    assert.equal(pin.version,'1.19.1','this projection is for the active 1.19.1 contract');
    assert.equal(report.stock,pin.commit,'wrong captured stock pin');
    assert.match(binarySHA256 ?? '',digest,'missing expected candidate binary digest');
    assert.equal(report.goBinarySHA256,binarySHA256,'wrong captured binary digest');
    assert.match(report.browser,/^\d+\.\d+\.\d+\.\d+$/,'missing actual Chromium version');
    const result=report.phases;
    assert.equal(result.distinctCollectors,true,'requests must come from separate local listeners');
    const wire=result.wireBodiesBase64;
    assert.deepEqual(wire?.map(x=>x.subject),subjects,'both tracked POST byte captures are required');
    const bytes=wire.map(({body,subject})=>{
        assert.match(body ?? '',/^[A-Za-z0-9+/]+={0,2}$/,subject+': missing compact base64 wire');
        const b=Buffer.from(body,'base64');
        assert.equal(b.toString('base64'),body,subject+': invalid base64 wire');
        return b;
    });
    assert.ok(bytes[0].equals(bytes[1]),'raw model POST bodies differ');
    const bodySHA256=sha(bytes[0]);
    assert.deepEqual(result.verdict,{semanticEqual:true,bodyEqual:true,match:true,
        stockBodySHA256:bodySHA256,goBodySHA256:bodySHA256},'unchecked raw verdict');
    assert.deepEqual(result.controlsRejected,controls,'live named mutation controls incomplete');
    assert.equal(result.requestedDepth,2,'wrong measured starting request depth');
    assert.equal(result.depthOffset,2,'wrong measured wire depth');
    const starting=result.startingSHA256;
    for(const key of ['history','character','worldbook','preset','settings']) assert.match(starting?.[key] ?? '',digest,'missing observed '+key+' digest');
    assert.deepEqual(result.reports?.map(r=>r.backend),subjects,'wrong observed backend sequence');
    for(const r of result.reports) {
        assert.equal(r.bodySHA256,bodySHA256,'reported digest does not match the received bytes');
        assert.equal(r.initialJSONL,starting.history,'reported history differs from matched starting history');
    }
    const drives=result.driveReceipts;
    assert.deepEqual(drives?.map(r=>r.subject),subjects,'both independent drive receipts needed');
    for(const leg of drives) {
        assert.match(leg.collectorReceipt ?? '',digest,leg.subject+': missing collector receipt');
        assert.match(leg.replySHA256 ?? '',digest,leg.subject+': missing rendered+saved reply digest');
        assert.equal(leg.method,'POST',leg.subject+': wrong local method');
        assert.equal(leg.requestPath,'/v1/chat/completions',leg.subject+': wrong local path');
        assert.deepEqual(leg.driveSteps,worldDriveSteps,leg.subject+': incomplete drive');
    }
    assert.notEqual(drives[0].collectorReceipt,drives[1].collectorReceipt,'duplicate ingress receipt');
    assert.notEqual(drives[0].replySHA256,drives[1].replySHA256,'no distinct reply evidence');
    return {schemaVersion:1,baseline:{version:pin.version,commit:pin.commit},
        scope:'synthetic same-history stock/Go browser worldbook requests via independent loopback peers',
        worldbookSHA256:starting.worldbook,bodySHA256,requestedDepth:result.requestedDepth,depthOffset:result.depthOffset,
        replies:drives.map(({subject,replySHA256})=>({subject,replySHA256})),
        driveSteps:[...worldDriveSteps],controlsRejected:[...result.controlsRejected]};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
    const [reportPath,binaryPath,candidate,...extra]=process.argv.slice(2);
    assert.ok(reportPath&&binaryPath&&candidate&&!extra.length,'expected receipt, packaged binary and exact candidate');
    const observed=execFileSync('git',['-C',root,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
    assert.equal(observed,candidate,'verification checkout is not the report candidate');
    const metadata=execFileSync('go',['version','-m',binaryPath],{encoding:'utf8'});
    assert.ok(metadata.includes('vcs.revision='+candidate+'\n')&&metadata.includes('vcs.modified=false\n'),'receipt binary lacks exact clean-build provenance');
    const pin=readUpstreamPin(root);
    const report=JSON.parse(await fs.readFile(reportPath,'utf8'));
    const projection=projectActiveWorldInfo(report,{pin,candidate,binarySHA256:sha(await fs.readFile(binaryPath))});
    const expected=await fs.readFile(path.join(root,'tests/browser','worldinfo-same-history-'+pin.version+'-contract.json'),'utf8');
    assert.equal(JSON.stringify(projection,null,2)+'\n',expected,'fresh active worldbook projection differs from committed evidence');
    console.log('Active stock 1.19.1 same-history worldbook bytes, distinct drives and all mutation controls agree.');
}
