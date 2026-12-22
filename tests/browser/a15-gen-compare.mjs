// A15-GEN-CONVERSATION COMPARATOR -- decides the differential the probe records. It defines NOTHING about the
// product's behaviour: every expected value in the report is an OBSERVATION made through the pinned frontend, and
// the only question this file answers is whether the two subjects produced the same observations.
//
// WHAT IS COMPARED, AND WHY THESE FIELDS
//   * `requests`        -- every provider request the recording peer received, in order: method, fields, raw path, BODY
//                          LENGTH and the BODY SHA256. This is the byte-identity claim AGENTS 48 asks for and the
//                          reason a message edit, a message delete and a /sys message are worth probing at all: their
//                          only user-visible effect on the model is the next request's history.
//   * `snapshots`       -- after each mutation, the page's own rendered view (ordered message IDs, text, swipe index,
//                          whether the DOM's last bubble shows the text) AND the persisted chat projection read from
//                          the JSONL the server wrote.
//   * `finalDisk`       -- the chat projection after a SAVE + RELOAD, i.e. "the data survived".
//
// EXCLUSIONS BETWEEN THE TWO SUBJECTS ONLY: clocks (`send_date`), per-run ids (`chat_metadata.chat_id`,
// `integrity`), per-generation `extra` values, and the file's byte length (line-ending/ordering noise the projection
// already linearises). The chat projection comes from `extensions/combination-journey-kit.mjs`, the same curator the
// combination-journey comparator uses, so the exclusions are declared in ONE place rather than invented here.
//
// EXIT STATUS. 0 only when both legs recorded a passing drive AND every compared field is identical. Otherwise it
// prints one line per difference naming the path and both values, and exits 1.

import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import process from 'node:process';

function argumentValue(name) {
    const index = process.argv.indexOf(name);
    return index === -1 ? null : process.argv[index + 1];
}

const gotavernPath = argumentValue('--gotavern');
const pinnedPath = argumentValue('--pinned');
if (!gotavernPath || !pinnedPath) {
    console.error('usage: node a15-gen-compare.mjs --gotavern <json> --pinned <json>');
    process.exit(2);
}

const read = (file, label) => {
    try {
        return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
    } catch (error) {
        console.error(`[compare] cannot read the ${label} leg report at ${file}: ${String(error?.message ?? error)}`);
        process.exit(2);
    }
};

const gotavern = read(gotavernPath, 'GoTavern');
const pinned = read(pinnedPath, 'pinned');
const problems = [];

// EXCLUSIONS, WITH THE MEASUREMENT THAT PRODUCED EACH ONE. The first two-leg run compared two reports whose every
// parsed chat message was identical and still reported a difference, twice:
//   * the chat's FILE NAME embeds a per-run timestamp (COMB_JOURNEY_CARD - 2026-11-05@01h14m47s326ms.jsonl), so a
//     path-keyed comparison compares the clock, not the state;
//   * the projection's `bytes` member is the raw JSONL byte length (2745 vs 2747) while every parsed message member
//     matched -- JSON member order/whitespace in the file is not the persisted contract (AGENTS rule 18: an unstable
//     or host-specific value must not survive in a compared field).
// Both are dropped by NAME here and the drop is printed at the end, so a reader sees the claim that was excluded
// rather than an unexplained tolerance. Every parsed message, swipe, swipe index and metadata variable is compared.
const EXCLUDED = 'chat file NAME (per-run timestamp) and raw JSONL byte length (JSON member order/whitespace); every parsed message member is compared';

function canonicalChat(chat) {
    if (chat === null || chat === undefined) return chat;
    const { bytes, ...rest } = chat;
    void bytes;
    return rest;
}

function fail(message) {
    problems.push(message);
}

for (const [label, report] of [['gotavern', gotavern], ['pinned', pinned]]) {
    if (report?.subject !== label) fail(`${label}: the report says subject=${JSON.stringify(report?.subject)}, so this is not the ${label} leg`);
    if (report?.passed !== true) {
        const failed = (report?.steps ?? []).filter(entry => entry.ok !== true).map(entry => entry.name);
        fail(`${label}: the drive itself did not pass (${failed.join(', ') || report?.failure || 'no named failing step'})`);
    }
    if (!Array.isArray(report?.requests) || report.requests.length === 0) fail(`${label}: no provider requests were recorded`);
}

