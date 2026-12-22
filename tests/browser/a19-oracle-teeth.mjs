// a19-oracle-teeth.mjs -- prove the alpha.19 live-oracle comparator has TEETH.
//
// WHAT IT DOES: copies THIS run's own leg artifacts into a scratch directory, takes a green baseline
// through the comparator, then applies one MUTATION PER NAMED GUARD to the copied artifacts and requires
// that exact guard name to appear in `failedGuards` and the comparator to exit non-zero. Every mutation is
// applied to a fresh copy, so no mutation can leak into the next one; the pristine copies are never
// touched (this is the "recover through bytes, never git checkout" discipline: the originals are only
// read).
//
// WHY IT EXISTS: AGENTS differential doctrine 4 -- "the command exited 0" is not evidence, and a guard
// that cannot fail is worse than no guard. A survivor here means the comparator, the leg schema or the
// harness fixture is not discriminating, and the verdict says SURVIVED by name rather than passing.
//
// USAGE:
//   node tests/browser/a19-oracle-teeth.mjs --legs-dir <dir> --comparator tests/browser/a19-compare-live-oracle.mjs \
//     --corpus-tree-sha256 <hex> [--corpus-origin ...] --out <teeth.json>
// Exit 0 only when the baseline is match AND every mutation is killed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
const argument = (name, fallback = null) => {
    const index = argv.indexOf(name);
    if (index < 0) return fallback;
    const value = argv[index + 1];
    return value === undefined ? fallback : value;
};

const legsDir = path.resolve(argument('--legs-dir', ''));
const comparator = path.resolve(argument('--comparator', path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'a19-compare-live-oracle.mjs')));
const corpusTreeSha256 = argument('--corpus-tree-sha256', null);
const corpusOrigin = argument('--corpus-origin', 'synthetic-stand-in');
const outPath = path.resolve(argument('--out', path.join(path.dirname(legsDir), 'a19-live-oracle-teeth.json')));

const LEG_FILES = ['a19-drive-gotavern.json', 'a19-drive-pinned.json', 'a19-restart-gotavern.json', 'a19-restart-pinned.json', 'a19-handback-gotavern.json', 'a19-handback-pinned.json'];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'a19-teeth-'));

const readLeg = (dir, file) => {
    try { return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); } catch { return null; }
};
const writeLeg = (dir, file, value) => fs.writeFileSync(path.join(dir, file), `${JSON.stringify(value, null, 2)}\n`, 'utf8');
const copyLegs = (source, target) => {
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    for (const file of LEG_FILES) {
        if (fs.existsSync(path.join(source, file))) fs.copyFileSync(path.join(source, file), path.join(target, file));
    }
    return target;
};

