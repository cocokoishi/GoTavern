// Exercise the production judge with this run's actual pair. A copy of
// each leg lives in a private temp directory. Original reports stay intact.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const original = ['report-go.json', 'report-pinned.json'].map(name =>
    JSON.parse(readFileSync(path.join(process.argv[2], name))));
const scratch = mkdtempSync(path.join(os.tmpdir(), 'a15-pair-'));
const run = (legs, reason) => {
    const files = legs.map((leg, i) => {
        const file = path.join(scratch, i + '.json');
        writeFileSync(file, JSON.stringify(leg));
        return file;
    });
    const result = spawnSync(process.execPath, [path.join(import.meta.dirname, 'a15-gen-compare.mjs'),
        '--gotavern', files[0], '--pinned', files[1]], { encoding: 'utf8' });
    assert.equal(result.status, reason ? 1 : 0, result.stderr);
    if (reason) {
        assert.ok(result.stderr.includes(reason), result.stderr);
        console.log('Refused:', reason);
    } else {
        assert.match(result.stdout, /4 provider request.*8 per-step snapshot/);
    }
};
const copyBoth = change => legs => legs.forEach(change);
const cases = [
    ['missing CHAT_LOADED', ([go]) => { delete go.steps.find(s => s.name === 'chat-loaded').detail.value.loaded; }],
    ['missing CHAT_LOADED', copyBoth(leg => { leg.steps.find(s => s.name === 'chat-loaded').detail.value.allowed = false; })],
    ['ordered steps', copyBoth(leg => { leg.steps.pop(); })],
    ['snapshot sequence', copyBoth(leg => { delete leg.snapshots.edit; })],
    ['turn-1: missing or duplicated message rows', copyBoth(leg => {
        const page = leg.snapshots['turn-1'].page;
        page.domMessages.splice(1, 0, structuredClone(page.domMessages[1]));
        page.domMessageCount++;
    })],
    ['swipe-left: DOM order', ([go]) => { go.snapshots['swipe-left'].page.domMessages.reverse(); }],
    ['edit: saved text', ([, pin]) => { pin.snapshots.edit.page.domMessages[1].text += '!'; }],
    ['reload: saved text', copyBoth(leg => { leg.reloadedPage.domMessages[1].text += '!'; })],
    ['chat file identity', copyBoth(leg => {
        const name = leg.finalDisk.files[0];
        const foreign = name + '.other.jsonl';
        leg.finalDisk.chats = { [foreign]: leg.finalDisk.chats[name] };
        leg.finalDisk.files = [foreign];
    })],
    ['chat file identity', ([, pin]) => { pin.snapshots.edit.chatFiles = []; }],
    ['history selection', ([go]) => { go.steps.find(s => s.name === 'reload-reads-the-edited-history').detail.chatPicker.picked.clicked = false; }],
    ['history selection', copyBoth(leg => { delete leg.reopened.value.loaded; })],
    ['history inventory', copyBoth(leg => {
        const picker = leg.steps.find(s => s.name === 'reload-reads-the-edited-history').detail.chatPicker;
        picker.picked.candidateCount = 1;
    })],
    ['history inventory', ([, pin]) => {
        const picker = pin.steps.find(s => s.name === 'reload-reads-the-edited-history').detail.chatPicker;
        picker.picked.files = [picker.savedChatName, picker.savedChatName];
    }],
    ['reload transaction', ([go]) => { go.reloadTrace.at(-1).error = 'net::ERR_ABORTED'; }],
    ['chat inventory changed', ([go]) => { go.beforePicker = go.beforePicker.filter(item => item.messageCount !== 1); }],
    ['chat inventory changed', copyBoth(leg => { leg.afterPicker[0].sha256 = '0'.repeat(64); })],
    ['reload transaction', ([go]) => { go.reloadTrace.push({ event: 'navigation' }); }],
    ['reload transaction', copyBoth(leg => {
        const save = leg.reloadTrace.find(item => item.route === '/api/chats/save' && item.messages === 1);
        save.file = leg.reopened.value.current + '-wrong';
    })],
    ['unverified request bytes', copyBoth(leg => { leg.requests[2].body += ' '; })],
    ['incomplete provider transcript', copyBoth(leg => { leg.peerRequests.pop(); })],
    ['peerRequests:', ([go]) => {
        go.peerRequests.find(r => r.method === 'POST').fields.push(['x-extra', 'unexpected']);
        go.requests[0].fields.push(['x-extra', 'unexpected']);
    }],
];
try {
    run(original);
    for (const [reason, change] of cases) {
        const legs = structuredClone(original);
        change(legs);
        assert.notDeepEqual(legs, original, 'no-op mutation ' + reason);
        run(legs, reason);
    }
    run(original);
    console.log('Verified the original conversation after', cases.length, 'refused changes');
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
