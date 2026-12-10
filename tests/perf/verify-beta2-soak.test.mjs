// Synthetic consistency vectors only; none is elapsed qualification evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { verify } from './verify-beta2-soak.mjs';
const rev='a'.repeat(40), digest='b'.repeat(64), waves=450;
function synthetic(waves=450) {
    const duration=waves*10;
    const keys=['/script.js','/style.css','/lib.js'].flatMap(p=>['GET','HEAD','RANGE'].map(m=>m+' '+p));
    const coverage=Object.fromEntries(keys.map(k=>[k,0])), samples=[];
    let n=0;
    const subject = {pid:55,startTicks:'123456',bootHash:'c'.repeat(64)};
    for(let wave=1;wave<=waves;wave++) {
        for(let i=0;i<(wave%5===0?32:8);i++){ coverage[keys[(wave+i)%9]]++; n++; }
        if(wave===1 || wave%15===0) samples.push({wave,...subject,rssKiB:30000,fds:23,workSeconds:wave*10,workWallSeconds:wave*10});
    }
    const diskClosures=8*(samples.length+1);
    return {schema:5,policy:'beta2-mixed-work-v2',subject,commit:rev,build:{revision:rev,modified:false,version:'v0.1.0-beta.2',os:'linux',arch:'amd64',cgo:'0',trimpath:'true'},binaryHash:digest,requestedSeconds:300,workSeconds:duration,workWallSeconds:duration,
        profile:'qualification',status:'passed',qualifiedSoak:true,errors:[],maxGapSeconds:10,startedAt:new Date(0).toISOString(),updatedAt:new Date((duration+1)*1000).toISOString(),
        seconds:duration+1,waves,staticCoverage:coverage,static:n,http:24*waves+n+diskClosures,diskClosures,samples,
        finish:{wave:waves,...subject,bootHashAfterStop:subject.bootHash,stopMode:'sigterm',exitCode:0,installedHash:digest,persistence:Array.from({length:8},(_,i)=>({handle:'beta2user'+i,settingsBytes:25000,chatMessages:66}))}};
}
const original=synthetic();
test('synthetic internally coherent vector; not proof that a run occurred',()=>assert.equal(verify(original,rev,digest).waves,waves));
test('coherent 449-wave run cannot qualify even with a long observation', () => {
    assert.throws(()=>verify(synthetic(449),rev,digest), /insufficient completed workload waves/);
});
test('diagnostics with ten full cycles still cannot qualify', () => {
    assert.throws(()=>verify({...original,profile:'smoke',qualifiedSoak:false},rev,digest), /unqualified/);
});
const mutations={
    revision:r=>r.commit='f'.repeat(40), dirty:r=>r.build.modified=true, build:r=>r.build.revision='f'.repeat(40), binary:r=>r.binaryHash='f'.repeat(64),
    unstamped:r=>r.build.version='0.0.0-dev', otherArch:r=>r.build.arch='arm64', otherOS:r=>r.build.os='darwin',
    cgo:r=>r.build.cgo='1', trimpath:r=>delete r.build.trimpath,
    requested:r=>r.requestedSeconds=4, mono:r=>r.workSeconds=299.999, wall:r=>r.workWallSeconds=299.999,
    policy:r=>delete r.policy, wrongPolicy:r=>r.policy='elapsed-v1', oldSchema:r=>r.schema=4,
    schema:r=>r.schema=3, profile:r=>r.profile='smoke', status:r=>r.status='running', qualified:r=>r.qualifiedSoak=false, errors:r=>r.errors.push('fault'),
    gap:r=>r.maxGapSeconds=20.001, impossibleGap:r=>r.maxGapSeconds=9, clocks:r=>r.workWallSeconds+=21,
    date:r=>r.updatedAt='not a date', early:r=>r.updatedAt=r.startedAt, waves:r=>r.waves--,
    coverage:r=>r.staticCoverage['GET /script.js']++, extra:r=>r.staticCoverage.extra=1, total:r=>r.static++, http:r=>r.http++, disk:r=>r.diskClosures--,
    sample:r=>r.samples.pop(), order:r=>r.samples[5].wave++, pid:r=>r.samples[5].pid++, memory:r=>r.samples[5].rssKiB=0, fd:r=>r.samples[5].fds=0,
    noKernelIdentity:r=>delete r.subject, samePidNewProcess:r=>r.samples[5].startTicks='123457', newBoot:r=>r.samples[5].bootHash='d'.repeat(64),
    rebootAfterStop:r=>r.finish.bootHashAfterStop='d'.repeat(64),
    sampleTime:r=>r.samples[5].workSeconds+=1, sampleWall:r=>r.samples[5].workWallSeconds-=151,
    shutdown:r=>r.finish.stopMode='sigkill', exit:r=>r.finish.exitCode=1, installed:r=>r.finish.installedHash='f'.repeat(64),
    missingPersistence:r=>delete r.finish.persistence, duplicateUser:r=>r.finish.persistence[7].handle='beta2user0', partialChat:r=>r.finish.persistence[7].chatMessages--,
    truncatedSettings:r=>r.finish.persistence[0].settingsBytes=32,
};
for(const [name,mutate] of Object.entries(mutations)) test('rejects '+name,()=>{ const r=structuredClone(original);mutate(r);assert.throws(()=>verify(r,rev,digest)); });
test('external digests may not be omitted or abbreviated',()=>{for(const args of [[rev.slice(0,7),digest],[rev,null],[rev,'f'.repeat(64)]])assert.throws(()=>verify(original,...args));});
