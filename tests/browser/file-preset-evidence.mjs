// Independent of the page controls. These checks use the original files,
// the peer transcript and the chat the browser actually opened.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { selectedChat, helperTranscript } from './helper-evidence.mjs';
import { pinnedExtension } from './pinned-extensions.mjs';

export function readPreset(letter, file) {
    const bytes = readFileSync(file ?? new URL('./fixtures/real/preset-' + letter.toLowerCase() + '.json', import.meta.url));
    const preset = JSON.parse(bytes);
    // openai.js:695-699 and PromptManager.js:438,1207 select the global
    // order. Preset A also stores a separate order for a different ID.
    const orders = preset.prompt_order.filter(row => row.character_id === 100001);
    if (orders.length !== 1 || !orders[0].order.length) throw Error('Expected one active global order');
    const order = orders[0].order.map(({ identifier, enabled }) => ({ identifier, enabled }));
    const answers = [];
    if (preset.extensions?.regex_scripts?.length) answers.push('decline-preset-regex');
    if (preset.extensions?.tavern_helper?.scripts?.length) answers.push('decline-preset-helper');
    return {
        digest: createHash('sha256').update(bytes).digest('hex'),
        size: bytes.length, order, answers,
        scriptCount: preset.extensions?.tavern_helper?.scripts?.length ?? 0,
        prompts: preset.prompts,
    };
}

export function fileMatches(leg, fixture) {
    const s = leg?.structure;
    return s?.ok === true && s.selected === leg?.preset?.name
        && leg?.preset?.sha256 === fixture.digest && leg.preset.bytes === fixture.size
        && s.prompts === fixture.prompts.length && s.orderId === 100001
        && s.rows === fixture.order.length && s.enabled === fixture.order.filter(x => x.enabled).length
        && isDeepStrictEqual(s.order, fixture.order)
        && s.regexAllowed === false && s.helperAllowed === false && s.helperScripts === fixture.scriptCount
        && isDeepStrictEqual(leg.answers, fixture.answers);
}

export function chatReady(leg, subject) {
    return selectedChat(leg, subject, leg?.preset?.name, false)
        && leg.extensionRevision === pinnedExtension('tavern-helper').commit
        && leg.connectionOk === true && leg.generation?.peerRequests === 3
        && leg.steps?.length > 0 && leg.steps.every(step => step.ok === true);
}

export function ranBothCalls(leg) {
    const outcome = leg?.generation?.outcome;
    const before = leg?.structure?.order?.map(row => row.identifier);
    const calls = leg?.peerRequests;
    const marker = 'Q12_PRESET_MUTATION_MARKER';
    return before?.length > 0 && !before.includes('gotavern-q12-marker')
        && isDeepStrictEqual(outcome?.mutation?.before, before)
        && isDeepStrictEqual(outcome?.mutation?.after, [...before, 'gotavern-q12-marker'])
        && outcome.first === 'REAL-PRESET-REPLY' && outcome.second === 'REAL-PRESET-REPLY'
        && isDeepStrictEqual(outcome.errors, {})
        && calls?.length === 3
        && calls[1].body?.includes('REAL_PRESET_PROBE_USER') && calls[2].body?.includes('REAL_PRESET_PROBE_USER')
        && !calls[1].body.includes(marker) && calls[2].body.includes(marker);
}

export function transcriptsEqual(pair) {
    return helperTranscript(pair.go, true) && helperTranscript(pair.node, true)
        && isDeepStrictEqual(pair.go.peerRequests, pair.node.peerRequests);
}

export function observedMarkers(fixture, kind) {
    const order = new Map(fixture.order.map(row => [row.identifier, row.enabled]));
    const selected = fixture.prompts.filter(p => kind === 'enabled'
        ? order.get(p.identifier) === true && p.enabled === false
        : !order.has(p.identifier) && p.enabled === true);
    return selected.flatMap(prompt => String(prompt.content ?? '').match(/MARK_\d{6}/g) ?? []);
}