// THE SHAPE CONTRACT, so "the requests are equal" cannot be satisfied by two empty arrays (AGENTS 50).
// Observed on stock in 50997673174. Check the evidence itself as well
// as its verdict: the previous comparator accepted duplicates on both legs.
const expectedSteps = [
    'page-loaded', 'connection-configured', 'character-opened', 'chat-loaded',
    'turn-1-provider-request', 'turn-1-saved-user-and-reply', 'swipe-right-started-a-request',
    'swipe-right-moved', 'swipe-right-displayed-the-new-swipe', 'swipe-right-persisted',
    'swipe-left-moved-displayed-and-index', 'swipe-left-started-no-request', 'swipe-left-persisted',
    'edit-clicked', 'edit-displayed-the-edited-text', 'edit-persisted', 'turn-2-provider-request',
    'turn-2-request-carries-edited-history', 'delete-clicked-and-confirmed',
    'delete-removed-the-message', 'delete-persisted', 'slash-executed',
    'slash-started-no-provider-request', 'slash-persisted', 'turn-3-provider-request',
    'turn-3-request-carries-the-system-message', 'turn-3-request-does-not-carry-the-deleted-reply',
    'reload-page-loaded', 'reload-reads-the-edited-history', 'final-disk-has-the-chat',
    'final-disk-carries-all-three-turns-and-the-edit', 'four-provider-requests-recorded', 'no-page-errors',
];
const expectedSnapshots = ['turn-1', 'swipe-right', 'swipe-left', 'edit', 'turn-2', 'delete', 'slash', 'turn-3'];

// All eight snapshots use the synthetic plain-text card. Each saved message
// has exactly one visible row, with its original text and ordinal. This
// invariant is specific to this short chat (no truncation or Markdown).
function checkRendered(label, page, chat) {
    const rows = page?.domMessages;
    const messages = chat?.messages;
    if (!Array.isArray(messages) || !messages.length || chat.messageCount !== messages.length
        || !Array.isArray(rows) || rows.length !== messages.length || page.chatLength !== rows.length
        || page.domMessageCount !== rows.length) {
        fail(label + ': missing or duplicated message rows');
        return;
    }
    for (const [index, row] of rows.entries()) {
        if (row.mesid !== String(index) || row.nestedMesCount !== 0) fail(label + ': DOM order at ' + index);
        if (typeof row.text !== 'string' || !row.text || row.text !== messages[index].mes) fail(label + ': saved text at ' + index);
    }
}

// Names contain a per-run timestamp. Within one subject the name must
// remain identical at every edit, through selection and the final read.
// Both the new greeting and the existing transcript must survive the click.
function checkHistory(label, report) {
    const file = report.snapshots?.['turn-1']?.chatFiles?.[0];
    const sameFile = files => Array.isArray(files) && files.length === 1 && files[0] === file;
    if (typeof file !== 'string' || !file.startsWith('chats/comb-journey-card/') || !file.endsWith('.jsonl')
        || expectedSnapshots.some(key => !sameFile(report.snapshots?.[key]?.chatFiles))
        || !sameFile(report.finalDisk?.files) || !sameFile(Object.keys(report.finalDisk?.chats ?? {}))) {
        fail(label + ': chat file identity changed within a leg');
        return;
    }
    const saved = path.basename(file, '.jsonl');
    const detail = report.steps?.find(s => s.name === 'reload-reads-the-edited-history')?.detail;
    const picker = detail?.chatPicker;
    const fresh = report.reopened?.value;
    const loaded = detail?.reloadSettled?.value;
    const ready = state => state?.ok === true && state.loaded?.avatar === 'comb-journey-card.png'
        && state.current === state.loaded.file && state.selected === state.loaded.id
        && state.saving === false && state.generating === false;
    if (picker?.picked?.clicked !== true || picker.picked.matches !== 1 || picker.picked.wanted !== saved
        || picker.savedChatName !== saved || !ready(fresh) || !ready(loaded) || !fresh.current
        || fresh.current === saved || loaded.current !== saved || fresh.chatLength !== 1
        || loaded.chatLength !== report.reloadedPage?.chatLength) {
        fail(label + ': history selection did not load the exact saved chat');
        return;
    }
    const choices = picker.picked.files;
    if (picker.picked.candidateCount !== 2 || !Array.isArray(choices) || choices.length !== 2
        || !choices.includes(fresh.current) || !choices.includes(saved)) {
        fail(label + ': history inventory must show the fresh and saved chats');
    }
    const inventory = report.beforePicker;
    const greeting = 'chats/comb-journey-card/' + fresh.current + '.jsonl';
    const counts = new Map([[file, loaded.chatLength], [greeting, 1]]);
    if (inventory?.length !== 2 || report.afterPicker?.length !== 2
        || [...counts].some(([name, count]) => {
            const row = inventory.find(item => item.file === name);
            const after = report.afterPicker.find(item => item.file === name);
            return !row || !after || row.messageCount !== count || row.lineCount !== count + 1
                || !/^[a-f0-9]{64}$/.test(row.sha256) || after.sha256 !== row.sha256
                || after.bytes !== row.bytes || after.messageCount !== count || after.lineCount !== row.lineCount;
        })) {
        fail(label + ': chat inventory changed during selection');
    }
    const reload = report.steps.find(s => s.name === 'reload-page-loaded')?.detail;
    const wire = report.reloadTrace ?? [];
    const nav = wire.findIndex(entry => entry.event === 'navigation');
    const expected = [
        ['/api/chats/get', fresh.current, undefined],
        ['/api/chats/save', fresh.current, 1],
        ['/api/chats/get', saved, undefined],
        ['/api/characters/edit', undefined, undefined],
    ];
    const events = wire.slice(nav + 1);
    if (reload?.value?.navigation !== 'reload' || nav < 1 || wire.some(row => row.error)
        || !wire.slice(0, nav).some(row => row.route === '/api/chats/save' && row.status === 200
            && row.file === saved && row.avatar === 'comb-journey-card.png' && row.messages === loaded.chatLength)
        || events.length !== expected.length || expected.some(([route, target, count], index) => {
            const row = events[index];
            return row.route !== route || row.status !== 200 || row.file !== target || row.messages !== count
                || (target && row.avatar !== 'comb-journey-card.png');
        })) {
        fail(label + ': reload transaction does not match the saved and reopened chats');
    }
}

