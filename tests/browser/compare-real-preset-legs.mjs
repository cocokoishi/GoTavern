// Compare both complete peer transcripts, the actual chat and the
// live order after loading each of the two public file presets. Where
// --preset-a is supplied the enabled-row check uses original text
// locally. Never upload private reports or the original files.
import { chatReady, fileMatches, observedMarkers, ranBothCalls, readPreset, transcriptsEqual } from './file-preset-evidence.mjs';

import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const presetAFlag = argv.indexOf('--preset-a');
const presetAPath = presetAFlag >= 0 ? argv[presetAFlag + 1] : null;
const presetBFlag = argv.indexOf('--preset-b');
const presetBPath = presetBFlag >= 0 ? argv[presetBFlag + 1] : null;
const positionals = argv.filter((arg, index) => !arg.startsWith('--') && !(presetAFlag >= 0 && index === presetAFlag + 1) && !(presetBFlag >= 0 && index === presetBFlag + 1));
const [gotavernA, pinnedA, gotavernB, pinnedB] = positionals;
if (!gotavernA || !pinnedA || !gotavernB || !pinnedB) {
    console.error('usage: node compare-real-preset-legs.mjs <gotavern-a.json> <pinned-a.json> <gotavern-b.json> <pinned-b.json>');
    process.exit(2);
}

// A MISSING LEG IS A NAMED FAILURE, NOT A CRASH. Run 40257173478 died on ENOENT here, so the run carried a
// stack trace instead of a verdict and the actual finding was buried under it.
const missingLegs = [];
const load = file => {
    if (!fs.existsSync(file)) {
        missingLegs.push(path.basename(file));
        return null;
    }
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        missingLegs.push(`${path.basename(file)} (unreadable: ${error.message})`);
        return null;
    }
};

// The completion request, not the models poll: the pinned frontend lists models before a send when the
// source is custom, and that request carries no context at all.
// WHICH REQUEST. Since the Q12 change a leg produces TWO context requests per subject: one before the helper
// mutates the in-use preset and one after. Selecting ".at(-1)" would silently compare only the second and lose
// the "the mutation changed something" half, so the caller names the index and the comparator checks both.
const contextRequest = (report, which = -1) => {
    const all = (report?.peerRequests ?? []).filter(entry => /chat\/completions/.test(entry.path ?? ''));
    if (which < 0) return all.at(which) ?? null;
    return all[which] ?? null;
};
const contextRequestCount = report => (report?.peerRequests ?? []).filter(entry => /chat\/completions/.test(entry.path ?? '')).length;

const messagesOf = body => {
    try {
        return JSON.parse(body)?.messages ?? null;
    } catch {
        return null;
    }
};

const sameRequest = (left, right) => {
    if (!left || !right) return { equal: false, reason: 'a leg produced no chat/completions request' };
    if (left.sha256 !== right.sha256) {
        return {
            equal: false,
            reason: `bodies differ: gotavern ${left.sha256.slice(0, 12)} (${left.byteLength} B) vs pinned ${right.sha256.slice(0, 12)} (${right.byteLength} B)`,
        };
    }
    const leftMessages = messagesOf(left.body);
    const rightMessages = messagesOf(right.body);
    const messagesEqual = JSON.stringify(leftMessages) === JSON.stringify(rightMessages);
    return { equal: messagesEqual, reason: messagesEqual ? null : 'message arrays differ although the bodies hash the same' };
};

const markersIn = body => new Set([...String(body ?? '').matchAll(/MARK_\d{6}/g)].map(match => match[0]));


const cases = [
    ['A', gotavernA, pinnedA],
    ['B', gotavernB, pinnedB],
];
const reports = Object.fromEntries(cases.map(([name, go, node]) => [name, { go: load(go), node: load(node) }]));

const guards = {};
const details = {};
const originals = { A: readPreset('A', presetAPath), B: readPreset('B', presetBPath) };

