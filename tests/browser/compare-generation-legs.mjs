#!/usr/bin/env node
// Compare two generation-probe legs (GoTavern vs pinned) captured with the SAME drive.
//
// Usage: node compare-generation-legs.mjs <gotavern-report.json> <pinned-report.json>
//
// The probe already answers the harder question ("does a send produce a provider request?").
// This compares the two records the same drive produced:
//   * the provider requests (method, target, body length, body SHA-256),
//   * the chat-completions body when both legs captured it (message-by-message),
//   * the generation event sequence, normalised so prompt-manager DRY RUNS (which the frontend
//     starts on its own and which never issue a provider request) do not masquerade as a missing
//     real event,
//   * the post-send DOM state.
//
// A difference is a FINDING, not a failure of this script: it exits 0 after printing a structured
// comparison so the difference can be reported instead of being hidden behind a non-zero exit.
//
// The exception is a guard that says the differential was UNFAITHFUL -- a window that began in the
// middle of a generation, or a leg that never reached a sendable state. Such a record cannot support
// a claim about either server, so `guards` is checked and a false guard exits 1 after the comparison
// is printed (the caller redirects stdout to the artifact; the exit status is what fails the run).

import fs from 'node:fs/promises';
import process from 'node:process';
import { BY_ID } from './sources.mjs';

// THE DRIVE FACTS FOR THE SOURCE THIS LEG WAS RUN WITH, read from the catalog rather than copied here.
//
// PROBE_SOURCE names the source the two legs were captured with. An UNKNOWN name is an error, not an
// empty object: a typo used to produce an artifact with no seam claim at all, which reads exactly like
// a source that has no seam, and that silent shape is what this lane exists to remove.
const currentSource = () => {
    const id = process.env.PROBE_SOURCE ?? 'custom';
    const source = BY_ID.get(id);
    if (!source) {
        throw new Error(`PROBE_SOURCE=${id} is not a source in tests/browser/sources.mjs, so this comparison cannot say how its legs were aimed`);
    }
    return source;
};

const sourceDriveParameters = report => {
    const source = currentSource();
    if (!source.driveParameters) {
        return {};
    }
    return source.driveParameters(report);
};

const [gotavernPath, pinnedPath] = process.argv.slice(2);
if (!gotavernPath || !pinnedPath) {
    console.error('usage: node compare-generation-legs.mjs <gotavern-report.json> <pinned-report.json>');
    process.exit(2);
}

// The probe records generation events with a JSON summary of their arguments. Only some events
// carry dryRun, and the frontend also runs a prompt-manager dry generation that never sends, so a
// flat event-name sequence is not comparable. Compare MILESTONES that a send must produce instead:
// exactly one real GENERATION_STARTED, one real GENERATE_AFTER_DATA, and the completion events.
const isDry = event => String(event.dryRun ?? '').includes('true]') || String(event.dryRun ?? '').includes(',true]');

const milestonesOf = events => {
    const count = (name, predicate = () => true) => events.filter(event => event.name === name && predicate(event)).length;
    return {
        realGenerationStarted: count('GENERATION_STARTED', event => !isDry(event)),
        dryGenerationStarted: count('GENERATION_STARTED', isDry),
        realAfterData: count('GENERATE_AFTER_DATA', event => !isDry(event)),
        dryAfterData: count('GENERATE_AFTER_DATA', isDry),
        chatCompletionSettingsReady: count('CHAT_COMPLETION_SETTINGS_READY'),
        generationEnded: count('GENERATION_ENDED'),
    };
};