function runComparator(dir) {
    const out = path.join(scratch, 'comparison.json');
    fs.rmSync(out, { force: true });
    const result = spawnSync(process.execPath, [
        comparator,
        '--legs-dir', dir,
        '--corpus-tree-sha256', corpusTreeSha256 ?? '',
        '--corpus-origin', corpusOrigin,
        '--out', out,
    ], { encoding: 'utf8' });
    let parsed = null;
    try { parsed = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { parsed = null; }
    return { status: result.status, stderr: result.stderr, comparison: parsed };
}

const baselineDir = copyLegs(legsDir, path.join(scratch, 'baseline'));
const baseline = runComparator(baselineDir);
const results = [];
// A MUTATION MUST TARGET A PAIRED OBSERVATION: a request present only on one leg is already covered by a named
// scheduling decision, so mutating it proves nothing. This helper returns the first GoTavern entry whose raw request
// body also exists on the pinned leg (and whose response body is readable when required).
// A persistence mutation must target a file the leg reports as CHANGED: the guard compares changed product-surface
// files, so mutating an unchanged file proves nothing.
function mutateChangedJsonFile(dir, mutate) {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const changed = new Set([...(leg.persistenceDiff?.created ?? []), ...(leg.persistenceDiff?.modified ?? [])].map(entry => entry.path));
    const files = (leg.layers.persistence.jsonFiles ?? []).filter(file => changed.has(file.path));
    const fallback = files.find(file => file.path.endsWith('image-metadata.json'));
    const target = fallback ?? files[0];
    if (!target) throw new Error('no CHANGED product-surface JSON file to mutate');
    target.text = mutate(target.text, target.path);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}
function pairedEntry(dir, { path = null, includesPath = null, requireResponseText = false } = {}) {
    const go = readLeg(dir, 'a19-drive-gotavern.json');
    const pin = readLeg(dir, 'a19-drive-pinned.json');
    const identity = request => JSON.stringify([request.method, request.path, request.query ?? '', request.requestBodySha256 ?? '']);
    const pinnedBodies = new Set((pin.layers.http?.requests ?? []).filter(request => request.origin === 'subject').map(identity));
    const candidates = (go.layers.http?.requests ?? []).filter(request => request.origin === 'subject')
        .filter(request => (path === null || request.path === path) && (includesPath === null || String(request.path).includes(includesPath)))
        .filter(request => pinnedBodies.has(identity(request)))
        .filter(request => !requireResponseText || (request.responseBodyText !== null && request.responseBodyText !== undefined && request.responseBodyText !== ''));
    if (candidates.length === 0) throw new Error('no PAIRED observation matches the mutation target: a mutation that changes nothing must not count as a survivor');
    return { leg: go, entry: candidates[0] };
}
const record = (name, expectedGuards, run, { survivor = false } = {}) => {
    const dir = copyLegs(baselineDir, path.join(scratch, `mutation-${results.length}`));
    const changed = () => LEG_FILES.some(file => {
        const before = readLeg(baselineDir, file), after = readLeg(dir, file);
        return JSON.stringify(before) !== JSON.stringify(after);
    });
    let mutationError;
    try {
        mutationError = run(dir) || (!changed() && 'mutation changed no observation');
    } catch (error) {
        mutationError = error.message || String(error);
    }
    if (mutationError) {
        results.push({ name, survivor, ok: false, killedBy: [], error: mutationError });
        return;
    }
    const { comparison, status } = runComparator(dir);
    const failed = comparison?.failedGuards ?? [];
    const guardStatus = Object.fromEntries((comparison?.guards ?? []).map(entry => [entry.name, entry.ok]));
    // A NORMAL mutation must turn each named guard red. A SURVIVOR mutation proves a normalisation is NARROW: the
    // named guard must stay green even though the mutated field changed (and a normalisation must be recorded).
    const ok = survivor
        ? status === 0 && expectedGuards.every(guardName => guardStatus[guardName] === true)
        : status === 1 && expectedGuards.every(guardName => failed.includes(guardName));
    results.push({
        name,
        survivor,
        ok,
        expectedGuards,
        killedBy: failed,
        guardStatus,
        baselineVerdict: baseline.comparison?.verdict ?? null,
        mutationVerdict: comparison?.verdict ?? null,
        error: ok ? null : (survivor
            ? 'expected a match with ' + expectedGuards.join('/') + ', exit ' + status + ', failed guards ' + JSON.stringify(failed)
            : (failed.length === 0 ? 'SURVIVED: the comparator still reported match' : `wrong guard: expected ${expectedGuards.join('/')}, got ${failed.join('/')}`)),
    });
};

if (baseline.comparison?.verdict !== 'match') {
    fs.writeFileSync(outPath, `${JSON.stringify({ schema: 'a19-oracle-teeth-v1', ok: false, error: `the baseline is not green (${baseline.comparison?.verdict ?? 'no comparison'}); teeth cannot be measured on a red baseline`, failedGuards: baseline.comparison?.failedGuards ?? [] }, null, 2)}\n`);
    console.error(`a19-oracle-teeth: REFUSED: the baseline is not green (${baseline.comparison?.verdict ?? 'no comparison'})`);
    process.exit(1);
}

// Each mutation names the guard(s) it MUST kill. A mutation that kills a different guard is a survivor:
// the guard it was aimed at cannot fail.
record('wire-body-byte', ['wire-request-set-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const request = leg.layers.providerWire.requests[0];
    request.bodySha256 = `${request.bodySha256.slice(0, 63)}${request.bodySha256.endsWith('0') ? '1' : '0'}`;
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('wire-raw-header', ['wire-headers-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.layers.providerWire.requests[0].rawHeaders.push({ name: 'x-a19-mutation', value: '1' });
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('wire-mode', ['wire-mode-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.layers.providerWire.wireMode = 'json';
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('wire-served-json-to-streaming-request', ['wire-served-the-requested-wire'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    for (const request of leg.layers.providerWire.requests) {
        if (request.requestedStream === true) request.served.wire = 'json';
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('wire-discriminator-reaches-request', ['discriminator-absent-from-compared-wire'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    if (leg.layers.providerWire.requests.length > 0) {
        const request = leg.layers.providerWire.requests[0];
        request.bodyText = `${request.bodyText} A19G_`;
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('browser-roster-name', ['browser-roster-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    if ((leg.layers.browser.roster?.names ?? []).length > 0) leg.layers.browser.roster.names[0] = `${leg.layers.browser.roster.names[0]}-mutated`;
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('browser-image-undecoded', ['browser-images-decoded'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    if ((leg.layers.browser.images ?? []).length > 0) leg.layers.browser.images[0].decoded = false;
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('browser-selected-chat', ['browser-selected-state-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.layers.browser.selected = { ...(leg.layers.browser.selected ?? {}), chatId: 'mutated-chat' };
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('browser-console-error-added', ['browser-console-errors-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.layers.browser.consoleErrors.push('mutation: an error only gotavern reported');
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('browser-console-error-carries-own-port', ['browser-console-errors-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.layers.browser.consoleErrors.push('mutation: request to http://127.0.0.1:54321/api/x failed');
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
// Synthetic comparator controls. Neither these console sequences nor the two
// HTTP examples below are product observations or part of the recorded legs.
const disconnect = 'Failed to load resource: net::ERR_INTERNET_DISCONNECTED';
const helperStack = 'TypeError: Failed to fetch\n    at window.fetch (<base>/scripts/extensions/third-party/JS-Slash-Runner/dist/index.js:74:145382)\n    at test';
function appendErrors(dir, go, pinned) {
    for (const [subject, extra] of [['gotavern', go], ['pinned', pinned]]) {
        const file = 'a19-drive-' + subject + '.json';
        const leg = readLeg(dir, file);
        leg.layers.browser.consoleErrors.push('control boundary', ...extra);
        writeLeg(dir, file, leg);
    }
}
const ordered = [disconnect, disconnect, helperStack];
record('browser-helper-offline-order', ['browser-console-errors-equal'], dir => {
    appendErrors(dir, [disconnect, helperStack, disconnect], ordered);
}, { survivor: true });
record('browser-helper-disconnect-missing', ['browser-console-errors-equal'], dir => {
    appendErrors(dir, [disconnect, helperStack], ordered);
});
record('browser-helper-stack-differs', ['browser-console-errors-equal'], dir => {
    appendErrors(dir, [disconnect, helperStack + 'X', disconnect], ordered);
});
record('browser-unrelated-error-order', ['browser-console-errors-equal'], dir => {
    appendErrors(dir, [disconnect, 'unrelated', disconnect], [disconnect, disconnect, 'unrelated']);
});

// The real browser only records /api requests and may not exercise Horde.
// Copy the same successful GET to both scratch legs under the control path.
// Prove that the pair matches before injecting a difference into just one leg.
function pairedControl(dir, path, mutate) {
    const go = readLeg(dir, 'a19-drive-gotavern.json');
    const pin = readLeg(dir, 'a19-drive-pinned.json');
    const get = go.layers.http.requests.find(row => row.method === 'GET' && row.origin === 'subject' && row.status === 200 && row.responseBodyText);
    if (!get) throw Error('control requires an observed GET with a response');
    for (const [file, leg] of [['a19-drive-pinned.json', pin], ['a19-drive-gotavern.json', go]]) {
        if (leg.layers.http.requests.some(row => row.path === path)) throw Error('control path collision');
        leg.layers.http.requests.push({ ...structuredClone(get), path, query: '' });
        writeLeg(dir, file, leg);
    }
    if (runComparator(dir).status !== 0) throw Error('control pair did not match before mutation');
    mutate(pin.layers.http.requests.at(-1));
    writeLeg(dir, 'a19-drive-pinned.json', pin);
}
record('http-horde-body-compared', ['http-bodies-equal'], dir => {
    pairedControl(dir, '/api/horde/control', entry => {
        entry.responseBodyText = '{"models":[99]}';
        entry.responseBodySha256 = 'f'.repeat(64);
    });
});
record('http-tokenizer-body-unread-is-a-harness-error', ['http-bodies-equal'], dir => {
    // An unreadable body must NOT be normalised away: it flows into the comparison as a NAMED harness error and reds.
    // The recorder settles HTTP before navigating, so this state should be unreachable; the tooth proves the red.
    const { leg, entry } = pairedEntry(dir, { includesPath: '/api/tokenizers/', requireResponseText: true });
    entry.responseBodyText = null;
    entry.responseBodySha256 = null;
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});record('http-multipart-boundary-survives', ['http-bodies-equal'], dir => {
    // The browser-generated multipart boundary is a harness-random token; changing ONLY it must survive.
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const entry = (leg.layers.http.requests ?? []).find(request => String(request.requestHeaders?.['content-type'] ?? '').includes('multipart/form-data'));
    if (entry) {
        entry.requestBodyText = String(entry.requestBodyText).replace(/------WebKitFormBoundary[0-9A-Za-z]+/g, '------WebKitFormBoundaryMutatedBoundary');
        entry.requestBodySha256 = 'a'.repeat(64);
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('http-multipart-field-changed', ['http-bodies-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const entry = (leg.layers.http.requests ?? []).find(request => String(request.requestHeaders?.['content-type'] ?? '').includes('multipart/form-data'));
    if (entry) { entry.requestBodyText = String(entry.requestBodyText).replace('ch_name', 'ch_name_mutated'); entry.requestBodySha256 = 'a'.repeat(64); }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
const countPath = '/api/tokenizers/openai/count';
record('http-tokenizer-scheduling-survives', ['http-request-set-equal', 'http-bodies-equal'], dir => {
    // Remove one shared text, leaving a different shared count on this exact model URL.
    // A missing URL is a different observation, exercised immediately below.
    const { leg, entry } = pairedEntry(dir, { path: countPath, requireResponseText: true });
    const pin = readLeg(dir, 'a19-drive-pinned.json');
    const sameEndpoint = r => r.origin === 'subject' && r.method === entry.method && r.path === entry.path && r.query === entry.query;
    const digest = entry.requestBodySha256;
    const otherCounts = new Set(leg.layers.http.requests.filter(sameEndpoint).map(r => r.requestBodySha256));
    otherCounts.delete(digest);
    if (!digest || !pin.layers.http.requests.some(r => sameEndpoint(r) && otherCounts.has(r.requestBodySha256))) {
        throw new Error('two distinct, shared token count requests are required');
    }
    pin.layers.http.requests = pin.layers.http.requests.filter(r => !(sameEndpoint(r) && r.requestBodySha256 === digest));
    writeLeg(dir, 'a19-drive-pinned.json', pin);
}, { survivor: true });
record('http-tokenizer-endpoint-missing', ['http-request-set-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-pinned.json');
    leg.layers.http.requests = leg.layers.http.requests.filter(r => r.path !== countPath);
    writeLeg(dir, 'a19-drive-pinned.json', leg);
});
record('http-char-list-chat-size-survives', ['http-bodies-equal'], dir => {
    // chat_size is derived from the chat JSONL, whose wall-clock members have variable digit counts; the chat
    // semantics are compared separately, so a size-only change survives.
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const entry = (leg.layers.http.requests ?? []).find(request => request.path === '/api/characters/all' && typeof request.responseBodyText === 'string');
    if (entry) {
        const body = JSON.parse(entry.responseBodyText);
        body[0].chat_size = (body[0].chat_size ?? 0) + 2;
        entry.responseBodyText = JSON.stringify(body);
        entry.responseBodySha256 = 'e'.repeat(64);
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('persistence-chat-text-changed', ['persistence-chat-semantics-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const chat = (leg.layers.persistence.chatMessages ?? [])[0];
    if (chat && chat.messages && chat.messages.length > 0) chat.messages[0].mesSha256Stripped = 'f'.repeat(64);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
for (const [label, name, value] of [
    ['estimate', 'x-gotavern-tokenizer-exact', 'false'],
    ['wrong-layout', 'x-gotavern-tokenizer-layout', 'none'],
    ['missing-exact', 'x-gotavern-tokenizer-exact', null],
    ['missing-layout', 'x-gotavern-tokenizer-layout', null],
]) {
    record('http-tokenizer-' + label, ['http-bodies-equal'], dir => {
        const { leg, entry } = pairedEntry(dir, { path: countPath, requireResponseText: true });
        if (value === null) delete entry.responseHeaders[name];
        else entry.responseHeaders[name] = value;
        writeLeg(dir, 'a19-drive-gotavern.json', leg);
    });
}
record('http-tokenizer-exactness-on-pinned', ['http-bodies-equal'], dir => {
    const { entry } = pairedEntry(dir, { path: countPath, requireResponseText: true });
    const leg = readLeg(dir, 'a19-drive-pinned.json');
    const pinned = leg.layers.http.requests.find(r => r.origin === 'subject' && r.method === entry.method &&
        r.path === entry.path && r.query === entry.query && r.requestBodySha256 === entry.requestBodySha256);
    pinned.responseHeaders['x-gotavern-tokenizer-exact'] = 'true';
    writeLeg(dir, 'a19-drive-pinned.json', leg);
});
record('http-tokenizer-header-on-wrong-route', ['http-bodies-equal'], dir => {
    const { leg, entry } = pairedEntry(dir, { path: '/api/characters/all', requireResponseText: true });
    entry.responseHeaders['x-gotavern-tokenizer-exact'] = 'true';
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-other-gotavern-only-header', ['http-bodies-equal'], dir => {
    // "GoTavern-only headers are fine" is NOT a general rule: any OTHER name still reds.
    const { leg, entry } = pairedEntry(dir, { includesPath: '/api/tokenizers/' });
    entry.responseHeaders = { ...(entry.responseHeaders ?? {}), 'x-gotavern-something-else': 'true' };
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});record('browser-event-causal-order', ['browser-event-order-equal'], dir => {
    // The claim is the causal ordering inside one generation lifecycle: moving message_sent AFTER generation_ended
    // must red (GENERATION_STARTED precedes MESSAGE_SENT on both subjects; see a19-compare-live-oracle.mjs).
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const order = (leg.layers.browser.eventOrder ?? []).filter(name => name !== 'message_sent');
    const endIndex = order.indexOf('generation_ended');
    order.splice(endIndex < 0 ? order.length : endIndex + 1, 0, 'message_sent');
    leg.layers.browser.eventOrder = order;
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('browser-event-core-missing', ['browser-event-order-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.layers.browser.eventOrder = (leg.layers.browser.eventOrder ?? []).filter(name => name !== 'chat_completion_prompt_ready');
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-char-list-content', ['http-bodies-equal'], dir => {
    // characters/all date_added is a route-scoped run clock (the journey edits one card); a NON-clock member of the
    // same response must still red.
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const entry = (leg.layers.http.requests ?? []).find(request => request.path === '/api/characters/all' && typeof request.responseBodyText === 'string');
    if (entry) {
        const body = JSON.parse(entry.responseBodyText);
        body[0].name = 'mutated-character-name';
        entry.responseBodyText = JSON.stringify(body);
        entry.responseBodySha256 = 'e'.repeat(64);
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-char-list-run-clock-survives', ['http-bodies-equal'], dir => {
    // The edited card's mtime-derived date_added IS the leg clock (measured 239 s apart in the release run), so a
    // changed whole-millisecond timestamp on this route survives; the identity pairing and every other field remain
    // compared.
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const entry = (leg.layers.http.requests ?? []).find(request => request.path === '/api/characters/all' && typeof request.responseBodyText === 'string');
    if (entry) {
        const body = JSON.parse(entry.responseBodyText);
        body[0].date_added = body[0].date_added + 1000;
        entry.responseBodyText = JSON.stringify(body);
        entry.responseBodySha256 = 'e'.repeat(64);
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('http-char-list-submillisecond-survives', ['http-bodies-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const entry = (leg.layers.http.requests ?? []).find(request => request.path === '/api/characters/all' && typeof request.responseBodyText === 'string');
    if (entry) {
        const body = JSON.parse(entry.responseBodyText);
        // +0.5 ms is representable in float64 at this magnitude (0.9999 rounds UP to the next integer).
        body[0].date_added = Math.floor(body[0].date_added) + 0.5;
        entry.responseBodyText = JSON.stringify(body);
        entry.responseBodySha256 = 'd'.repeat(64);
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('http-autosave-request-body-survives', ['http-bodies-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const entry = (leg.layers.http.requests ?? []).find(request => request.path === '/api/settings/save');
    if (entry) { entry.requestBodyText = '{"power_user":{"persona_descriptions":{"y":{"depth":9}}}}'; entry.requestBodySha256 = 'c'.repeat(64); }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('http-tokenizer-count-body', ['http-bodies-equal'], dir => {
    const { leg, entry } = pairedEntry(dir, { path: countPath, requireResponseText: true });
    const body = JSON.parse(entry.responseBodyText);
    if (!Number.isSafeInteger(body.token_count)) throw new Error('missing integer token count');
    body.token_count++;
    entry.responseBodyText = JSON.stringify(body);
    entry.responseBodySha256 = 'b'.repeat(64);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});record('browser-event-unrelated-addition-survives', ['browser-event-order-equal'], dir => {
    // An EXTRA unrelated event does not violate the claim (core set + causal ordering); it must survive, which is
    // what makes the claim falsifiable by ordering rather than by "the streams are not equal".
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.layers.browser.eventOrder = ['mutation_event', ...(leg.layers.browser.eventOrder ?? [])];
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('browser-final-chat-length', ['browser-final-chat-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    if (leg.layers.browser.finalChat) leg.layers.browser.finalChat.length = (leg.layers.browser.finalChat.length ?? 0) + 1;
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-request-added', ['http-request-set-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.layers.http.requests.push({ index: 999, method: 'GET', origin: 'subject', path: '/api/mutation-only', query: '', status: 200, responseBodySha256: 'x', responseBodyLength: 1 });
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-response-status', ['http-bodies-equal'], dir => {
    const leg = readLeg(dir, 'a19-restart-gotavern.json');
    const sameOrigin = (leg.layers.http.requests ?? []).filter(request => request.origin === 'subject');
    if (sameOrigin.length > 0) sameOrigin[0].status = 599;
    writeLeg(dir, 'a19-restart-gotavern.json', leg);
});
record('http-request-body', ['http-bodies-equal'], dir => {
    // A BODY VALUE change, not whitespace: JSON parsing tolerates added whitespace, so a whitespace-only mutation
    // would survive for the wrong reason (the projection would be unchanged). Adding a member changes the projected
    // digest and must red.
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const sameOrigin = (leg.layers.http.requests ?? []).filter(request => request.origin === 'subject');
    const withBody = sameOrigin.find(request => typeof request.requestBodyText === 'string') ?? sameOrigin[0];
    if (withBody) {
        try { const parsed = JSON.parse(withBody.requestBodyText); parsed.a19Mutation = true; withBody.requestBodyText = JSON.stringify(parsed); }
        catch { withBody.requestBodyText = `${withBody.requestBodyText ?? ''}x`; }
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-response-encoding', ['http-bodies-equal'], dir => {
    const { leg, entry } = pairedEntry(dir, { path: '/api/settings/get', requireResponseText: true });
    const pinned = readLeg(dir, 'a19-drive-pinned.json').layers.http.requests;
    if (entry.responseHeaders?.['content-encoding'] !== 'br' || !pinned.some(row =>
        row.origin === 'subject' && row.path === entry.path && row.method === entry.method &&
        row.requestBodySha256 === entry.requestBodySha256 && row.responseHeaders?.['content-encoding'] === 'br')) {
        throw Error('an encoding mutation requires paired Brotli settings responses');
    }
    entry.responseHeaders['content-encoding'] = 'gzip';
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-compared-header', ['http-bodies-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const sameOrigin = (leg.layers.http.requests ?? []).filter(request => request.origin === 'subject');
    if (sameOrigin.length > 0) {
        sameOrigin[0].requestHeaders = { ...(sameOrigin[0].requestHeaders ?? {}), 'content-type': 'application/x-mutation' };
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('persistence-created-file', ['persistence-created-set-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.persistenceDiff.created.push({ path: 'default-user/chats/mutation-only.jsonl', bytes: 1, sha256: 'a'.repeat(64) });
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('persistence-chat-message', ['persistence-chat-semantics-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const chat = (leg.layers.persistence.chatMessages ?? [])[0];
    if (chat && (chat.messages ?? []).length > 0) chat.messages[chat.messages.length - 1].mesLength += 1;
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('persistence-restart-not-resumed', ['persistence-restart-readback'], dir => {
    const leg = readLeg(dir, 'a19-restart-gotavern.json');
    leg.layers.lifecycle.restart.resumed = false;
    writeLeg(dir, 'a19-restart-gotavern.json', leg);
});
record('lifecycle-same-pid', ['lifecycle-restart-is-a-new-process'], dir => {
    const drive = readLeg(dir, 'a19-drive-gotavern.json');
    const restart = readLeg(dir, 'a19-restart-gotavern.json');
    restart.serverPid = drive.serverPid;
    writeLeg(dir, 'a19-restart-gotavern.json', restart);
});
record('lifecycle-handback-failure', ['lifecycle-handback-both-directions'], dir => {
    const leg = readLeg(dir, 'a19-handback-gotavern.json');
    if (leg) { leg.failure = 'mutation hand-back failure'; writeLeg(dir, 'a19-handback-gotavern.json', leg); }
});
record('lifecycle-reload-lost-messages', ['lifecycle-reload-preserves-chat'], dir => {
    const leg = readLeg(dir, 'a19-drive-pinned.json');
    leg.layers.lifecycle.reload = { sameChatId: true, lengthPreserved: false };
    writeLeg(dir, 'a19-drive-pinned.json', leg);
});
for (const [field, replacement] of [['accept-encoding', 'gzip'], ['connection', 'keep-alive']]) {
    record('wire-' + field + '-value', ['wire-headers-equal'], dir => {
        const leg = readLeg(dir, 'a19-drive-gotavern.json');
        const header = leg.layers.providerWire.requests[0].rawHeaders.find(h => h.name.toLowerCase() === field);
        if (!header || header.value === replacement) throw Error('no discriminating ' + field + ' header');
        header.value = replacement;
        writeLeg(dir, 'a19-drive-gotavern.json', leg);
    });
}
record('wire-compared-header-value', ['wire-headers-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    for (const header of leg.layers.providerWire.requests[0].rawHeaders) {
        if (String(header.name).toLowerCase() === 'authorization') header.value = 'Bearer mutation-token';
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('wire-header-name-removed', ['wire-headers-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const request = leg.layers.providerWire.requests.find(candidate => (candidate.rawHeaders ?? []).some(header => String(header.name).toLowerCase() === 'content-type')) ?? leg.layers.providerWire.requests[0];
    const removable = (request.rawHeaders ?? []).find(header => ['content-type', 'accept', 'accept-encoding', 'connection'].includes(String(header.name).toLowerCase()));
    if (removable === undefined) throw new Error('no removable provider header on the recorded request');
    request.rawHeaders = request.rawHeaders.filter(header => header !== removable);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-duplicate-get-survives', ['http-request-set-equal', 'http-bodies-equal'], dir => {
    // Duplicate idempotent GETs are browser scheduling (the token-count cache race). The guard must stay green and
    // the normalisation must be recorded; a UNIQUE extra GET is separately required to red (http-request-added).
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const get = leg.layers.http.requests.find(request => request.method === 'GET');
    if (get) leg.layers.http.requests.push({ ...get, index: 999 });
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('http-post-multiplicity', ['http-request-set-equal'], dir => {
    // A WRITE route's multiplicity must stay exact; `/api/worldinfo/get` is a named read-only route and is covered
    // by `http-readonly-multiplicity`, so the mutation targets the chat save.
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const post = leg.layers.http.requests.find(request => request.method === 'POST' && request.path === '/api/chats/save');
    if (post) leg.layers.http.requests.push({ ...post, index: 998 });
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});

record('http-static-body-changed', ['http-bodies-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const get = leg.layers.http.requests.find(request => request.method === 'GET' && request.origin === 'subject' && typeof request.responseBodyText === 'string' && request.responseBodyText !== '');
    if (!get) throw new Error('no recorded GET body to mutate');
    // CHANGE THE VALUE, NOT THE WHITESPACE: appending whitespace is insignificant to JSON.parse, so it proves nothing.
    try {
        const parsed = JSON.parse(get.responseBodyText);
        if (Array.isArray(parsed)) parsed.push({ type: 'mutated', name: 'MUTATION' });
        else if (parsed && typeof parsed === 'object') parsed.mutation = true;
        else throw new Error('scalar body');
        get.responseBodyText = JSON.stringify(parsed);
    } catch {
        get.responseBodyText = String(get.responseBodyText).replace(/^(.{0,20})/, '$1MUTATION');
    }
    get.responseBodySha256 = 'f'.repeat(64);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-static-revalidation-status-survives', ['http-bodies-equal'], dir => {
    pairedControl(dir, '/control.html', entry => {
        entry.status = 304;
        entry.responseBodySha256 = null;
        entry.responseBodyText = null;
        delete entry.responseHeaders['content-encoding'];
    });
}, { survivor: true });
record('persistence-image-metadata-timestamp-survives', ['persistence-changed-content-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const target = 'default-user/image-metadata.json';
    const changed = [...leg.persistenceDiff.created, ...leg.persistenceDiff.modified];
    if (!changed.some(file => file.path === target)) throw new Error('the image index was not written');
    const metadata = leg.layers.persistence.jsonFiles.find(file => file.path === target);
    // Mutate an actual clock in place, preserving the original JSON formatting.
    const before = JSON.parse(metadata.text);
    const first = Object.values(before.images).find(image => Number.isSafeInteger(image.addedTimestamp));
    if (!first) throw new Error('no image creation clock to shift');
    metadata.text = metadata.text.replace(/("addedTimestamp"\s*:\s*)(\d+)/, (_, key, value) => key + (Number(value) + 1000));
    first.addedTimestamp += 1000;
    if (JSON.stringify(JSON.parse(metadata.text)) !== JSON.stringify(before)) throw new Error('unexpected image clock mutation');
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('persistence-image-metadata-added-image', ['persistence-changed-content-equal'], dir => {
    // A CHANGED product-surface JSON file must red when its content is mutated, whichever file the real journey changed.
    mutateChangedJsonFile(dir, (text, path) => text.replace('{', '{"mutation_image":true,'));
});
// IMAGE-METADATA MUTATION HELPERS: the corpus is BUILT PER RUN, so the image keys, the colour values and the clock
// values are NOT stable fixtures. A mutation must find a REAL entry in the recorded document (the first image with a
// well-formed dominantColor, else the first image), never a hard-coded name or value: a mutation that silently does
// nothing would count as a survivor and prove nothing (the exact failure this file exists to prevent).
const pickMetadataImage = (document, { requireColour = false } = {}) => {
    const images = document && typeof document === 'object' ? document.images : null;
    if (!images || typeof images !== 'object') throw new Error('the recorded image-metadata document carried no images object');
    const keys = Object.keys(images).filter(key => images[key] && typeof images[key] === 'object');
    if (keys.length === 0) throw new Error('the recorded image-metadata document carried no image entry');
    const key = keys.find(name => !requireColour || /^#[0-9a-f]{6}$/i.test(String(images[name].dominantColor ?? ''))) ?? keys[0];
    return images[key];
};
const shiftColourChannels = (colour, delta) => {
    const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(colour ?? ''));
    if (!match) throw new Error(`the recorded dominantColor ${JSON.stringify(colour)} is not a #RRGGBB value`);
    return '#' + match.slice(1).map(channel => ((parseInt(channel, 16) + delta + 256) % 256).toString(16).padStart(2, '0')).join('');
};
record('persistence-image-metadata-mtime-survives', ['persistence-changed-content-equal'], dir => {
    // mtime is the copied image file's own modification time over the SAME corpus, i.e. the leg's clock. The
    // route-scoped projection must normalise it; the VALUE is per-run, so it is shifted from whatever was recorded.
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const metadata = (leg.layers.persistence.jsonFiles ?? []).find(file => file.path === 'default-user/image-metadata.json');
    if (metadata) {
        const document = JSON.parse(metadata.text);
        const image = pickMetadataImage(document);
        image.mtime = (Number(image.mtime) || 0) + 12345.5;
        metadata.text = JSON.stringify(document);
    }
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('http-image-metadata-clock-survives', ['http-bodies-equal'], dir => {
    // addedTimestamp and mtime in the /api/image-metadata/all RESPONSE are the run's observation clocks; the
    // route-scoped projection must remove both while hash/aspectRatio/dominantColor stay compared.
    const { leg, entry } = pairedEntry(dir, { path: '/api/image-metadata/all', requireResponseText: true });
    const body = JSON.parse(entry.responseBodyText);
    const image = pickMetadataImage(body);
    image.addedTimestamp = 999999;
    image.mtime = 1794225577999.5;
    entry.responseBodyText = JSON.stringify(body);
    entry.responseBodySha256 = 'a'.repeat(64);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('http-image-metadata-dominant-color-one-channel-survives', ['http-bodies-equal'], dir => {
    // DISCLOSED ±1 EXCLUSION: one channel of dominantColor may differ because pinned and Go decode JPEGs with
    // different codecs; any larger delta or any other member must still red (the next two teeth).
    const { leg, entry } = pairedEntry(dir, { path: '/api/image-metadata/all', requireResponseText: true });
    const body = JSON.parse(entry.responseBodyText);
    const image = pickMetadataImage(body, { requireColour: true });
    image.dominantColor = shiftColourChannels(image.dominantColor, 1);
    entry.responseBodyText = JSON.stringify(body);
    entry.responseBodySha256 = 'b'.repeat(64);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('http-image-metadata-dominant-color-two-channels-reds', ['http-bodies-equal'], dir => {
    const { leg, entry } = pairedEntry(dir, { path: '/api/image-metadata/all', requireResponseText: true });
    const body = JSON.parse(entry.responseBodyText);
    const image = pickMetadataImage(body, { requireColour: true });
    image.dominantColor = shiftColourChannels(image.dominantColor, 2);
    entry.responseBodyText = JSON.stringify(body);
    entry.responseBodySha256 = 'c'.repeat(64);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-image-metadata-other-member-reds', ['http-bodies-equal'], dir => {
    // The exclusion is scoped to dominantColor: a changed hash/aspectRatio in the same document must red.
    const { leg, entry } = pairedEntry(dir, { path: '/api/image-metadata/all', requireResponseText: true });
    const body = JSON.parse(entry.responseBodyText);
    const image = pickMetadataImage(body);
    image.aspectRatio = 1.25;
    entry.responseBodyText = JSON.stringify(body);
    entry.responseBodySha256 = 'd'.repeat(64);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('http-quick-replies-multiplicity-survives', ['http-request-set-equal', 'http-bodies-equal'], dir => {
    // The quick-replies autosave debounce may issue a different NUMBER of identical saves; the final persisted
    // QuickReplies document is still compared by the persistence guard.
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const entry = (leg.layers.http.requests ?? []).find(request => request.origin === 'subject' && request.path === '/api/quick-replies/save');
    if (entry) leg.layers.http.requests = [...leg.layers.http.requests, { ...entry, index: 998 }];
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
}, { survivor: true });
record('persistence-final-setting-value', ['persistence-changed-content-equal'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    const target = 'default-user/settings.json';
    const changed = [...leg.persistenceDiff.created, ...leg.persistenceDiff.modified];
    if (!changed.some(file => file.path === target)) throw new Error('settings were not written');
    const settings = leg.layers.persistence.jsonFiles.find(file => file.path === target);
    settings.text = settings.text.replace('{', '{"mutation_setting":5,');
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});
record('legs-missing-report', ['legs-present'], dir => {
    fs.rmSync(path.join(dir, 'a19-drive-pinned.json'));
});
record('corpus-tree-moved', ['corpus-identical'], dir => {
    const leg = readLeg(dir, 'a19-drive-gotavern.json');
    leg.corpusTreeSha256 = 'f'.repeat(64);
    writeLeg(dir, 'a19-drive-gotavern.json', leg);
});

const survived = results.filter(result => result.ok !== true);
const teeth = {
    schema: 'a19-oracle-teeth-v1',
    baseline: { verdict: baseline.comparison?.verdict ?? null, failedGuards: baseline.comparison?.failedGuards ?? [] },
    mutations: results.length,
    killed: results.length - survived.length,
    survived: survived.map(result => result.name),
    ok: survived.length === 0,
    results,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, `${JSON.stringify(teeth, null, 2)}\n`, 'utf8');
fs.rmSync(scratch, { recursive: true, force: true });
console.log(JSON.stringify({ ok: teeth.ok, killed: `${teeth.killed}/${teeth.mutations}`, survived: teeth.survived }));
if (!teeth.ok) {
    for (const result of survived) console.error(`${result.name}: ${result.error}`);
    process.exitCode = 1;
}