for (const [name, pair] of Object.entries(reports)) {
    for (const [leg, subject] of [['go', 'gotavern'], ['node', 'pinned']]) {
        const report = pair[leg];
        guard(name + '-' + subject + '-loaded-order', () => fileMatches(report, originals[name])
            ? [] : ['file, order or permissions differ from the selected preset']);
        guard(name + '-' + subject + '-selected-chat', () => chatReady(report, subject)
            ? [] : ['no completed drive over the selected stock chat']);
        guard(name + '-' + subject + '-appended-prompt', () => ranBothCalls(report)
            ? [] : ['the two generations must straddle exactly one in-use prompt insertion']);
    }
    guard('transcript' + name, () => transcriptsEqual(pair)
        ? [] : ['expected equal model lookup and two complete POST requests with verified headers and bodies']);
}


guard('legsPresent', () => (missingLegs.length === 0 ? [] : [`${missingLegs.length} leg report(s) missing or unreadable: ${missingLegs.join(', ')}`]));

guard('legsDrove', () => {
    const problems = [];
    for (const [name, pair] of Object.entries(reports)) {
        for (const [leg, report] of Object.entries(pair)) {
            if (!report) continue; // legsPresent reports it by name
            const structure = report.structure ?? {};
            if (structure.ok !== true) problems.push(`${leg}/${name}: the preset did not load (${JSON.stringify(structure).slice(0, 160)})`);
            if (!contextRequest(report)) problems.push(`${leg}/${name}: no chat/completions request reached the peer`);
            const expected = report.expected ?? {};
            if (structure.prompts !== expected.prompts) {
                problems.push(`${leg}/${name}: client reported ${structure.prompts} prompts, the fixture has ${expected.prompts}`);
            }
            if (!(structure.rows > 0) || !(structure.enabled > 0)) {
                problems.push(`${leg}/${name}: the frontend reported ${structure.rows} order rows / ${structure.enabled} enabled, which cannot describe a loaded preset`);
            }
        }
    }
    return problems;
});

// THE ORACLE FOR THE FRONTEND'S OWN VIEW OF THE PRESET IS PINNED, NOT A NUMBER THIS FILE WROTE DOWN.
// Measured in run 40257173478: the frontend reports 98 rows / 56 enabled for preset A where the raw
// enabledBitmap string says 109 / 66, so a written-down expectation was wrong about the frontend for a
// reason that has nothing to do with GoTavern.
guard('structureMatchesTheOracle', () => {
    const problems = [];
    for (const [name, pair] of Object.entries(reports)) {
        if (!pair.go || !pair.node) continue;
        for (const key of ['prompts', 'rows', 'enabled']) {
            const left = pair.go.structure?.[key];
            const right = pair.node.structure?.[key];
            if (left !== right) problems.push(`preset ${name}: ${key} is ${left} on GoTavern and ${right} on pinned`);
        }
    }
    return problems;
});

guard('presetAEqualsAcrossLegs', () => equalityProblems('A'));
guard('presetBEqualsAcrossLegs', () => equalityProblems('B'));

guard('goATavernDiffersFromGoB', () => {
    const left = contextRequest(reports.A?.go, 0);
    const right = contextRequest(reports.B?.go, 0);
    if (!left || !right) return ['the GoTavern legs did not both produce a request'];
    if (left.sha256 === right.sha256) {
        return ['GoTavern produced the SAME request for preset A and preset B: the implementation is ignoring the preset, or the harness is not changing it'];
    }
    return [];
});