// THE SEND WINDOW: the click to the send's own completion, and nothing after it.
//
// WHY THE TAIL IS CUT, with the measurement rather than an argument: the prompt manager re-renders
// itself after a send (PromptManager.js:760 now renders on MESSAGE_RECEIVED, and its `render(true)`
// runs `tryGenerate()` -> `Generate('normal', {}, true)`, openai.js:707-713). That dry assembly is a
// UI refresh, and HOW MANY of them coalesce out of the debounce is not a property of either server:
// two pinned legs recorded with the SAME probe minutes apart put 1 and then 2 dry assemblies after
// GENERATION_ENDED, and the pre-send count likewise moved between 1 and 2 on one leg. A value that
// moves on one leg run-to-run is a race, not a contract (AGENTS.md rule 18), so it is RECORDED as
// `afterSend` context and is not part of the compared milestones.
//
// The cut is exact and source-derived, not a heuristic: a generation emits GENERATE_AFTER_DATA at
// script.js:5318 and ends either at script.js:5320 (`if (dryRun) return`) or, when it is real, at
// GENERATION_ENDED (hideStopButton, script.js:3536). A dry generation cannot START inside this window
// either: `Generate` sets `is_send_press` for a real send (script.js:4400) and promptManager.render()
// waits for `!is_send_press` (PromptManager.js:868), so the next dry assembly begins only after the
// send has finished. An abort ends the window at GENERATION_STOPPED (script.js:5618) if no
// GENERATION_ENDED was recorded.
const sendWindow = report => {
    const events = report.events ?? [];
    let end = events.findIndex(event => event.name === 'GENERATION_ENDED');
    if (end === -1) {
        end = events.findIndex(event => event.name === 'GENERATION_STOPPED');
    }
    return end === -1 ? { window: events, afterSend: [] } : { window: events.slice(0, end + 1), afterSend: events.slice(end + 1) };
};

const milestones = report => milestonesOf(sendWindow(report).window);

// Context, so the excluded dry assemblies are visible in the artifact instead of hidden by the cut.
const surrounding = report => {
    const { window, afterSend } = sendWindow(report);
    const counters = events => ({
        events: events.length,
        dryGenerationStarted: events.filter(event => event.name === 'GENERATION_STARTED' && isDry(event)).length,
        dryAfterData: events.filter(event => event.name === 'GENERATE_AFTER_DATA' && isDry(event)).length,
    });
    return {
        // Recorded before the click, because the drive's own setup (selecting the chat-completion
        // source/model) starts the prompt manager's dry generation. Excluded from the window.
        beforeClick: { events: report.eventsBeforeClick?.count ?? null },
        sendWindow: counters(window),
        afterSend: counters(afterSend),
        // Whole drive, every mode: the number that says both legs ran the same NUMBER of Generate
        // invocations whatever the window did.
        wholeDrive: report.generateLifecycle ?? null,
    };
};

const providerRequests = report => (report.recording ?? []).map(request => ({
    method: request.method,
    path: request.path,
    bodyLength: request.bodyLength,
    bodySha256: request.bodySha256,
}));

// WHOLE-DRIVE Generate lifecycle, deliberately NOT windowed. The milestone counters above answer
// "what happened after the send"; this answers "how many generations did the page run in total, and
// how many of them were dry", which is the only way a reader can tell a BEHAVIOUR difference from a
// difference in where the observation window fell. A window once began a few statements before the
// send click and captured the tail of a dry generation that the drive's own setup had started, which
// made the pinned leg look like it ran one more dry assembly than GoTavern. It had not.
const invocations = report => {
    const lifecycle = report.generateLifecycle ?? null;
    if (!lifecycle) {
        return { recorded: false };
    }
    return {
        recorded: true,
        started: lifecycle.started,
        dryStarted: lifecycle.dryStarted,
        realStarted: lifecycle.realStarted,
        dryAfterData: lifecycle.dryAfterData,
        ended: lifecycle.ended,
    };
};

