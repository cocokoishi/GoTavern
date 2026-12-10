import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const original = JSON.parse(fs.readFileSync(path.join(root, 'tests/perf/q22-baseline.json')));

function record(t, report, {runId = '1', commit = '1'.repeat(40)} = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q22-record-control-'));
    t.after(() => fs.rmSync(dir,{ recursive:true, force:true }));
    const q = path.join(dir,'report.json'), out = path.join(dir,'baseline.json');
    fs.writeFileSync(q, JSON.stringify(report));
    const result = spawnSync(process.execPath, [path.join(root,'tools/record-perf-baseline.mjs'),
        '--q22',q,'--out',out,'--no-host','--run-id',runId,'--commit',commit],{encoding:'utf8'});
    return { status:result.status, err:result.stderr, baseline:fs.existsSync(out)?JSON.parse(fs.readFileSync(out)):null };
}
function fresh() {
    const report={schemaVersion:2,measurement:{runId:'1',commit:'1'.repeat(40),goVersion:'1.27.3',
        binaryCommit:'1'.repeat(40),binaryClean:true,binarySha256:'2'.repeat(64),
        host:{runnerImage:'synthetic',runnerOs:'Linux',runnerArch:'X64',kernel:'example',nodeVersion:'v24',cpuCount:4,totalMemoryBytes:10000}},
        upstream:{version:fs.readFileSync(path.join(root,'upstream/SILLYTAVERN_VERSION'),'utf8').trim(),
            commit:fs.readFileSync(path.join(root,'upstream/SILLYTAVERN_COMMIT'),'utf8').trim()},
        indexHtmlSha256:createHash('sha256').update(fs.readFileSync(path.join(root,'upstream/public/index.html'))).digest('hex'),rounds:2,requestsPerRound:3,runnerImage:'synthetic',samples:[],summary:{},soak:[],
        asserted:{everyRoundAnswered:true,sampleCountsMatch:true,soakCompleted:true,soakSeriesMatch:true,soakElapsedMatch:true}};
    for (const subject of ['pinned','gotavern']) {
        for (let round=0;round<2;round++) report.samples.push({subject,round,bootMs:5,rssBytes:[100,122],
            latencyVersion:[1,2,3],latencyRoot:[2,3,4],failure:null});
        report.summary[subject]={rounds:2,failures:[],bootMsMedian:5,rssBytesMedian:111,
            versionMedianMs:2,rootMedianMs:3,versionP95Ms:3,samples:{boot:2,rss:4,version:6,root:6}};
        report.soak.push({subject,windowMs:2500,elapsedMs:2502,sampleEveryMs:1000,series:[0,1000,2000].map(atMs=>
            ({atMs,rssBytes:101,medianMs:3,p95Ms:4,requests:20})),failures:[],rssDriftBytes:0,p95DriftMs:0});
    }
    return report;
}
test('alternate facts are described from the two actual measured arms',t=>{
    const r=record(t,fresh());assert.equal(r.status,0,r.err);
    assert.match(r.baseline.provenance.soakEvidence,/monotonic elapsed/);
    assert.match(r.baseline.provenance.host.source,/measured runner/);
    assert.equal(r.baseline.provenance.goVersion.value,'1.27.3');
    assert.equal(r.baseline.provenance.measuredBy,
        'tests/perf/q22-paired-benchmark.mjs (--rounds 2 --requests 3, 2500-millisecond soak per subject)');
});
for (const [name,breakIt,reason] of [
    ['truncated clock',r=>r.soak[0].elapsedMs=2499,/soakElapsedMatch/],
    ['missing observed clock',r=>delete r.soak[1].elapsedMs,/soakElapsedMatch/],
    ['implausibly bunched samples',r=>r.soak[0].series.forEach((s,i)=>{s.atMs=i;}),/soakElapsedMatch/],
    ['sample after clock stopped',r=>r.soak[1].series.at(-1).atMs=9999,/soakElapsedMatch/],
    ['historical downgrade',r=>r.schemaVersion=1,/paired-job/],
    ['different job run',r=>r.measurement.runId='2',/paired-job/],
    ['different source SHA',r=>r.measurement.commit='2'.repeat(40),/paired-job/],
    ['unrelated compiled binary',r=>r.measurement.binaryCommit='2'.repeat(40),/paired-job/],
    ['uncommitted compiled binary',r=>r.measurement.binaryClean=false,/paired-job/],
    ['no measured executable digest',r=>delete r.measurement.binarySha256,/paired-job/],
    ['missing measured toolchain',r=>delete r.measurement.goVersion,/paired-job/],
    ['different reference index',r=>r.indexHtmlSha256='0'.repeat(64),/pinned product/],
    ['failed flag', r=>r.asserted.soakCompleted=false, /soakCompleted/],
    ['missing flag', r=>delete r.asserted.soakSeriesMatch, /soakSeriesMatch/],
    ['only the pinned arm, repeated',r=>r.soak[1].subject='pinned',/soakSeriesMatch/],
    ['different windows',r=>r.soak[1].windowMs=9999,/soakCompleted/],
    ['failure in an otherwise complete burst',r=>r.soak[1].failures.push('test-only'),/soakCompleted/],
    ['missing one sample per arm',r=>r.soak.forEach(e=>e.series.pop()),/soakSeriesMatch/],
    ['headline differs from the actual medians',r=>r.summary.gotavern.versionMedianMs=2.1,/versionMedianMs/],
    ['summary sample count wrong',r=>r.summary.gotavern.samples.root=1,/rootMedianMs/],
    ['drift differs from endpoints',r=>r.soak[0].rssDriftBytes=25,/drift/],
    ['scout omitted the soak',r=>delete r.soak,/both measured soak arms/],
]) test(name,t=>{const r=fresh();breakIt(r);const out=record(t,r);assert.notEqual(out.status,0);
    assert.equal(out.baseline,null);assert.match(out.err,reason);});
test('current committed baseline remains readable with the exact historical method and raw measurements',t=>{
    const bad=record(t,original.report);assert.notEqual(bad.status,0);
    const out=record(t,original.report,original.provenance);assert.equal(out.status,0,out.err);
    assert.match(out.baseline.provenance.soakEvidence,/configured window only/);
    assert.equal(out.baseline.provenance.measuredBy,original.provenance.measuredBy);
    assert.deepEqual(out.baseline.report,original.report);
});
