// Exercise the production judge on temporary copies of this run's raw legs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const keys = ['gotavern-a', 'pinned-a', 'gotavern-b', 'pinned-b'];
const dir = process.argv[2];
const reports = Object.fromEntries(keys.map(key => [
    key, JSON.parse(readFileSync(path.join(dir, 'real-preset-' + key + '.json'))),
]));
const scratch = mkdtempSync(path.join(tmpdir(), 'file-preset-'));
function compare(copies, guard) {
    const args = keys.map(key => {
        const file = path.join(scratch, key + '.json');
        writeFileSync(file, JSON.stringify(copies[key]));
        return file;
    });
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'compare-real-preset-legs.mjs'), ...args],
        { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
    assert.equal(result.status, guard ? 1 : 0, result.stderr);
    const verdict = JSON.parse(result.stdout);
    assert.equal(verdict.verdict, guard ? 'mismatch' : 'match');
    if (guard) {
        assert.ok(verdict.failedGuards.includes(guard), guard + ' was not named');
        assert.equal(verdict.guards[guard], false);
        console.log('Refused:', guard);
    }
}
const controls = [
    ['A-gotavern-loaded-order', x => { x['gotavern-a'].structure.order.reverse(); }],
    ['A-pinned-loaded-order', x => { x['pinned-a'].preset.sha256 = '0'.repeat(64); }],
    ['B-pinned-loaded-order', x => { x['pinned-b'].answers = []; }],
    ['B-gotavern-loaded-order', x => { x['gotavern-b'].structure.helperAllowed = true; }],
    ['B-gotavern-selected-chat', x => { delete x['gotavern-b'].chatIdentity; }],
    ['A-pinned-selected-chat', x => { x['pinned-a'].chatIdentity.loaded = []; }],
    ['B-pinned-appended-prompt', x => { x['pinned-b'].generation.outcome.mutation.after = ['gotavern-q12-marker']; }],
    ['A-gotavern-appended-prompt', x => { delete x['gotavern-a'].generation.outcome.second; }],
    ['transcriptA', x => { x['pinned-a'].peerRequests[1].fields.push(['x-extra', '1']); }],
    ['transcriptB', x => { x['gotavern-b'].peerRequests.push(x['gotavern-b'].peerRequests[2]); }],
    ['transcriptA', x => { for (const key of keys.slice(0, 2)) x[key].connection.beforeEndpoint.maxContext = 4095; }],
    ['transcriptB', x => { x['pinned-b'].connection.beforeEndpoint.source = 'openai'; }],
    ['transcriptA', x => {
        for (const key of keys.slice(0, 2)) x[key].peerRequests[1].body += ' ';
    }],
    ['transcriptB', x => {
        // A pre-edit difference with a valid digest used to escape a
        // comparator that selected only the final request.
        const call = x['gotavern-b'].peerRequests[1];
        call.body += ' ';
        call.sha256 = createHash('sha256').update(call.body).digest('hex');
        call.byteLength = Buffer.byteLength(call.body);
    }],
    ['transcriptB', x => { x['gotavern-b'].peerRequests[2].path += '?extra=1'; }],
    ['transcriptA', x => { for (const key of keys.slice(0, 2)) x[key].peerRequests.shift(); }],
    ['bUnreferencedPromptsAbsentOnBothLegs', x => {
        for (const key of keys.slice(2)) x[key].peerRequests[1].body += 'MARK_000339';
    }],
    ['aEnabledRowPointingAtDisabledPromptContributes', x => {
        for (const key of keys.slice(0, 2)) {
            const call = x[key].peerRequests[1];
            call.body = call.body.replaceAll(/MARK_\d{6}/g, 'MARK_999999');
        }
    }],
];
try {
    compare(reports);
    for (const [guard, edit] of controls) {
        const changed = structuredClone(reports);
        edit(changed);
        assert.notDeepEqual(changed, reports, 'no change for ' + guard);
        compare(changed, guard);
    }
    compare(reports);
    console.log('Accepted the original preset reports after', controls.length, 'refused mutations');
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
