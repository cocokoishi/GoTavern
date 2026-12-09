import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {bindDeclaredProbe,requireSelectedBaseline} from '../../tools/oracle/baseline-preflight.mjs';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';

const historical={version:'1.19.0',commit:'06bde939fb1e9c4c8d8641d810f0a916b5bce127'};
const active={version:'1.19.1',commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const original={script:'probe-stats-init.mjs',fixture:'sillytavern-1.19.0-stats-init.json',args:[]};
const root=fileURLToPath(new URL('../..',import.meta.url));
test('active stats recording requires canonical output, version and the real candidate source',()=>{
    const row=bindDeclaredProbe(active,original);
    assert.deepEqual(row,{...original,fixture:'1.19.1/stats-init.json',args:['1.19.1',root]});
    requireSelectedBaseline(active,[row]);
    const [profile] = plan('1.19.1',['stats-init']);
    assert.equal(profile.file,row.fixture);
    assert.deepEqual(captureArguments(profile,'empty-output',root).args, ['empty-output', '1.19.1', root]);
    for(const args of [[],['1.19.1'],['1.19.1','/other']])
        assert.throws(()=>requireSelectedBaseline(active,[{...row,args}]),/incomplete/);
});
test('old invocation and archived stats bytes are preserved',()=>{
    assert.equal(bindDeclaredProbe(historical,original),original);
    assert.equal(createHash('sha256').update(readFileSync(new URL(original.fixture,import.meta.url))).digest('hex'),
        '4d199d58731e19b67e9eb7fcf407f2901d0863135b810f1e0626e37307e55686');
});
test('the recorder itself refuses missing, wrong, reused or contaminated working roots',()=>{
    const tmp=mkdtempSync(path.join(os.tmpdir(),'stats-binding-'));
    try{
        const out=path.join(tmp,'out'),fake=path.join(tmp,'fake');mkdirSync(out);mkdirSync(fake);
        const call=(...args)=>spawnSync(process.execPath,[path.join(root,'tools',original.script),fake,out,'1.19.1',...args],{encoding:'utf8'});
        for(const [args,diagnostic] of [[[],/requires a separate/],[[fake],/not a git repository/],[[out],/cannot be the capture root/]]){
            const run=call(...args);assert.notEqual(run.status,0);assert.match(run.stderr,diagnostic);assert.deepEqual(readdirSync(out),[]);
        }
        writeFileSync(path.join(out,'marker'),'keep');const run=call(root);assert.notEqual(run.status,0);assert.match(run.stderr,/must start empty/);
    }finally{rmSync(tmp,{recursive:true,force:true});}
});
