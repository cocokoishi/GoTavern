// Offline consistency check, not cryptographic attestation or release authorization.
// Supply the candidate revision and binary digest from independent build provenance.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { meetsQualificationWork, qualificationPolicy } from './soak-continuity.mjs';
import { qualificationBuild } from './soak-release-build.mjs';
import { validKernelSubject, sameKernelSubject } from './soak-subject-linux.mjs';

const pos = n => Number.isSafeInteger(n) && n > 0;
const finite = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const stamp = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;
const keys = ['/script.js', '/style.css', '/lib.js'].flatMap(p => ['GET','HEAD','RANGE'].map(m => m+' '+p));
function histogram(waves) {
    // The offsets, 5-wave burst and nine modes repeat together every 45 waves.
    const count = Array(9).fill(0);
    const blocks = Math.floor(waves/45);
    for (let w=1; w<=45; w++) for (let i=0; i<(w%5 ? 8 : 32); i++) count[(w+i)%9] += blocks + Number(w<=waves%45);
    return count;
}
export function verify(report, commit, digest) {
    const require = (ok, msg) => { if (!ok) throw Error(msg); };
    require(typeof commit === 'string' && /^[a-f0-9]{40}$/.test(commit) && typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest), 'supply independent full Git SHA and binary SHA-256');
    const r=report;
    require(r?.commit === commit && r.build?.revision === commit && r.build.modified === false && r.binaryHash === digest, 'candidate/build identity mismatch');
    require(pos(r.requestedSeconds) && r.requestedSeconds>=5 && [r.workSeconds,r.workWallSeconds].every(n=>finite(n) && n>=r.requestedSeconds), 'insufficient requested or observed workload clocks');
    require(r.schema===5 && r.policy===qualificationPolicy && r.profile==='qualification' && r.status==='passed' && r.qualifiedSoak===true && Array.isArray(r.errors) && !r.errors.length,'incomplete, unqualified or unsupported report');
    require(qualificationBuild(r.build), 'report does not describe the stamped Linux amd64 Beta 2 release binary');
    const gap=r.maxGapSeconds;
    require(finite(gap) && gap>0 && gap<=20 && Math.abs(r.workWallSeconds-r.workSeconds)<=20, 'workload continuity invalid');
    require(stamp(r.startedAt) && stamp(r.updatedAt) && finite(r.seconds) && r.seconds+.001>=r.workSeconds, 'invalid enclosing monotonic timestamps');
    const wall=(Date.parse(r.updatedAt)-Date.parse(r.startedAt))/1000;
    require(wall+.001>=r.workWallSeconds && Math.abs(wall-r.seconds)<=20, 'invalid enclosing wall duration');
    const waves=r.waves;
    require(pos(waves) && waves<=Number.MAX_SAFE_INTEGER/128 && waves<=1+r.workSeconds/.59 && r.workSeconds<=waves*gap+.001, 'wave count inconsistent with continuity');
    require(meetsQualificationWork(waves), 'insufficient completed workload waves');
    const counts=histogram(waves), total=counts.reduce((a,b)=>a+b,0);
    require(r.staticCoverage && Object.keys(r.staticCoverage).length===keys.length && keys.every((k,i)=>r.staticCoverage[k]===counts[i] && counts[i]>0) && r.static===total, 'static fanout or route coverage mismatch');
    const samples=1+Math.floor(waves/15), closures=8*(samples+1);
    require(r.diskClosures===closures && r.http===waves*24+total+closures, 'HTTP/disk counters inconsistent');
    require(Array.isArray(r.samples) && r.samples.length===samples, 'sample count mismatch');
    let priorWave=0, priorMono=0, priorWall=0;
    require(validKernelSubject(r.subject), 'missing kernel subject identity');
    for (const [i,s] of r.samples.entries()) {
        require(s && s.wave===(i===0 ? 1 : 15*i) && sameKernelSubject(r.subject,s) && pos(s.rssKiB) && pos(s.fds), 'process/resource sample mismatch');
        require(finite(s.workSeconds) && finite(s.workWallSeconds) && s.workSeconds>priorMono && s.workWallSeconds>=priorWall && Math.abs(s.workSeconds-s.workWallSeconds)<=20 && s.workSeconds<=r.workSeconds && s.workWallSeconds<=r.workWallSeconds && s.workSeconds-priorMono<=(s.wave-priorWave)*gap+.001, 'sample clock or cadence mismatch');
        priorWave=s.wave; priorMono=s.workSeconds; priorWall=s.workWallSeconds;
    }
    require(r.workSeconds-priorMono<=(waves-priorWave)*gap+.001 && (waves!==priorWave || r.workWallSeconds===priorWall), 'missing final workload span');
    const f=r.finish;
    require(f?.wave===waves && sameKernelSubject(r.subject,f) && f.bootHashAfterStop===r.subject.bootHash &&
        f.stopMode==='sigterm' && f.exitCode===0 && f.installedHash===digest,'missing clean shutdown or final binary identity');
    require(Array.isArray(f.persistence) && f.persistence.length===8 && f.persistence.every((u,i)=>u?.handle==='beta2user'+i && pos(u.settingsBytes) && u.settingsBytes>=24*1024 && u.chatMessages===2+Math.min(waves,64)), 'missing final post-exit persistent account data');
    return { policy:qualificationPolicy, commit, binaryHash:digest, workSeconds:r.workSeconds, workWallSeconds:r.workWallSeconds, waves, result:'consistent qualification soak report (not release authorization)' };
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
    try {
        if (process.argv.length!==5) throw Error('usage: node tests/perf/verify-beta2-soak.mjs REPORT EXPECTED_COMMIT EXPECTED_BINARY_SHA256');
        const [, , file, commit, digest]=process.argv;
        console.log(JSON.stringify(verify(JSON.parse(readFileSync(file,'utf8')),commit,digest)));
    } catch (e) { console.error('rejected: '+e.message); process.exitCode=1; }
}
