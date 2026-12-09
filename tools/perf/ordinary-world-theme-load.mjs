// Bounded, synthetic application workflows; not a soak or release qualification.
// Usage: node tools/perf/ordinary-world-theme-load.mjs BINARY FULL_SUBJECT_SHA NEW_REPORT
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { bootSubject, provisionUsers, stopSubject } from '../../tests/perf/m5-eight-users.mjs';

const [input, revision, output, ...extra] = process.argv.slice(2);
assert.ok(input && /^[a-f0-9]{40}$/.test(revision ?? '') && output && !extra.length,
    'expected BINARY FULL_SUBJECT_SHA NEW_REPORT');
const binary = await fs.realpath(input);
const metadata = execFileSync('go', ['version', '-m', binary], {encoding: 'utf8'});
assert.ok(metadata.includes('vcs.revision=' + revision + '\n') && metadata.includes('vcs.modified=false\n'),
    'expected exact clean subject build');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const report = {
    kind:'ordinary-world-theme-load', qualifiedSoak:false, subjectRevision:revision,
    binarySHA256:digest(await fs.readFile(binary)), status:'running', waves:[],
    counts:{worldWrites:0, themeWrites:0, worldReads:0, themeReads:0, diskReadbacks:0}, errors:[],
};
const out = await fs.open(output, 'wx');
let work, subject;
const start = performance.now();
const handles = Array.from({length:8}, (_, i) => 'teareader' + i);
const bookName = 'Tea Journal', themeName = 'Evening Paper';
// All eight use identical filenames: only the authenticated account should select the contents.
function expected(index, wave) {
    return {
        book:{entries:{0:{uid:0,content:'Tea · '+index+' / '+wave}}},
        theme:{name:themeName, blur_strength:index+1, main_text_color:'#'+((index+1)*256+wave).toString(16).padStart(6,'0')},
    };
}
async function together(pending) {
    // Join every in-flight operation before checking errors or stopping the server.
    const all = await Promise.allSettled(pending);
    const errors = all.filter(x => x.status === 'rejected').map(x => x.reason);
    if (errors.length) throw new Error(errors.map(e => e.message).join('; '));
}
try {
    work = await fs.mkdtemp(path.join(os.tmpdir(), 'gotavern-world-theme-'));
    subject = await bootSubject({binary,workRoot:work,loadLabel:'bounded-world-theme-preview'});
    assert.equal(new URL(subject.origin).hostname, '127.0.0.1');
    const sessions = await provisionUsers({origin:subject.origin,dataRoot:subject.dataRoot,handles});
    const state = handles.map((_, index) => expected(index, 0));
    async function post(index, route, input) {
        const reply = await sessions.get(handles[index]).post(route, input);
        assert.equal(reply.status, 200, handles[index]+' '+route+': '+reply.status);
        return reply;
    }
    async function write(index, wave) {
        const data = expected(index,wave);
        const world = await post(index,'/api/worldinfo/edit',{name:bookName,data:data.book});
        assert.deepEqual(world.body,{ok:true}); report.counts.worldWrites++;
        const theme = await post(index,'/api/themes/save',data.theme);
        assert.equal(theme.text(),'OK'); report.counts.themeWrites++;
        state[index]=data;
    }
    async function read(index) {
        const world = await post(index,'/api/worldinfo/get',{name:bookName});
        assert.deepEqual(world.body,state[index].book,'worldbook leaked or stale for '+handles[index]);
        report.counts.worldReads++;
        const settings = await post(index,'/api/settings/get',{});
        assert.deepEqual(settings.body.themes.filter(t=>t.name===themeName),[state[index].theme],
            'theme missing, duplicated, stale or leaked for '+handles[index]);
        report.counts.themeReads++;
    }
    await together(handles.map((_,i)=>write(i,0)));
    await together(handles.map((_,i)=>read(i)));
    for (let wave=1;wave<=handles.length;wave++) {
        const control=wave-1;
        await together(handles.map((_,i)=>i===control ? read(i) : write(i,wave)));
        await together(handles.map((_,i)=>read(i)));
        report.waves.push({wave,unchanged:handles[control]});
    }
    const {dataRoot,child,installPath}=subject;
    const {stopMode}=await stopSubject(subject);
    assert.equal(stopMode,'sigterm'); assert.equal(child.exitCode,0); subject=null;
    assert.equal(digest(await fs.readFile(installPath)),report.binarySHA256);
    for (const [i,handle] of handles.entries()) {
        // Derive final state from the schedule, not from the response or the in-memory write journal.
        const final=expected(i, i===7 ? 7 : 8);
        const currentDir=path.join(dataRoot,handle);
        for (const [folder,name,want] of [['worlds',bookName,final.book],['themes',themeName,final.theme]]) {
            const stored=JSON.parse(await fs.readFile(path.join(currentDir,folder,name+'.json'),'utf8'));
            assert.deepEqual(stored,want,handle+'/'+folder+' after shutdown');
            report.counts.diskReadbacks++;
        }
    }
    assert.deepEqual(report.counts,{worldWrites:64,themeWrites:64,worldReads:80,themeReads:80,diskReadbacks:16});
    report.gracefulExit=0; report.status='passed';
} catch (error) {
    report.errors.push(error.message); report.status='failed'; process.exitCode=1;
} finally {
    if (subject) {
        try { await stopSubject(subject); }
        catch (error) {
            report.errors.push('cleanup: '+error.message); report.status='failed'; process.exitCode=1;
        }
    }
    report.elapsedSeconds=(performance.now()-start)/1000;
    try { await out.writeFile(JSON.stringify(report,null,2)+'\n'); } finally { await out.close(); }
    if (work) await fs.rm(work,{recursive:true,force:true});
}
console.log(JSON.stringify(report));
