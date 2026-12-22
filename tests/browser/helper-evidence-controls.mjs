// Reject changes to the actual Helper reports, including equal omissions.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [surface, dir] = process.argv.slice(2);
assert.ok(dir && ['render', 'generation'].includes(surface));
const render = surface === 'render';
const stem = render ? 'helper' : 'helper-generation';
const comparator = path.join(import.meta.dirname, render ? 'compare-helper-legs.mjs' : 'compare-helper-generation.mjs');
const keys = ['gotavern-on', 'gotavern-off', 'pinned-on', 'pinned-off'];
if (render) keys.push('gotavern-mutated');
const originals = Object.fromEntries(keys.map(key => [
    key, JSON.parse(readFileSync(path.join(dir, stem + '-' + key + '.json'))),
]));
const scratch = mkdtempSync(path.join(os.tmpdir(), 'helper-evidence-'));
function judge(legs, expected) {
    const args = keys.flatMap(key => {
        const file = path.join(scratch, key + '.json');
        writeFileSync(file, JSON.stringify(legs[key]));
        return ['--' + key, file];
    });
    const child = spawnSync(process.execPath, [comparator, ...args], { encoding: 'utf8' });
    assert.equal(child.status, expected ? 1 : 0, child.stderr);
    const verdict = JSON.parse(child.stdout);
    assert.equal(verdict.verdict, expected ? 'FAIL' : 'PASS');
    if (expected) {
        assert.equal(verdict.guards[expected], false, expected);
        assert.ok(verdict.failedGuards.includes(expected), expected);
        console.log('Refused:', surface, expected);
    }
}

const cases = [
    ['chatSelected', legs => {
        for (const key of ['pinned-on', 'gotavern-on']) legs[key].chatIdentity.loaded = [];
    }],
    ['chatSelected', legs => { delete legs['pinned-off'].chatIdentity; }],
    ...(render ? [
        ['selectedChatSaved', legs => { legs['gotavern-on'].variableState.chatFile = 'unrelated.jsonl'; }],
        ['selectedChatSaved', legs => { legs['pinned-on'].saveRequests = []; }],
        ['variablePersisted', legs => { delete legs['pinned-on'].variableState.after.helper_probe_marker; }],
        ['renderPathProduced', legs => { legs['gotavern-on'].render.renderedText += '!'; }],
        ['renderPathProduced', legs => { delete legs['pinned-on'].render.jquery; }],
        ['renderPathProduced', legs => { delete legs['gotavern-on'].provenance.localLibraries; }],
        ['domUrlsServed', legs => { legs['pinned-on'].urls[0].characterResponse.mainFrame = true; }],
        ['domUrlsServed', legs => { legs['gotavern-on'].render.images[0].decoded = false; }],
        ['negativeControlBites', legs => { delete legs['gotavern-mutated'].saveRequests; }],
    ] : [
        ['completeTranscript', legs => { legs['gotavern-on'].peerRequests.shift(); }],
        ['completeTranscript', legs => {
            for (const key of ['pinned-on', 'gotavern-on']) delete legs[key].connection.ready.maxContext;
        }],
        ['completeTranscript', legs => {
            // Run 51092262517 connected before Helper's first settings update.
            // Keep the later ready state intact to distinguish the two reads.
            for (const key of ['pinned-on', 'gotavern-on']) {
                Object.assign(legs[key].connection.beforeEndpoint, { unlocked: false, maxContext: 4095 });
            }
        }],
        ['completeTranscript', legs => {
            for (const key of ['pinned-off', 'gotavern-off']) {
                legs[key].peerRequests.push(legs[key].peerRequests[0]);
            }
        }],
        ['completeTranscript', legs => { delete legs['gotavern-off'].connection.beforeEndpoint; }],
        ['completeTranscript', legs => { legs['pinned-on'].connection.beforeEndpoint.unlocked = false; }],
        ['completeTranscript', legs => {
            for (const key of ['pinned-on', 'gotavern-on']) {
                legs[key].peerRequests[0].fields.find(([name]) => name === 'authorization')[1] = 'sha256:wrong';
            }
        }],
        ['completeTranscript', legs => {
            for (const key of ['pinned-on', 'gotavern-on']) legs[key].peerRequests.at(-1).body += ' ';
        }],
        ['nodeEqualsGo', legs => { legs['gotavern-on'].peerRequests[1].fields.push(['x-extra', '1']); }],
        ['nodeEqualsGo', legs => { legs['pinned-off'].peerRequests[0].fields.push(['x-extra', '1']); }],
        ['connectionFromPeer', legs => { legs['gotavern-on'].connection.applied = []; }],
    ]),
];
try {
    judge(originals);
    for (const [expected, change] of cases) {
        const copy = structuredClone(originals);
        change(copy);
        assert.notDeepEqual(copy, originals, 'no-op mutation ' + expected);
        judge(copy, expected);
    }
    judge(originals);
    console.log(surface, 'accepted original reports after', cases.length, 'refused mutations');
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
