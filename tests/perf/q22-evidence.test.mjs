import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readSoakPlan, assessEvidence, evidenceFailures } from './q22-evidence.mjs';

const plan = readSoakPlan({ Q22_SOAK_MS: '20', Q22_SOAK_SAMPLE_MS: '10' });
const make = () => ({
    rounds: 1, requestsPerRound: 2,
    samples: ['pinned','gotavern'].map(subject => ({ subject, round: 0, failure: null, bootMs: 5,
        latencyVersion:[1,2], latencyRoot:[2,3], rssBytes:[100,120] })),
    soak: ['pinned','gotavern'].map(subject => ({ subject, ...plan, failures:[], series:[1,11].map(atMs => ({
        atMs, rssBytes:100, p95Ms:2, medianMs:1, requests:20,
    })) })),
});
test('complete measured work passes; explicitly disabled soak has no success claim', () => {
    assert.deepEqual(evidenceFailures(assessEvidence(make(),plan,true)), []);
    const r = make(); delete r.soak;
    const a = assessEvidence(r,readSoakPlan({ Q22_SOAK_MS:'0' }),true);
    assert.equal('soakCompleted' in a, false);
    assert.deepEqual(evidenceFailures(a), []);
});
test('invalid time settings do not silently disable or hang measurements', () => {
    for (const e of [{Q22_SOAK_MS:'NaN'}, {Q22_SOAK_MS:'-1'}, {Q22_SOAK_MS:''}, {Q22_SOAK_SAMPLE_MS:'0'},
        {Q22_SOAK_MS:'1',Q22_SOAK_SAMPLE_MS:'2'}]) assert.throws(() => readSoakPlan(e), /Q22/);
});
for (const [name, alter, required] of [
    ['missing soak',r=>delete r.soak,'soakCompleted'],
    ['same failed burst in each arm',r=>r.soak.forEach(e=>e.failures.push('HTTP failed')),'soakCompleted'],
    ['two copies of the same arm',r=>{r.soak[1].subject='pinned';},'soakCompleted'],
    ['both equally empty',r=>r.soak.forEach(e=>e.series=[]),'soakSeriesMatch'],
    ['both equally short',r=>r.soak.forEach(e=>e.series.pop()),'soakSeriesMatch'],
    ['one short',r=>r.soak[1].series.pop(),'soakSeriesMatch'],
    ['fewer requests in one tick',r=>{r.soak[0].series[0].requests=19;},'soakCompleted'],
    ['no measured p95',r=>{r.soak[1].series[1].p95Ms=null;},'soakCompleted'],
    ['duplicate timestamp',r=>{r.soak[1].series[1].atMs=1;},'soakCompleted'],
    ['equally truncated round root responses',r=>r.samples.forEach(s=>s.latencyRoot.pop()),'sampleCountsMatch'],
    ['failed round',r=>{r.samples[0].failure='error';},'everyRoundAnswered'],
    ['duplicate round number',r=>{r.samples[1].round=1;},'everyRoundAnswered'],
]) test(name, () => {
    const r = make(); alter(r);
    assert.ok(evidenceFailures(assessEvidence(r,plan,true)).includes(required));
});
test('RSS null is permitted off Linux, not evidence for a Linux RSS number', () => {
    const r=make(); r.samples[0].rssBytes[0]=null; r.soak[1].series[0].rssBytes=null;
    assert.deepEqual(evidenceFailures(assessEvidence(r,plan,false)), []);
    assert.deepEqual(evidenceFailures(assessEvidence(r,plan,true)), ['sampleCountsMatch','soakCompleted']);
});
test('dark and light figures keep the historical label but describe the newer explicit seed', async t => {
    const root=fileURLToPath(new URL('../../',import.meta.url));
    const d=await fs.mkdtemp(path.join(os.tmpdir(),'q22-label-')); t.after(()=>fs.rm(d,{recursive:true,force:true}));
    const baseline=JSON.parse(await fs.readFile(path.join(root,'tests/perf/q22-baseline-1.19.0.json'),'utf8'));
    const render=async () => {
        await fs.writeFile(path.join(d,'input.json'),JSON.stringify(baseline));
        execFileSync(process.execPath,[path.join(root,'tools/benchmark-svg.mjs'),'--report',path.join(d,'input.json'),
            '--out',path.join(d,'dark.svg'),'--out-light',path.join(d,'light.svg')],{stdio:'pipe'});
        return Promise.all(['dark','light'].map(s=>fs.readFile(path.join(d,s+'.svg'),'utf8')));
    };
    delete baseline.report.seedConfigSha256;
    for(const svg of await render()) assert.match(svg,/fresh data root, no config.yaml/);
    baseline.report.seedConfigSha256 = 'a'.repeat(64);
    for(const svg of await render()){assert.match(svg,/fresh data root, seeded config/); assert.doesNotMatch(svg,/no config.yaml/);}
    baseline.report.seedConfigSha256='not a digest';
    await assert.rejects(render,/seedConfigSha256/);
});

test('every timed response is a direct 200 with the pinned entity even when a later request changes', async t => {
    const { createServer } = await import('node:http'), { createHash } = await import('node:crypto');
    const { timeRequests } = await import('./q22-evidence.mjs');
    const pin={version:'1.19.1',commit:'a'.repeat(40)}, html='<!DOCTYPE html><title>Pinned fixture</title>';
    const hash=createHash('sha256').update(html).digest('hex'), version=JSON.stringify({pkgVersion:pin.version,gitRevision:pin.commit.slice(0,9)});
    let handler;
    const server=createServer((req,res)=>handler(req,res));
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>new Promise(resolve=>{ server.close(resolve); server.closeAllConnections(); }));
    const port=server.address().port;
    const serve=(status,mime,body,headers={})=>(req,res)=>{res.writeHead(status,{'content-type':mime,...headers});res.end(body);};
    for(const [route,mime,body] of [['/','text/html; charset=utf-8',html],['/version','application/json; charset=utf-8',version]]) {
        handler=serve(200,mime,body);
        assert.equal((await timeRequests(port,route,2,pin,hash)).length,2);
    }
    for(const [route,status,mime,body,msg] of [
        ['/version',302,'application/json',version,/direct 200/],['/',204,'text/html','',/direct 200/],
        ['/',200,'text/html','<html>login</html>',/pinned index/], ['/',200,'application/json',html,/pinned index/],
        ['/version',200,'application/json','{}',/pinned identity/], ['/version',200,'text/plain',version,/serve JSON/],
        ['/version',200,'application/json',JSON.stringify({pkgVersion:pin.version,gitRevision:'bbbbbbbbb'}),/pinned identity/],
    ]) {
        let n=0;
        handler=(req,res)=>(n++===0 ? serve(200,route==='/'?'text/html':'application/json',route==='/'?html:version)
            :serve(status,mime,body,{location:'/'}))(req,res);
        await assert.rejects(timeRequests(port,route,2,pin,hash),msg);
        assert.equal(n,2);
    }
});
