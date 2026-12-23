import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const original = JSON.parse(fs.readFileSync(path.join(root, 'tests/perf/q22-baseline-1.19.0.json')));

function record(t, report, {runId = '1', commit = '1'.repeat(40), flags = []} = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q22-record-control-'));
    t.after(() => fs.rmSync(dir,{ recursive:true, force:true }));
    const q = path.join(dir,'report.json'), out = path.join(dir,'baseline.json');
    fs.writeFileSync(q, JSON.stringify(report));
    const result = spawnSync(process.execPath, [path.join(root,'tools/record-perf-baseline.mjs'),
        '--q22',q,'--out',out,'--no-host','--run-id',runId,'--commit',commit,...flags],{encoding:'utf8'});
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

function beta2Report(commit = '1'.repeat(40), binary = '2'.repeat(64)) {
    const r = fresh();
    Object.assign(r.measurement,{commit,binaryCommit:commit,binaryVersion:'v0.1.0-beta.2',binarySha256:binary,runAttempt:'2'});
    r.rounds=3; r.requestsPerRound=30;
    // The Linux trial in run 51033840193 used this configuration.
    r.seedConfigSha256 = '1e62592d24062e2badd3207e419e5bff5a0b469541ec97edbb8c691ee22e2b2f';
    for (const subject of ['pinned','gotavern']) {
        const first=r.samples.find(s=>s.subject===subject);
        r.samples.push({...structuredClone(first),round:2});
        Object.assign(r.summary[subject],{rounds:3,samples:{boot:3,rss:6,version:90,root:90}});
        const arm=r.soak.find(s=>s.subject===subject);
        Object.assign(arm,{windowMs:600000,sampleEveryMs:30000,elapsedMs:600001,
            series:Array.from({length:20},(_,i)=>({...arm.series[0],atMs:i*30000+1}))});
    }
    for (const row of r.samples) {
        row.latencyVersion=Array(10).fill(row.latencyVersion).flat();
        row.latencyRoot=Array(10).fill(row.latencyRoot).flat();
    }
    // Round two starts with Go. Preserve the order of each subject's
    // rounds even in controls that intentionally disturb the interleave.
    const [n0, n1, g0, g1, n2, g2] = r.samples;
    r.samples = [n0, g0, g1, n1, n2, g2];
    return r;
}
const releaseFlags=['--beta2-linux-sha256','2'.repeat(64),'--beta2-run-attempt','2'];
test('archive-mode baseline identifies the canonical binary, not a paired-RUNID build',t=>{
    const got=record(t,beta2Report(),{flags:releaseFlags});
    assert.equal(got.status,0,got.err);
    assert.equal(got.baseline.provenance.build.sameReleaseBinaryVerified,true);
    assert.equal(got.baseline.provenance.build.binarySha256,releaseFlags[1]);
    const sourceOnly=record(t,beta2Report());
    assert.equal(sourceOnly.status,0,sourceOnly.err);
    assert.equal(sourceOnly.baseline.provenance.build.sameReleaseBinaryVerified,false);
});
for (const [name,edit] of [
    ['different ELF at the same commit',r=>r.measurement.binarySha256='f'.repeat(64)],
    ['generic version at the same commit',r=>r.measurement.binaryVersion='paired-1'],
    ['old attempt of the same run',r=>r.measurement.runAttempt='1'],
    ['another architecture',r=>r.measurement.host.runnerArch='ARM64'],
    ['another system',r=>r.measurement.host.runnerOs='Windows'],
    ['short diagnostic timing',r=>r.soak.forEach(a=>a.windowMs=5000)],
    ['short request series',r=>r.requestsPerRound=29],
]) test('archive mode rejects '+name,t=>{
    const r=beta2Report();edit(r);
    const got=record(t,r,{flags:releaseFlags}); assert.notEqual(got.status,0);
    assert.equal(got.baseline,null);
});
for (const [name, edit, reason] of [
    ['missing seed', r => { delete r.seedConfigSha256; }, /Beta 2 Q22 configuration/],
    ['different valid seed digest', r => { r.seedConfigSha256 = 'f'.repeat(64); }, /Beta 2 Q22 configuration/],
    ['fixed start order', r => { [r.samples[2], r.samples[3]] = [r.samples[3], r.samples[2]]; }, /Beta 2 Q22 subject order/],
    ['one subject at a time', r => { r.samples.sort((a, b) => a.subject.localeCompare(b.subject)); }, /Beta 2 Q22 subject order/],
]) test('archive mode rejects ' + name + ' despite identical medians', t => {
    const r = beta2Report();
    edit(r);
    const got = record(t, r, { flags: releaseFlags });
    assert.notEqual(got.status, 0, name);
    assert.match(got.err, reason);
    assert.equal(got.baseline, null);
});
test('archive verifier binds the same-SHA selected remote run/attempt to extracted binary and refuses mismatches',
    {skip:process.platform!=='linux'},t=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'q22-archive-route-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const sha=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).stdout.trim();
    const repo='fixture/repo', bytes=Buffer.from('synthetic test archive member'); const raw=path.join(dir,'q22-paired-benchmark.json');
    fs.writeFileSync(raw,JSON.stringify(beta2Report(sha,createHash('sha256').update(bytes).digest('hex'))));
    const archive=path.join(dir,'linux.tar.gz'), evidence=path.join(dir,'gates.json'), meta=path.join(dir,'meta.json');
    function pack(member) {
        fs.writeFileSync(path.join(dir,'gotavern'),member);
        assert.equal(spawnSync('tar',['-czf',archive,'-C',dir,'./gotavern']).status,0);
    }
    pack(bytes);
    const gates={judgedSha:sha,repo,publishable:true,runsFixture:null,gates:[{workflow:'GoTavern smoke metrics',event:'workflow_dispatch',verdict:'success',headSha:sha,runId:1}]};
    const api={id:1,head_sha:sha,repository:{full_name:repo,id:79},path:'.github/workflows/smoke-metrics.yml',event:'workflow_dispatch',status:'completed',conclusion:'success',run_attempt:2};
    const z=path.join(dir,'artifact.zip'), listing=path.join(dir,'list.json');
    assert.equal(spawnSync('zip',['-jq',z,raw]).status,0);
    const art={id:91,name:'q22-paired-benchmark',expired:false,expires_at:'2099-04-07T08:12:00Z',
        digest:'sha256:'+createHash('sha256').update(fs.readFileSync(z)).digest('hex'),
        workflow_run:{id:1,head_sha:sha,repository_id:79,head_repository_id:79}};
    const writeList=(rows)=>fs.writeFileSync(listing,JSON.stringify({total_count:rows.length,artifacts:rows}));
    writeList([art]);fs.writeFileSync(evidence,JSON.stringify(gates));fs.writeFileSync(meta,JSON.stringify(api));
    fs.writeFileSync(path.join(dir,'gh'),`#!/bin/sh
set -eu
if [ "$1" = api ] && [ "$2" = repos/fixture/repo/actions/runs/1 ]; then cat "$Q22_META"
elif [ "$1" = api ] && [ "$2" = 'repos/fixture/repo/actions/runs/1/artifacts?name=q22-paired-benchmark&per_page=100' ]; then cat "$Q22_LIST"
elif [ "$1" = api ] && [ "$2" = repos/fixture/repo/actions/artifacts/91/zip ]; then cat "$Q22_ZIP"
else exit 1; fi
`,{mode:0o755});
    let times=0;
    const invoke=()=>{
        const dest=path.join(dir,'out'+(++times));
        const p=spawnSync('bash',[path.join(root,'scripts/check-beta2-paired-archive.sh'),sha,archive,evidence,dest],
            {env:{...process.env,PATH:dir+':'+process.env.PATH,GITHUB_REPOSITORY:repo,Q22_ZIP:z,Q22_META:meta,Q22_LIST:listing},encoding:'utf8'});
        return {status:p.status,err:p.stderr,wrote:fs.existsSync(dest),baseline:p.status===0?JSON.parse(fs.readFileSync(dest)):null};
    };
    let v=invoke();assert.equal(v.status,0,v.err);assert.equal(v.wrote,true);
    assert.equal(v.baseline.provenance.archiveBinding.archiveSha256,createHash('sha256').update(fs.readFileSync(archive)).digest('hex'));
    assert.equal(v.baseline.provenance.archiveBinding.rawQ22Sha256,createHash('sha256').update(fs.readFileSync(raw)).digest('hex'));
    assert.deepEqual(v.baseline.provenance.archiveBinding.actionsArtifact,
        {repository:repo,id:'91',digest:art.digest,expiresAt:art.expires_at});
    for(const [name,rows] of Object.entries({
        expired:[{...art,expired:true}],pastExpiry:[{...art,expires_at:'2001-01-01T00:00:00Z'}],
        mismatchDigest:[{...art,digest:'sha256:'+'a'.repeat(64)}],missingDigest:[{...art,digest:null}],
        wrongName:[{...art,name:'other'}],duplicate:[art,art],missing:[],
        differentCommit:[{...art,workflow_run:{...art.workflow_run,head_sha:'f'.repeat(40)}}],
        differentRun:[{...art,workflow_run:{...art.workflow_run,id:31}}],
        differentRepo:[{...art,workflow_run:{...art.workflow_run,repository_id:31}}],
        differentSourceRepo:[{...art,workflow_run:{...art.workflow_run,head_repository_id:31}}],
    })){
        writeList(rows);const r=invoke();assert.notEqual(r.status,0,name);assert.equal(r.wrote,false,name);
    }
    writeList([art]);
    fs.writeFileSync(evidence,JSON.stringify({...gates,runsFixture:'--runs-json'}));
    v=invoke();assert.notEqual(v.status,0);assert.equal(v.wrote,false);
    fs.writeFileSync(evidence,JSON.stringify(gates));
    for(const [key,val] of [['path','.github/workflows/other.yml'],['run_attempt',3],['event','schedule'],['conclusion','failure'],['id',2],['head_sha','0'.repeat(40)]]){
        fs.writeFileSync(meta,JSON.stringify({...api,[key]:val}));v=invoke();
        assert.notEqual(v.status,0,key);assert.equal(v.wrote,false,key);
    }
    fs.writeFileSync(meta,JSON.stringify(api));pack(Buffer.from('different bytes'));
    v=invoke();assert.notEqual(v.status,0);assert.equal(v.wrote,false);
    pack(bytes);fs.writeFileSync(evidence,JSON.stringify({...gates,gates:[...gates.gates,...gates.gates]}));
    v=invoke();assert.notEqual(v.status,0);assert.equal(v.wrote,false);
});

