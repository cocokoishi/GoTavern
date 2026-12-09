import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';

const tool = fileURLToPath(new URL('../../tools/generate-upstream-inventories.mjs', import.meta.url));
const active = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
const old = '06bde939fb1e9c4c8d8641d810f0a916b5bce127';
function scratch(t) {
    const out = mkdtempSync(path.join(os.tmpdir(),'stock-inventory-test-'));
    t.after(()=>rmSync(out,{recursive:true,force:true}));
    mkdirSync(path.join(out,'upstream')); return out;
}
function pin(dir,version,commit) {
    for (const [name,value] of Object.entries({SILLYTAVERN_VERSION:version,SILLYTAVERN_COMMIT:commit})) {
        writeFileSync(path.join(dir,'upstream',name),value+'\n');
    }
}
function run(source,out) {
    return spawnSync(process.execPath,[tool,source,out,out],{encoding:'utf8',env:process.env});
}
test('unknown inventory pin and mixed registered pins are refused before dependencies or output', t=>{
    const dir=scratch(t);
    for (const [v,c] of [['1.19.2',active],['1.19.0',active],['1.19.1',old]]) {
        pin(dir,v,c); const r=run(dir,dir); assert.notEqual(r.status,0);
        assert.match(r.stderr,/unregistered inventory version\/commit pair/);
    }
    assert.deepEqual(readdirSync(dir),['upstream']);
});
const stock = process.env.GOTAVERN_INVENTORY_STOCK;
test('clean active source is deterministic; historical status inputs and stale active Markdown cannot seed claims',
    {skip: !stock && 'set GOTAVERN_INVENTORY_STOCK to the original 1.19.1 checkout and supply its locked parser modules'}, t=>{
    const documents=['api-inventory.md','config-inventory.md'];
    let first;
    for (let round=0;round<2;round++) {
        const dir=scratch(t);pin(dir,'1.19.1',active);
        const docs=path.join(dir,'docs'), target=path.join(docs,'upstream-inventories','1.19.1');
        mkdirSync(target,{recursive:true});
        const poisoned='| GET | `/` | [server.js:1](bad) | partial: INHERITED-CLAIM |';
        for (const f of documents) {writeFileSync(path.join(docs,f),poisoned);writeFileSync(path.join(target,f),poisoned);}
        // No hand-maintained config-status/config-boundaries inputs in this root.
        const r=run(stock,dir);assert.equal(r.status,0,r.stderr);
        assert.deepEqual(readdirSync(target).sort(),documents);
        const outputs=documents.map(f=>{
            assert.equal(readFileSync(path.join(docs,f),'utf8'),poisoned);
            const bytes=readFileSync(path.join(target,f),'utf8');
            assert.ok(bytes.includes(active) && bytes.includes('Static inventory only'));
            assert.doesNotMatch(bytes,/INHERITED-CLAIM|Current status|Implementation status|STATUS CONVENTION/);
            return bytes;
        });
        if (first) assert.deepEqual(outputs,first);
        first=outputs;
    }
});
test('a changed tracked stock file is refused before output', {skip: !stock && 'requires original stock source'}, t=>{
    const dir=scratch(t);pin(dir,'1.19.1',active);
    const clone=path.join(dir,'copy');
    const g=spawnSync('git',['-c','protocol.allow=never','-c','protocol.file.allow=always','clone','--local','--shared','--quiet',stock,clone],{encoding:'utf8'});
    assert.equal(g.status,0,g.stderr);
    writeFileSync(path.join(clone,'package.json'),'{"version":"untrusted"}\n');
    const r=run(clone,dir);assert.notEqual(r.status,0);assert.match(r.stderr,/tracked local changes/);
    assert.ok(!readdirSync(dir).includes('docs'));
});