// WINDOW INTEGRITY. This is the property the recorded difference in the committed artifact turned
// out to be about, so it is now checked rather than assumed. Inside the reported window a generation
// that STARTED there emits exactly one GENERATE_AFTER_DATA (script.js:5318) -- a dry one ends there
// (script.js:5320), a real one continues to GENERATION_ENDED -- so a complete window holds one
// AFTER_DATA per STARTED of the same kind. A window that began while a generation was already
// running breaks that pairing: it captures the tail (AFTER_DATA) without the head (STARTED).
// Measured on the superseded legs: pinned recorded dryStarts 1 / dryAfterData 2 while GoTavern
// recorded 1 / 1, and the same 1-vs-2 asymmetry moved to the OTHER leg in other modes of the same
// harness, which is only possible if it belongs to the recording boundary and not to a server.
const windowIntegrity = report => {
    const counters = milestones(report);
    return {
        dryGenerationStarted: counters.dryGenerationStarted,
        dryAfterData: counters.dryAfterData,
        realGenerationStarted: counters.realGenerationStarted,
        realAfterData: counters.realAfterData,
        complete: counters.dryGenerationStarted === counters.dryAfterData
            && counters.realGenerationStarted === counters.realAfterData,
    };
};

// THE INVOCATION TRAIL. Every GENERATION_STARTED inside the window opens an invocation, and every
// GENERATE_AFTER_DATA is attributed to the nearest preceding one, so a dry pass that merely OVERLAPS the
// send in time is a separate invocation rather than a phantom assembly of the send. Recorded in full in
// the artifact: a reader must be able to see that the extra counting invocation exists and why it is not
// the defect.
// PAIR BY KIND, NOT BY ADJACENCY. An earlier version attributed every GENERATE_AFTER_DATA to the
// NEAREST PRECEDING GENERATION_STARTED. The groq drive proved that wrong: its counting pass starts
// between the real send's STARTED and the real send's AFTER_DATA, so the real assembly was attributed
// to the DRY invocation and the real invocation was left with NONE -- the send-window guard then
// refused a perfectly faithful drive, and the same trail read differently on the other leg purely
// because the ordering of two independent events differed. Both events carry their own dryRun flag, so
// the honest pairing is by KIND: a non-dry AFTER_DATA belongs to the last non-dry STARTED, a dry one to
// the last dry STARTED. Anything left unpaired is reported rather than dropped, so a genuinely
// unattributable assembly still fails the guard instead of disappearing.
const invocationTrail = report => {
    const events = sendWindow(report).window;
    const invocations = [];
    const unmatchedAfterData = [];
    for (const event of events) {
        if (event.name === 'GENERATION_STARTED') {
            invocations.push({ dryRun: isDry(event), t: event.t ?? null, afterData: [] });
            continue;
        }
        if (event.name === 'GENERATE_AFTER_DATA') {
            const dry = isDry(event);
            const target = [...invocations].reverse().find(invocation => invocation.dryRun === dry);
            if (target) {
                target.afterData.push(dry);
            } else {
                unmatchedAfterData.push(dry);
            }
        }
    }
    return { invocations, unmatchedAfterData };
};

// The milestones two legs must AGREE on. The independent counting invocations are excluded -- their
// number is a race (measured 1, 1 and 0 across three drives that all returned the same count), so
// comparing it would make the artifact flaky rather than faithful (rule 18). They stay recorded in
// `generationInvocations` as context a reader can inspect.
const comparableMilestones = report => {
    const { invocations } = invocationTrail(report);
    const real = invocations.filter(invocation => !invocation.dryRun);
    const counters = milestones(report);
    return {
        realInvocations: real.length,
        realAfterDataInRealInvocation: real.length === 1 ? real[0].afterData.filter(isDryValue => isDryValue === false).length : -1,
        dryAfterDataInRealInvocation: real.length === 1 ? real[0].afterData.filter(isDryValue => isDryValue === true).length : -1,
        chatCompletionSettingsReady: counters.chatCompletionSettingsReady,
        generationEnded: counters.generationEnded,
    };
};