for (const [label, report] of [['gotavern', gotavern], ['pinned', pinned]]) {
    const steps = report.steps ?? [];
    compareValue(label + '.ordered steps', steps.map(entry => entry.name), expectedSteps);
    if (report.failure !== null || report.pageErrors?.length !== 0 || steps.some(step => step.ok !== true)) {
        fail(label + ': recorded a failed step or page error');
    }
    const selected = steps.find(step => step.name === 'character-opened')?.detail;
    const ready = steps.find(step => step.name === 'chat-loaded')?.detail?.value;
    if (selected?.clicked !== true || !selected.dataChid || ready?.loaded?.name !== 'COMB_JOURNEY_CARD'
        || ready.loaded.id !== selected.dataChid || ready.selected !== selected.dataChid
        || ready.allowed !== true || report.popups?.[0]?.avatar !== 'comb-journey-card.png'
        || ready.generating !== false || ready.chatLength !== 1 || ready.rendered?.length !== 1 || ready.rendered[0] !== '0') {
        fail(label + ': missing CHAT_LOADED for the rendered greeting');
    }
    compareValue(label + '.snapshot sequence', Object.keys(report.snapshots ?? {}), expectedSnapshots);
    for (const name of expectedSnapshots) {
        const item = report.snapshots?.[name];
        if (item?.save?.ok !== true) fail(label + ': missing save at ' + name);
        checkRendered(label + '.' + name, item?.page, item?.chat);
    }
    checkHistory(label, report);
    const chats = Object.values(report.finalDisk?.chats ?? {});
    if (chats.length !== 1) fail(label + ': missing or ambiguous final chat');
    checkRendered(label + '.reload', report.reloadedPage, chats[0]);
    compareValue(label + '.chat after reload', canonicalChat(chats[0]), canonicalChat(report.snapshots?.['turn-3']?.chat));
    const peer = report.peerRequests ?? [];
    const posts = peer.filter(entry => entry.method === 'POST' && entry.path === '/chat/completions');
    if (posts.length !== 4 || peer.length !== 5 || !peer.some(r => r.method === 'GET' && r.path === '/models')) {
        fail(label + ': incomplete provider transcript');
    }
    for (const entry of peer) {
        if (!Array.isArray(entry.fields) || !entry.fields.some(([name, value]) => name === 'host' && value === '<peer-authority>')) {
            fail(label + ': absent request fields');
        }
    }
    for (const [index, request] of (report.requests ?? []).entries()) {
        if (request.index !== index || typeof request.body !== 'string' || !request.body
            || Buffer.byteLength(request.body) !== request.byteLength
            || createHash('sha256').update(request.body).digest('hex') !== request.sha256) {
            fail(label + ': unverified request bytes at ' + index);
        }
        for (const field of ['method', 'path', 'fields', 'byteLength', 'sha256']) {
            compareValue(label + '.POST[' + index + '].' + field, request[field], posts[index]?.[field]);
        }
    }
}
compareValue('peerRequests', gotavern.peerRequests, pinned.peerRequests);

