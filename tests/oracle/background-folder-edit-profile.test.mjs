import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';
for(const [version,commit,digest] of [
    ['1.19.0','06bde939fb1e9c4c8d8641d810f0a916b5bce127','29cb4442582e1cdfd7d63027259e2d0a003c536dc3989bf2f2efdda13d0df101'],
    ['1.19.1','82b64a45c34facbc98ff4b9f33c067d3ccab6a17','d8fc0b4bfbb04b0ad591ea7fd9e172b9c9fa7d2bf817a1d79e1879950fe4d233'],
]) test(version+' selects the original background folder edit tape and exact recorder argument order',()=>{
    const [row]=plan(version,['background-folder-edit']);
    assert.equal(row.recorder,'tools/record-background-folder-edit.mjs');
    assert.equal(row.file,version+'/background-folder-edit.json');
    const dir=path.join('scratch','tests','oracle',version);
    assert.deepEqual(captureArguments(row,'scratch','unused'),{mkdir:dir,args:[version,dir]});
    const bytes=readFileSync(new URL(row.file,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
    const {baseline,seed,cases}=JSON.parse(bytes);
    assert.deepEqual(baseline,{version,commit});
    assert.deepEqual(cases.map(c=>c.route),['create','assign','update','get','delete','get']);
    assert.deepEqual(JSON.parse(cases[2].disk).images['backgrounds/spring.png'].folderIds,['base','@folder@']);
    assert.deepEqual(JSON.parse(cases.at(-1).disk),seed);
});
