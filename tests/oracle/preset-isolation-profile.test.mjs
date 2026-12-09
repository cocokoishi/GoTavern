import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';
for(const [version,commit,digest] of [
    ['1.19.0','06bde939fb1e9c4c8d8641d810f0a916b5bce127','1a4cd021f53b5dc5172577d272b6eb4baf3da2c96d44dedd2c37260cddb646e0'],
    ['1.19.1','82b64a45c34facbc98ff4b9f33c067d3ccab6a17','601e890906f7a45ddcb68676e51a43b0a467ab10225ad3a97276272a8cca81fb'],
]) test(version+' keeps identically named presets independent across categories',()=>{
    const [row]=plan(version,['preset-category-isolation']);
    assert.equal(row.recorder,'tools/record-preset-category-isolation.mjs');
    assert.equal(row.file,version+'/preset-category-isolation.json');
    const mkdir=path.join('scratch','tests','oracle',version);
    assert.deepEqual(captureArguments(row,'scratch','unused'),{mkdir,args:[version,mkdir]});
    const bytes=readFileSync(new URL(row.file,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
    const {baseline,tape}=JSON.parse(bytes);
    assert.deepEqual(baseline,{version,commit});
    assert.deepEqual(tape.map(step=>step.route),['save','save','save','delete','delete']);
    assert.equal(tape[1].files.sysprompt,tape[3].files.sysprompt);
    assert.equal(tape[3].files.instruct,null);
    assert.deepEqual(tape[4].files,{instruct:null,sysprompt:null});
});
