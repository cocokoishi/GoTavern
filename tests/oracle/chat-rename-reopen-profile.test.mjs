import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';
for(const [version,commit,digest] of [
    ['1.19.0','06bde939fb1e9c4c8d8641d810f0a916b5bce127','a2413b02be06c089bb0b4e529e55953a6843ca5c8f533326bc6af8e83a4ad834'],
    ['1.19.1','82b64a45c34facbc98ff4b9f33c067d3ccab6a17','940ea163af8f1b936e6061e7b7b91431a55dd713a62e1a7c8d3ffe5ac74a1bf4'],
]) test(version+' chat rename reopens original transcript without modifying neighbor',()=>{
    const [row]=plan(version,['chat-rename-reopen']);
    assert.equal(row.recorder,'tools/scoped/record-chat-rename-reopen.mjs');
    assert.equal(row.file,version+'/chat-rename-reopen.json');
    const dir=path.join('scratch','tests','oracle',version);
    assert.deepEqual(captureArguments(row,'scratch','unused'),{mkdir:dir,args:[path.join(dir,'chat-rename-reopen.json')]});
    const bytes=readFileSync(new URL(row.file,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
    const t=JSON.parse(bytes);
    assert.deepEqual(t.baseline,{version,commit});
    assert.equal(t.oldExists,false);
    assert.deepEqual(t.reopened,t.before);
    assert.equal(t.after,t.original);
    assert.equal(t.neighborAfter,t.unrelated);
});