function compareValue(label, left, right) {
    if (JSON.stringify(left) === JSON.stringify(right)) return;
    fail(`${label}: gotavern=${JSON.stringify(left)} pinned=${JSON.stringify(right)}`);
}

// 1) THE REQUESTS: order, path, byte length and sha256. Bodies are compared by digest; the digest IS the byte claim.
const requestCount = Math.max(gotavern?.requests?.length ?? 0, pinned?.requests?.length ?? 0);
if ((gotavern?.requests?.length ?? 0) !== (pinned?.requests?.length ?? 0)) {
    fail(`requests.length: gotavern=${gotavern?.requests?.length ?? 0} pinned=${pinned?.requests?.length ?? 0}`);
}
for (let index = 0; index < requestCount; index += 1) {
    const left = gotavern?.requests?.[index] ?? null;
    const right = pinned?.requests?.[index] ?? null;
    if (left === null || right === null) continue;
    compareValue(`requests[${index}].path`, left.path, right.path);
    compareValue(`requests[${index}].byteLength`, left.byteLength, right.byteLength);
    compareValue(`requests[${index}].sha256`, left.sha256, right.sha256);
}

// 2) THE PER-STEP OBSERVATIONS: page state and persisted chat after each mutation.
const snapshotNames = [...new Set([...Object.keys(gotavern?.snapshots ?? {}), ...Object.keys(pinned?.snapshots ?? {})])].sort();
for (const name of snapshotNames) {
    const left = gotavern?.snapshots?.[name] ?? null;
    const right = pinned?.snapshots?.[name] ?? null;
    if (left === null || right === null) { fail(`snapshots.${name}: absent on one leg (gotavern=${left === null ? 'absent' : 'present'}, pinned=${right === null ? 'absent' : 'present'})`); continue; }
    compareValue(`snapshots.${name}.chat`, canonicalChat(left.chat), canonicalChat(right.chat));
    // The page's live view: the rendered message count and the editable/swipe state a user sees. The last message's
    // TEXT is compared by the chat projection already (both are the same string), so only the DOM's own reading and
    // the control state are compared here.
    compareValue(`snapshots.${name}.page.chatLength`, left.page?.chatLength, right.page?.chatLength);
    compareValue(`snapshots.${name}.page.domMessageCount`, left.page?.domMessageCount, right.page?.domMessageCount);
    compareValue(`snapshots.${name}.page.last.swipeId`, left.page?.last?.swipeId, right.page?.last?.swipeId);
    compareValue(`snapshots.${name}.page.last.swipes`, left.page?.last?.swipes, right.page?.last?.swipes);
    compareValue(`snapshots.${name}.page.last.text`, left.page?.last?.text, right.page?.last?.text);
    compareValue(`snapshots.${name}.page.domLastText`, left.page?.domLastText, right.page?.domLastText);
}

// 3) THE SURVIVING DATA: the file after save + reload.
{
    const canonicalDisk = disk => {
        const chats = Object.values(disk ?? {});
        return chats.map(canonicalChat).sort((first, second) => JSON.stringify(first).localeCompare(JSON.stringify(second)));
    };
    compareValue('finalDisk.chats', canonicalDisk(gotavern?.finalDisk?.chats), canonicalDisk(pinned?.finalDisk?.chats));
    if ((gotavern?.finalDisk?.chats !== null && gotavern?.finalDisk?.chats !== undefined) && (pinned?.finalDisk?.chats !== null && pinned?.finalDisk?.chats !== undefined)) {
        const leftCount = Object.keys(gotavern.finalDisk.chats).length;
        const rightCount = Object.keys(pinned.finalDisk.chats).length;
        compareValue('finalDisk.chatCount', leftCount, rightCount);
    }
}

// 4) THE TWO LEGS MUST HAVE BEEN DRIVEN IN THE SAME SHAPE.
compareValue('requests.length', gotavern?.requests?.length ?? null, pinned?.requests?.length ?? null);
if ((gotavern?.requests?.length ?? 0) !== 4) fail(`requests.length: the drive claims four requests (turn 1, swipe-right, turn 2, turn 3) but recorded ${gotavern?.requests?.length ?? 0}`);

if (problems.length > 0) {
    console.error(`[compare] A15 generation/conversation differential FAILED with ${problems.length} difference(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
} else {
    console.log(`[compare] A15 generation/conversation differential closed: ${gotavern.requests.length} provider request(s) byte-identical, ${snapshotNames.length} per-step snapshot(s) equal, persisted chat equal after save+reload.`);
    console.log(`[compare] excluded, with reason: ${EXCLUDED}`);
}