// The guards that say the differential was FAITHFUL. A send issued while the frontend was already
// assembling a prompt interleaves two assemblies and compares a state no user can act from, and a
// window that holds half a generation cannot be compared at all.
const guards = (gotavern, pinned) => {
    const quiesced = report => report.quiescence?.quiesced === true;
    const settled = report => report.settle?.settledIdle === true;
    const complete = report => windowIntegrity(report).complete === true;
    // EXACTLY ONE NON-DRY INVOCATION IN THE WINDOW, WITH EXACTLY ONE NON-DRY AFTER_DATA AND NONE DRY;
    // INDEPENDENT COUNTING INVOCATIONS ARE RECORDED BUT NOT ATTRIBUTED.
    //
    // This used to be a WINDOW-level rule -- "no dry assembly anywhere between the click and
    // GENERATION_ENDED" -- and that was right while a token count came back instantly from the
    // guesstimate fallback. Once counts are real the frontend's counting pass takes time and can
    // interleave with the send: on three consecutive GoTavern drives that all returned the SAME correct
    // count, its invocation began 11 ms AFTER the real send started, then 401 ms BEFORE it, then not at
    // all. A window rule therefore flags whichever run happens to interleave, which is a race and not a
    // contract (rule 18), while the defect it exists for is a dry pass belonging to the REAL send -- which
    // a window cannot tell apart from a separate invocation.
    //
    // So every GENERATE_AFTER_DATA is attributed to the nearest preceding GENERATION_STARTED and the REAL
    // invocation is judged alone. The old defect still fails: a dry AFTER_DATA attributed to the real
    // invocation is precisely what `afterData` counts, and a second real invocation still fails the
    // count. The only assumption dropped is that a dry invocation cannot overlap the send in time.
    const sendOnly = report => {
        const { invocations, unmatchedAfterData } = invocationTrail(report);
        if (unmatchedAfterData.length > 0) return false;
        // NO INVOCATION MAY OWN TWO ASSEMBLIES. Pairing by kind removes the adjacency artefact, and
        // this keeps the defect that guard exists for: if the REAL send assembled dry, its dry
        // AFTER_DATA pairs with a dry invocation that already had one, so the double emission shows up
        // here instead of silently joining a counting pass. Measured both ways -- the faithful groq
        // trail (real, then a dry pass that emits its own) gives every invocation exactly one, and a
        // leg with its dry GENERATION_STARTED removed fails on `unmatchedAfterData` alone.
        if (invocations.some(invocation => invocation.afterData.length > 1)) return false;
        const real = invocations.filter(invocation => !invocation.dryRun);
        if (real.length !== 1) return false;
        const afterData = real[0].afterData;
        if (afterData.length !== 1) return false;
        return afterData[0] === false;
    };
    return {
        // EQUAL AND EMPTY IS NOT A PASS. A final text that is empty on both legs compares equal and would
        // record a vacuous success -- the same class of defect as asserting a racy tick alignment.
        finalTextNonEmpty: typeof gotavern.postSend?.finalAssistantText === 'string' && gotavern.postSend.finalAssistantText.length > 0
            && typeof pinned.postSend?.finalAssistantText === 'string' && pinned.postSend.finalAssistantText.length > 0,
        bothLegsQuiescedBeforeSend: quiesced(gotavern) && quiesced(pinned),
        bothLegsSettledAfterSend: settled(gotavern) && settled(pinned),
        bothWindowsHoldCompleteGenerations: complete(gotavern) && complete(pinned),
        sendWindowHoldsExactlyOneRealSendAndNoDryAssembly: sendOnly(gotavern) && sendOnly(pinned),
    };
};

const postBody = report => {
    const request = (report.recording ?? []).find(entry => entry.method === 'POST' && entry.body);
    if (!request) return null;
    try {
        return JSON.parse(request.body);
    } catch {
        return null;
    }
};

