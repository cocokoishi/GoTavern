import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {readUpstreamPin} from '../lib/upstream-pin.mjs';

const program = fileURLToPath(new URL('./verify-native-preview-archive.mjs', import.meta.url));
const pin = readUpstreamPin(path.resolve(import.meta.dirname, '../..'));
const candidate = '1'.repeat(40);
const hash = b => createHash('sha256').update(b).digest('hex');
const bytes = Buffer.from([0, 1, 127, 128, 255, 13, 10]);
const archiveSha256 = hash(bytes), binarySha256 = hash('reported executable');
const unix = os => ({os, arch:'arm64', preview:candidate, upstream:pin, cleanExit:true, archiveSha256, binarySha256,
    scope:'copied stock packaged loopback boot; not Node handback or formal archive qualification'});
const windows = () => ({platform:'native Windows ARM64', hostArchitecture:'Arm64', processArchitecture:'Arm64',
    commit:candidate, upstreamCommit:pin.commit, archiveSha256, binarySha256, copiedStock:{upstream:pin},
    nodeSettingsHandback:{candidate, upstream:pin.commit, goMarkerReadByNode:true, nodeMarkerReopened:true, goReopenedNodeMarker:true}});

async function fixture(t) {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'native-preview-'));
    t.after(() => rm(dir, {recursive:true, force:true}));
    const reportPath = path.join(dir, '检查 report.json'), archivePath = path.join(dir, 'fixture archive');
    return async (report, platform, {data=bytes, sha=candidate}={}) => {
        const raw = typeof report === 'string' ? report : JSON.stringify(report) + '\n';
        await writeFile(reportPath, raw);
        await writeFile(archivePath, data);
        const child = spawnSync(process.execPath, [program,reportPath,archivePath,sha,platform], {encoding:'utf8'});
        assert.ifError(child.error); return {child, raw};
    };
}

test('CLI binds the exact report and archive bytes for all three native preview producers', async t => {
    const run = await fixture(t);
    for (const [platform,report] of [['linux-arm64',unix('linux')],['darwin-arm64',unix('darwin')],['windows-arm64',windows()]]) {
        const {child,raw} = await run(report,platform);
        assert.equal(child.status,0,child.stderr);
        assert.deepEqual(JSON.parse(child.stdout), {
            scope:'ordinary native preview archive binding; not formal release qualification',
            candidate,platform,upstream:pin,archiveBytes:bytes.length,archiveSha256,
            reportSha256:hash(raw),reportedBinarySha256:binarySha256,
        });
    }
});

test('swapped pair, malformed or incomplete report, and wrong independent identities never produce a receipt', async t => {
    const run = await fixture(t);
    const bad = [
        ['changed payload same length',unix('linux'),'linux-arm64',{data:Buffer.from([0,1,127,128,255,10,13])}],
        ['empty payload even when digest matches',{...unix('linux'),archiveSha256:hash('')},'linux-arm64',{data:Buffer.alloc(0)}],
        ['wrong digest format',{...unix('linux'),archiveSha256:'abridged'},'linux-arm64'],
        ['missing binary digest',{...unix('linux'),binarySha256:undefined},'linux-arm64'],
        ['wrong candidate',unix('darwin'),'darwin-arm64',{sha:'2'.repeat(40)}],
        ['abbreviated expected candidate',unix('darwin'),'darwin-arm64',{sha:candidate.slice(0,8)}],
        ['wrong native OS',unix('darwin'),'linux-arm64'],
        ['wrong native arch',{...unix('linux'),arch:'amd64'},'linux-arm64'],
        ['unexpected platform',unix('linux'),'linux-amd64'],
        ['wrong upstream',{...unix('linux'),upstream:{...pin,commit:'0'.repeat(40)}},'linux-arm64'],
        ['Unix run interrupted',{...unix('linux'),cleanExit:false},'linux-arm64'],
        ['Windows process not ARM64',{...windows(),processArchitecture:'X64'},'windows-arm64'],
        ['Windows wrong copied upstream',{...windows(),copiedStock:{upstream:{...pin,commit:'3'.repeat(40)}}},'windows-arm64'],
        ['Windows omitted handback',{...windows(),nodeSettingsHandback:undefined},'windows-arm64'],
        ['Windows wrong handback candidate',{...windows(),nodeSettingsHandback:{...windows().nodeSettingsHandback,candidate:'2'.repeat(40)}},'windows-arm64'],
        ['invalid JSON','truncated{','darwin-arm64'],
    ];
    for (const [label,report,platform,options] of bad) {
        const {child} = await run(report,platform,options);
        assert.equal(child.status,1,label);
        assert.equal(child.stdout,'',label);
        assert.ok(child.stderr.trim(),label);
    }
});