guard('bUnreferencedPromptsAbsentOnBothLegs', () => {
    if (presetBPath) {
        const placed = new Set(originals.B.order.map(row => row.identifier));
        const excluded = originals.B.prompts.filter(prompt => !placed.has(prompt.identifier)
            && prompt.enabled === true && prompt.content?.trim());
        if (!excluded.length) return ['file B has no unreferenced text to check'];
        for (const leg of Object.values(reports.B)) {
            const messages = messagesOf(contextRequest(leg, 0)?.body);
            if (!messages?.length) return ['missing B requests'];
            if (excluded.some(prompt => messages.some(message => message.content?.includes(prompt.content))))
                return ['an unused B prompt reached a message verbatim'];
        }
        return [];
    }
    const excluded = observedMarkers(originals.B, 'unreferenced');
    if (!excluded.length) return ['no unused enabled prompt is distinguishable in file B'];
    details.bUnreferenced = excluded;
    const problems = [];
    for (const report of Object.values(reports.B)) {
        const markers = markersIn(contextRequest(report, 0)?.body);
        if (!markers.size) problems.push('file B lacks live preset markers');
        if (excluded.some(marker => markers.has(marker))) problems.push('a marked unused B prompt was sent');
    }
    return problems;
});

guard('aEnabledRowPointingAtDisabledPromptContributes', () => {
    const left = markersIn(contextRequest(reports.A.go, 0)?.body);
    const right = markersIn(contextRequest(reports.A.node, 0)?.body);
    if (presetAPath) {
        let preset = null;
        try { preset = JSON.parse(fs.readFileSync(presetAPath, 'utf8')); }
        catch (error) { return ['--preset-a could not be read: ' + error.message]; }
        const byIdentifier = new Map((preset.prompts || []).map(p => [p.identifier, p]));
        const qualifying = [];
        for (const entry of (preset.prompt_order || [])) {
            for (const row of (entry.order || [])) {
                const prompt = byIdentifier.get(row.identifier);
                if (row.enabled === true && prompt && prompt.enabled === false
                    && typeof prompt.content === 'string' && prompt.content.trim().length > 0) {
                    qualifying.push(prompt.content);
                }
            }
        }
        if (qualifying.length === 0) {
            return ['no enabled order row points at a disabled prompt in this preset, so this fixture does not exercise the property'];
        }
        const bodiesOf = report => String(contextRequest(report, 0)?.body ?? '');
        const leftBodies = bodiesOf(reports.A?.go);
        const rightBodies = bodiesOf(reports.A?.node);
        const arrivedLeft = qualifying.filter(text => leftBodies.includes(text));
        const arrivedRight = qualifying.filter(text => rightBodies.includes(text));
        details.aTextBodies = {
            qualifying: qualifying.length,
            arrivedGotavern: arrivedLeft.length,
            arrivedPinned: arrivedRight.length,
        };
        if (arrivedLeft.length === 0 || arrivedRight.length === 0) {
            return ['no enabled-row body arrived verbatim on both legs (gotavern ' + arrivedLeft.length
                + ' of ' + qualifying.length + ', pinned ' + arrivedRight.length + ' of ' + qualifying.length
                + '). Bodies carrying macros are substituted before they reach the request, so verbatim text '
                + 'is the strict form of this question; a zero here means either nothing contributed or '
                + 'everything was substituted, and this guard does not distinguish those.'];
        }
        return [];
    }

    const targets = observedMarkers(originals.A, 'enabled');
    const shared = targets.filter(marker => left.has(marker) && right.has(marker));
    if (shared.length === 0) return ['no marked disabled prompt with an enabled order row reached both peers'];
    details.aSharedMarkers = shared.length;
    details.aMarkerRequests = { gotavern: contextRequestCount(reports.A?.go), pinned: contextRequestCount(reports.A?.node) };
    return [];
});