const bodyDiff = (left, right) => {
    const differences = [];
    if (!left || !right) return ['one leg captured no POST body'];
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    for (const key of rightKeys) {
        if (!(key in left)) differences.push(`field only in pinned: ${key}`);
    }
    for (const key of leftKeys) {
        if (!(key in right)) differences.push(`field only in GoTavern: ${key}`);
    }
    for (const key of leftKeys) {
        if (!(key in right)) continue;
        if (JSON.stringify(left[key]) !== JSON.stringify(right[key])) {
            if (key === 'messages' && Array.isArray(left[key]) && Array.isArray(right[key])) {
                const lengthNote = left[key].length === right[key].length ? `${left[key].length} messages` : `${left[key].length} vs ${right[key].length} messages`;
                for (let index = 0; index < Math.max(left[key].length, right[key].length); index++) {
                    // `JSON.stringify(undefined)` RETURNS undefined, NOT A STRING. When the two message
                    // arrays have different lengths, the shorter leg's element at the longer index is
                    // undefined, and `.slice` on it crashed the comparator instead of reporting the
                    // difference (measured: Third-party extension compatibility 41572575184, the Windows
                    // cross-platform job's rpg-companion cancel leg: the comparator wrote 0 bytes and the
                    // runner could only report "did not match or did not drive"). The fallback is a
                    // STRING so a length difference is a reported difference, not a crash.
                    const leftMessage = JSON.stringify(left[key][index]) ?? '<undefined>';
                    const rightMessage = JSON.stringify(right[key][index]) ?? '<undefined>';
                    if (leftMessage !== rightMessage) {
                        differences.push(`messages[${index}] differs (${lengthNote}): ` +
                            `GoTavern ${leftMessage.slice(0, 120)}... pinned ${rightMessage.slice(0, 120)}...`);
                    }
                }
            } else {
                differences.push(`field ${key} differs: GoTavern ${String(JSON.stringify(left[key])).slice(0, 120)} pinned ${String(JSON.stringify(right[key])).slice(0, 120)}`);
            }
        }
    }
    return differences;
};

// A REVERSE-PROXY DRIVE makes the frontend name the proxy URL in a confirm dialog, so the peer's
// ephemeral origin lands in a recorded dump inside postSend. A mock origin is HARNESS-derived, not
// product behaviour, and a committed artifact must not carry it: normalise rather than delete, so the
// field still compares, and let driveParameters state that the normalisation happened.
function normaliseMockOrigin(value) {
    if (value === null || value === undefined) return value ?? null;
    return JSON.parse(JSON.stringify(value, (key, inner) => (
        typeof inner === 'string' ? inner.replace(/https?:\/\/127\.0\.0\.1:\d+/g, 'http://<mock>') : inner
    )));
}