test('the two package figures identify the raw run and show slower and heavier measurements honestly', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q22-render-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const input = path.join(dir, 'raw.json');
    const dark = path.join(dir, 'dark.svg'), light = path.join(dir, 'light.svg');
    const draw = raw => {
        fs.writeFileSync(input, JSON.stringify(raw));
        return spawnSync(process.execPath, [path.join(root, 'tools/benchmark-svg.mjs'),
            '--report', input, '--out', dark, '--out-light', light,
            '--run-id', '1', '--commit', '1111111'], { encoding: 'utf8' });
    };
    // Synthetic layout data, never used as measurements.
    const raw = fresh();
    raw.seedConfigSha256 = '3'.repeat(64);
    raw.summary.gotavern.bootMsMedian = 10;
    raw.summary.gotavern.rssBytesMedian = 333;
    raw.summary.gotavern.versionMedianMs = 1;
    const result = draw(raw);
    assert.equal(result.status, 0, result.stderr);
    for (const file of [dark, light]) {
        const svg = fs.readFileSync(file, 'utf8');
        assert.ok(svg.includes('SillyTavern ' + raw.upstream.version));
        assert.match(svg, /2\.00-fold slower/);
        assert.match(svg, /3\.00-fold heavier/);
        assert.match(svg, /2\.00-fold faster/);
        assert.match(svg, /1\.00-fold equal/);
        assert.doesNotMatch(svg, /faster on every timing row/);
    }
    for (const change of [
        r => { r.measurement.runId = '2'; },
        r => { r.measurement.binaryCommit = '2'.repeat(40); },
        r => { r.upstream.commit = '0'.repeat(40); },
        r => { r.measurement.binaryClean = false; },
    ]) {
        const altered = structuredClone(raw);
        change(altered);
        const result = draw(altered);
        assert.equal(result.status, 1, result.stderr);
        assert.match(result.stderr, /Q22 figure identity/);
    }
    assert.equal(draw(raw).status, 0);
});