// Q12: after the helper mutates the in-use preset, the NEXT request must differ from the one before it, and each
// must still equal its counterpart on the other subject. The first half is what a backend that ignored the
// mutation would fail; the second is what a helper that mutated only its own copy would fail.
guard('presetMutationChangeRequest', () => {
    const problems = [];
    for (const [name, pair] of Object.entries(reports)) {
        if (!pair.go || !pair.node) continue;
        const goBefore = contextRequest(pair.go, 0);
        const goAfter = contextRequest(pair.go, 1);
        const nodeBefore = contextRequest(pair.node, 0);
        const nodeAfter = contextRequest(pair.node, 1);
        if (contextRequestCount(pair.go) < 2) problems.push(`preset ${name}: the GoTavern leg produced ${contextRequestCount(pair.go)} context request(s), so a before/after pair cannot be compared`);
        if (contextRequestCount(pair.node) < 2) problems.push(`preset ${name}: the pinned leg produced ${contextRequestCount(pair.node)} context request(s)`);
        if (goBefore && goAfter && goBefore.sha256 === goAfter.sha256) {
            problems.push(`preset ${name}: GoTavern sent the SAME request before and after the helper mutated the preset, so the mutation did not reach the model context`);
        }
        if (nodeBefore && nodeAfter && nodeBefore.sha256 === nodeAfter.sha256) {
            problems.push(`preset ${name}: pinned sent the same request before and after the mutation, so this leg cannot discriminate`);
        }
        if (goAfter && nodeAfter && goAfter.sha256 !== nodeAfter.sha256) {
            problems.push(`preset ${name}: after the mutation the requests differ between GoTavern and pinned`);
        }
    }
    return problems;
});
guard('harnessDiscriminates', () => {
    const a = contextRequest(reports.A?.go, 0)?.sha256;
    const b = contextRequest(reports.B?.go, 0)?.sha256;
    const na = contextRequest(reports.A?.node, 0)?.sha256;
    const nb = contextRequest(reports.B?.node, 0)?.sha256;
    if (a && b && a === b) return ['HARNESS NON-DISCRIMINATING: preset A and preset B produced identical GoTavern captures'];
    if (na && nb && na === nb) return ['HARNESS NON-DISCRIMINATING: preset A and preset B produced identical pinned captures'];
    return [];
});

function equalityProblems(name) {
    const pair = reports[name] ?? {};
    if (!pair.go || !pair.node) return [`preset ${name}: a leg report is missing, so there is nothing to compare (legsPresent names which)`];
    const verdict = sameRequest(contextRequest(pair.go, 0), contextRequest(pair.node, 0));
    return verdict.equal ? [] : [verdict.reason];
}

function guard(guardName, run) {
    const problems = run();
    guards[guardName] = problems.length === 0;
    if (problems.length > 0) details[`${guardName}Problems`] = problems;
}

const failedGuards = Object.entries(guards).filter(([, ok]) => !ok).map(([guardName]) => guardName);
const artefact = {
    schemaVersion: 2,
    question: 'Do both file presets and their in-use modifications produce the same requests on both servers?',
    fixtures: Object.fromEntries(Object.entries(reports).map(([name, pair]) => [name, {
        gotavern: pair.go ? { preset: pair.go.preset, structure: pair.go.structure, requests: pair.go.peerRequests.map(summarize) } : null,
        pinned: pair.node ? { preset: pair.node.preset, structure: pair.node.structure, requests: pair.node.peerRequests.map(summarize) } : null,
    }])),
    missingLegs,
    guards,
    details,
    failedGuards,
    verdict: failedGuards.length === 0 ? 'match' : 'mismatch',
    notCompared: [
        'the two unused prompts with empty bodies have no distinct marker',
        'embedded preset regex and scripts are declined in these drives',
        'streaming (Q19), reload/swipe/regenerate/continue (Q20) and a real provider (rule 22) are not exercised',
    ],
};

function summarize(request) {
    if (!request) return null;
    return { path: request.path, byteLength: request.byteLength, sha256: request.sha256, messages: messagesOf(request.body)?.length ?? null };
}

process.stdout.write(`${JSON.stringify(artefact, null, 2)}\n`);
if (artefact.verdict !== 'match') {
    console.error(`real-preset comparison failed: ${failedGuards.join(', ')}`);
    process.exitCode = 1;
}
