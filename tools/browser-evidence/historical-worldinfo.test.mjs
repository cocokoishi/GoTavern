import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {historicalWorldInfoFile,historicalWorldInfoProblems} from './historical-worldinfo.mjs';
const original=readFileSync(new URL('../../tests/browser/'+historicalWorldInfoFile,import.meta.url));
test('verify the original 1.19.0 archive without calling it current',()=>{
    assert.deepEqual(historicalWorldInfoProblems(original),[]);
});
test('a substitution of bytes or version cannot silently relabel historical evidence',()=>{
    const fixture=JSON.parse(original);
    fixture.pinnedBaseline='SillyTavern 1.19.1 @ 82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
    fixture.guards.driveCompleted=false;
    assert.deepEqual(historicalWorldInfoProblems(Buffer.from(JSON.stringify(fixture))),[
        'historical 1.19.0 world-info archive digest changed',
        'historical world-info archive was relabelled',
        'historical world-info archive is missing original passing guard driveCompleted',
    ]);
});