const main = async () => {
    const gotavern = JSON.parse(await fs.readFile(gotavernPath, 'utf8'));
    const pinned = JSON.parse(await fs.readFile(pinnedPath, 'utf8'));
    const comparison = {
        schemaVersion: 1,
        question: 'does the same frontend drive produce the same provider request on GoTavern and pinned?',
        // LOOPBACK, NOT THE PORTS. The legs listen on ephemeral ports, and this artifact is COMMITTED: a
    // port differs on every run and says nothing about compatibility (rule 18). What a reader needs is
    // that each leg answered on a local server, which is what this records.
    bases: { gotavern: 'loopback', pinned: 'loopback' },
        requestArrived: { gotavern: gotavern.requestArrived, pinned: pinned.requestArrived },
        providerRequests: { gotavern: providerRequests(gotavern), pinned: providerRequests(pinned) },
        milestones: { gotavern: milestones(gotavern), pinned: milestones(pinned) },
        milestoneEqual: JSON.stringify(comparableMilestones(gotavern)) === JSON.stringify(comparableMilestones(pinned)),
        // Everything the window deliberately excludes, so a reader can see it was recorded and why.
        surrounding: { gotavern: surrounding(gotavern), pinned: surrounding(pinned) },
        eventWindow: {
            gotavern: { eventsBeforeClick: gotavern.eventsBeforeClick?.count ?? null, quiescence: gotavern.quiescence ?? null, settle: gotavern.settle ?? null },
            pinned: { eventsBeforeClick: pinned.eventsBeforeClick?.count ?? null, quiescence: pinned.quiescence ?? null, settle: pinned.settle ?? null },
        },
        // DID THE CREDENTIAL TRAVEL? With a reverse proxy set the pinned server reads
        // `request.body.proxy_password` and NOT the source secret (chat-completions.js:881), and answers a bare
        // 400 {"error":true} when it is absent -- a fact this lane spent two rounds on. Recorded as a BOOLEAN
        // and never as the value, so a reader looking at a 400 knows in one glance whether the credential was
        // the problem, and the artifact cannot carry the credential itself.
        proxyPasswordPresent: {
            gotavern: (gotavern.generateCalls ?? [])[0]?.proxyPasswordPresent ?? null,
            pinned: (pinned.generateCalls ?? [])[0]?.proxyPasswordPresent ?? null,
        },
        // WHICH DRIVE PRODUCED THIS: non-stream mode paces nothing, so the frame count is not applicable here
        // and saying so is stronger than omitting the field.
        // WHICH DRIVE PRODUCED THIS, FROM THE CATALOG.
        //
        // Every field below used to be a per-source `...(process.env.PROBE_SOURCE === 'x' ? {...} : {})`
        // block: twelve blocks, copied between this file and compare-streaming-legs.mjs, and they had
        // already disagreed with each other (the generation artifact for siliconflow named its seam while
        // the streaming one did not; the streaming workers_ai artifact named a redirect requirement the
        // generation one omitted). The values are facts about the drive -- which seam aimed the Go leg,
        // which mechanism carried the peer on the pinned leg, whether the source offers a proxy at all --
        // so they live with the drive, in tests/browser/sources.mjs, and this object states the base
        // facts plus whatever the source adds.
        driveParameters: {
            mode: 'nonstream',
            frameCount: 'n/a (non-stream drive; the streaming artifacts carry PROBE_FRAME_COUNT)',
            // THE RULE, IN ONE LINE, because the next reader will otherwise assume nearest-preceding and
            // reintroduce exactly the bug this lane fixed.
            invocationPairing: 'a non-dry AFTER_DATA belongs to the last non-dry STARTED; a dry one to the last dry STARTED; an unmatched assembly, or two assemblies in one invocation, fails',
            ...sourceDriveParameters(gotavern),
        },
        guards: guards(gotavern, pinned),
        ...(currentSource().probe.peer.captureRoute ? {
            providerRoutes: { generation: { gotavern: gotavern.providerRoute, pinned: pinned.providerRoute } },
        } : {}),
        // One line, in the artifact itself, so the next reader does not assume this is the old window
        // rule: it is an INVOCATION-level assertion, and independent counting invocations are recorded
        // rather than attributed.
        guardMeaning: {
            sendWindowHoldsExactlyOneRealSendAndNoDryAssembly:
                'exactly one non-dry invocation in the window, with exactly one non-dry AFTER_DATA and none dry, and independent counting invocations recorded but not attributed',
        },
        generationInvocations: { gotavern: invocationTrail(gotavern).invocations, pinned: invocationTrail(pinned).invocations },
        generationUnmatchedAfterData: { gotavern: invocationTrail(gotavern).unmatchedAfterData, pinned: invocationTrail(pinned).unmatchedAfterData },
        // THE WHOLE-DRIVE TRAIL, including the counting invocations outside the send window. They are
        // recorded so a reader can see that an independent counting invocation exists and that it is not
        // attributed to the send; they are NOT compared, because how many coalesce out of the debounce is
        // a race (measured 0, 1 and 1 across three drives that all returned the same count).
        wholeDriveInvocations: {
            gotavern: gotavern.generateLifecycle?.invocations ?? null,
            pinned: pinned.generateLifecycle?.invocations ?? null,
        },
        comparableMilestones: { gotavern: comparableMilestones(gotavern), pinned: comparableMilestones(pinned) },
        postSend: { gotavern: normaliseMockOrigin(gotavern.postSend), pinned: normaliseMockOrigin(pinned.postSend) },
        bodyDifferences: bodyDiff(postBody(gotavern), postBody(pinned)),
    };
    comparison.providerRequestEqual =
        JSON.stringify(comparison.providerRequests.gotavern) === JSON.stringify(comparison.providerRequests.pinned);
    comparison.windowIntegrity = { gotavern: windowIntegrity(gotavern), pinned: windowIntegrity(pinned) };
    // THE REQUEST FRAMING, EMITTED BY THE RECORDER RATHER THAN WRITTEN INTO THE ARTEFACT BY HAND.
    //
    // A source may carry facts that the body digest cannot: which header NAMES arrived, and whether the
    // transport's computed content-length equals the body it measured. ai21's artefact claimed both from
    // commit cd5f66f onward, but that commit changed only artefact JSON -- no comparator ever produced
    // the block, so every re-record silently deleted it. `source.emitsRequestFraming` moves the
    // responsibility here: the values come from each leg's own recorded requests, which is the same
    // standard as every other field in this object.
    //
    // NAMES AND BOOLEANS ONLY. A header VALUE would put a credential in a committed file, so the block
    // records `authorizationPresent` and never the value; the hook in
    // tools/browser-evidence/source-hooks.mjs refuses an artefact that leaks one.
    if (currentSource().emitsRequestFraming) {
        const framingOf = report => {
            const post = (report.recording ?? []).find(entry => entry.method === 'POST');
            if (!post || !Array.isArray(post.headerNames) || post.headerNames.length === 0) return null;
            return {
                method: post.method,
                headerNames: post.headerNames,
                receivedContentLength: post.receivedContentLength ?? null,
                bodyLength: post.bodyLength,
                contentLengthMatchesBody: String(post.receivedContentLength) === String(post.bodyLength),
                authorizationPresent: post.headerNames.includes('authorization'),
            };
        };
        comparison.requestFraming = { gotavern: framingOf(gotavern), pinned: framingOf(pinned) };
        const left = comparison.requestFraming.gotavern;
        const right = comparison.requestFraming.pinned;
        comparison.requestFramingEqual = Boolean(left && right)
            && JSON.stringify(left.headerNames) === JSON.stringify(right.headerNames)
            && String(left.receivedContentLength) === String(right.receivedContentLength);
        comparison.framingNote = 'header NAMES and the transport-computed content-length, per leg; the header VALUES are deliberately not recorded (one of them is the credential). framingEqual compares the name list and the received content-length, and the verifier recomputes that flag from these two records.';
    }
    console.log(JSON.stringify(comparison, null, 2));
    // Printed to stderr so stdout stays the artifact. A false guard means the two records do not
    // describe a comparable state, and no reason recorded alongside them would make them do so.
    const failed = Object.entries(comparison.guards).filter(([, value]) => value !== true).map(([name]) => name);
    if (failed.length > 0) {
        console.error(`unfaithful generation differential, ${failed.length} guard(s) failed: ${failed.join(', ')}`);
        for (const [leg, trail] of Object.entries(comparison.generationInvocations)) {
            const real = trail.filter(invocation => !invocation.dryRun);
            if (real.length !== 1 || real[0].afterData.length !== 1 || real[0].afterData[0] !== false) {
                console.error(`  ${leg} real invocation: ${real.length} non-dry invocation(s) in the window, ` +
                    `afterData of the real one = [${real.map(invocation => invocation.afterData.join(',')).join(' | ')}] ` +
                    `(a dry AFTER_DATA attributed to the REAL invocation is the defect this guard exists for)`);
            }
        }
        for (const [leg, integrity] of Object.entries(comparison.windowIntegrity)) {
            if (integrity.complete !== true) {
                console.error(`  ${leg} window holds half a generation: dry STARTED ${integrity.dryGenerationStarted} vs dry AFTER_DATA ${integrity.dryAfterData}, ` +
                    `real STARTED ${integrity.realGenerationStarted} vs real AFTER_DATA ${integrity.realAfterData}`);
            }
        }
        process.exitCode = 1;
    }
};

await main();