test('the public Linux archive, original report and measured toolchain agree with the release record', t => {
    const { report, provenance } = JSON.parse(fs.readFileSync(path.join(root, 'tests/perf/q22-baseline.json')));
    const binding = provenance.archiveBinding;
    const checksums = fs.readFileSync(path.join(root, 'docs/beta2/checksums.txt'), 'utf8').trim().split('\n');
    assert.equal(checksums.length, 6);
    assert.ok(checksums.includes(binding.archiveSha256 + '  gotavern-linux-amd64.tar.gz'));
    assert.equal(binding.asset, 'gotavern-linux-amd64.tar.gz');
    assert.equal(binding.member, './gotavern');
    const bytes = JSON.stringify(report, null, 2) + '\n';
    assert.equal(createHash('sha256').update(bytes).digest('hex'), binding.rawQ22Sha256);
    assert.equal(provenance.build.sameReleaseBinaryVerified, true);
    const flags = [
        '--beta2-run-attempt', binding.runAttempt,
        '--beta2-linux-sha256', provenance.build.binarySha256,
        '--recorded-at', provenance.recordedAt,
    ];
    const verified = record(t, report, { ...provenance, flags });
    assert.equal(verified.status, 0, verified.err);
    const { archiveBinding, ...expected } = provenance;
    assert.deepEqual(verified.baseline.provenance, expected);
    const changed = structuredClone(report);
    changed.samples[0].latencyVersion.pop();
    const rejected = record(t, changed, { ...provenance, flags });
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.err, /sampleCountsMatch/);
    assert.equal(rejected.baseline, null);
});
