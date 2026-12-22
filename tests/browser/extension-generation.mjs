import { sha256 } from './third-party-extensions.mjs';

// A non-streaming drive may begin with GET /models. Its empty digest says
// nothing about the first completion. Validate the recorder's bytes before
// using a digest to classify later calls from the extension.
function inspectRequests(leg, projection, mode) {
    if (leg?.requestArrived !== true || !Array.isArray(leg.recording)
        || !Array.isArray(projection) || leg.recording.length !== projection.length) {
        return { error: 'missing recording or inconsistent request count' };
    }
    const index = leg.recording.findIndex(r => r.method === 'POST');
    if (index < 0) return { error: 'missing first completion' };
    for (const [i, req] of leg.recording.entries()) {
        const { method, path, body, bodyLength, bodySha256 } = req;
        if (typeof body !== 'string' || bodyLength !== Buffer.byteLength(body) || bodySha256 !== sha256(body)) {
            return { error: 'recorded body length or digest at request ' + i };
        }
        if (i < index ? method !== 'GET' || path !== '/models' || bodyLength !== 0
            : method !== 'POST' || path !== '/chat/completions' || !bodyLength) {
            return { error: 'unexpected method, target or body at request ' + i };
        }
        const item = projection[i];
        if (item?.method !== method || item.path !== path || item.bodyLength !== bodyLength || item.bodySha256 !== bodySha256) {
            return { error: 'comparison disagrees with request ' + i };
        }
    }
    if (mode === 'cancel') {
        const request = leg.recording[index];
        if (!Number.isFinite(leg.streamState?.stopClickedAt) || leg.settle?.stoppedEmitted !== true
            || !leg.events?.some(e => e.name === 'GENERATION_STOPPED')) {
            return { error: 'missing Stop click or event' };
        }
        if (request.clientDisconnected !== true || !(request.framesWritten > 0)) {
            return { error: 'no disconnection during the first completion' };
        }
    }
    return { index, request: leg.recording[index] };
}

function firstCompletion(gotavern, pinned, parsed, mode) {
    const go = inspectRequests(gotavern, parsed?.providerRequests?.gotavern, mode);
    const stock = inspectRequests(pinned, parsed?.providerRequests?.pinned, mode);
    if (go.error) return { error: 'GoTavern ' + go.error };
    if (stock.error) return { error: 'SillyTavern ' + stock.error };
    if (go.index !== stock.index || go.request.body !== stock.request.body) {
        return { error: 'different first completion bytes or preceding requests' };
    }
    const { method, path, bodyLength, bodySha256 } = go.request;
    return { index: go.index, method, path, bodyLength, bodySha256, stopAndDisconnect: mode === 'cancel' };
}

// The live driver and raw report replay must reach the same decision. The default
// comparator describes a single generation. An extension may schedule another.
export function judgeGeneration({ name, mode, gotavern, pinned, parsed, status, comparison, legsProduced }) {
    const primary = firstCompletion(gotavern, pinned, parsed, mode);
    // A generation scheduled by the extension can straddle the observation
    // window. Preserve every failed guard. Only the shapes below have
    // observations on stock that justify accepting the measured send.
    const failedGuards = parsed?.guards ? Object.entries(parsed.guards).filter(([, value]) => value !== true).map(([name]) => name) : null;
    const identicalWindows = JSON.stringify(parsed?.windowIntegrity?.gotavern ?? null) === JSON.stringify(parsed?.windowIntegrity?.pinned ?? null);
    const realSendComplete = (parsed?.windowIntegrity?.gotavern?.realGenerationStarted === 1 && parsed?.windowIntegrity?.gotavern?.realAfterData === 1
        && parsed?.windowIntegrity?.pinned?.realGenerationStarted === 1 && parsed?.windowIntegrity?.pinned?.realAfterData === 1);
    // st-stepped-thinking starts a second real generation on both subjects.
    const invocationShape = invocations => (invocations ?? []).map(invocation => ({ dryRun: invocation.dryRun === true, afterData: invocation.afterData ?? [] }));
    const identicalInvocations = JSON.stringify(invocationShape(parsed?.generationInvocations?.gotavern)) === JSON.stringify(invocationShape(parsed?.generationInvocations?.pinned));
    const noUnmatched = (parsed?.generationUnmatchedAfterData?.gotavern ?? []).length === 0 && (parsed?.generationUnmatchedAfterData?.pinned ?? []).length === 0;
    const anyRealAssembled = invocationShape(parsed?.generationInvocations?.gotavern).some(invocation => !invocation.dryRun && invocation.afterData.includes(false))
        && invocationShape(parsed?.generationInvocations?.pinned).some(invocation => !invocation.dryRun && invocation.afterData.includes(false));
    const allowedExtensionGuards = new Set(['bothWindowsHoldCompleteGenerations', 'sendWindowHoldsExactlyOneRealSendAndNoDryAssembly']);
    const benignExtensionWindow = Array.isArray(failedGuards)
        && failedGuards.length > 0
        && failedGuards.every(name => allowedExtensionGuards.has(name))
        && identicalWindows
        && identicalInvocations
        && noUnmatched
        && anyRealAssembled
        && parsed?.providerRequestEqual === true
        && (parsed?.bodyDifferences?.length ?? 1) === 0;
    const benignWindowBoundary = Array.isArray(failedGuards)
        && failedGuards.length === 1
        && failedGuards[0] === 'bothWindowsHoldCompleteGenerations'
        && identicalWindows
        && realSendComplete
        && parsed?.providerRequestEqual === true
        && (parsed?.bodyDifferences?.length ?? 1) === 0;
    // RPG Companion can count tokens before or during the measured send.
    // Each whole drive must contain the counting pass.
    const realTrail = invocations => invocationShape(invocations).filter(invocation => !invocation.dryRun);
    const realTrailEqual = JSON.stringify(realTrail(parsed?.generationInvocations?.gotavern)) === JSON.stringify(realTrail(parsed?.generationInvocations?.pinned));
    const wholeDriveHasDryOnBoth = (parsed?.wholeDriveInvocations?.gotavern ?? []).some(invocation => invocation.dryRun === true)
        && (parsed?.wholeDriveInvocations?.pinned ?? []).some(invocation => invocation.dryRun === true);
    const benignDryBoundary = Array.isArray(failedGuards)
        && failedGuards.length === 1
        && failedGuards[0] === 'bothWindowsHoldCompleteGenerations'
        && !identicalWindows
        && realSendComplete
        && realTrailEqual
        && wholeDriveHasDryOnBoth
        && noUnmatched
        && parsed?.providerRequestEqual === true
        && (parsed?.bodyDifferences?.length ?? 1) === 0;
    // st-stepped-thinking, 41577643804 and 51170744952 shard 1. After
    // cancellation only one leg saw the follow-up arrive within the window.
    // Its outcome remains unobserved on the other side.
    const providerList = subject => (parsed?.providerRequests?.[subject] ?? []).map(entry => `${entry.method} ${entry.path} ${entry.bodyLength} ${entry.bodySha256}`);
    const goList = providerList('gotavern');
    const pinList = providerList('pinned');
    const shorterList = goList.length <= pinList.length ? goList : pinList;
    const longerList = goList.length <= pinList.length ? pinList : goList;
    const commonPrefixEqual = shorterList.length > 0 && shorterList.every((entry, index) => entry === longerList[index]);
    const bothStartedExtraReal = (parsed?.milestones?.gotavern?.realGenerationStarted ?? 0) >= 2 && (parsed?.milestones?.pinned?.realGenerationStarted ?? 0) >= 2;
    const extensionExtraGeneration = name === 'st-stepped-thinking' && mode === 'cancel'
        && Array.isArray(failedGuards)
        && failedGuards.every(key => allowedExtensionGuards.has(key) || key === 'bothLegsSettledAfterSend')
        && anyRealAssembled
        && failedGuards.includes('bothLegsSettledAfterSend')
        && parsed?.providerRequestEqual === false
        && commonPrefixEqual
        && shorterList.length === primary.index + 1 && longerList.length === shorterList.length + 1
        && realTrailEqual
        && bothStartedExtraReal
        && noUnmatched
        && (parsed?.bodyDifferences?.length ?? 1) === 0;
    // Doom’s tracker made a second request in 41604817118 shard 1. A
    // differing body is reportable only after a matched first completion.
    const sameLengthFollowUps = goList.length === pinList.length && goList.length === primary.index + 2;
    const extensionFollowUpBodyDiffers = name === 'Dooms-Enhancement-Suite'
        && failedGuards?.length === 0 && status === 0
        && parsed?.providerRequestEqual === false
        && sameLengthFollowUps
        && realTrailEqual
        && noUnmatched
        && (parsed?.bodyDifferences?.length ?? 1) === 0;
    const verified = !primary.error && legsProduced.length === 2 && legsProduced.every(code => code === 0)
        && (status === 0 || status === 1) && anyRealAssembled && noUnmatched
        && parsed?.guards?.finalTextNonEmpty === true && parsed.guards.bothLegsQuiescedBeforeSend === true;
    const benignWindow = verified && (benignWindowBoundary || benignExtensionWindow || benignDryBoundary
        || extensionExtraGeneration || extensionFollowUpBodyDiffers);
    const decision = {
        status, primary,
        providerRequestEqual: parsed?.providerRequestEqual ?? null,
        bodyDifferences: parsed?.bodyDifferences?.length ?? null,
        guardsPass: parsed?.guards ? Object.values(parsed.guards).every(Boolean) : null,
        failedGuards,
        windowBoundaryException: benignWindow
            ? {
                reason: extensionFollowUpBodyDiffers ? 'tracker follow-up body differs'
                    : extensionExtraGeneration ? 'follow-up after Stop observed on one side'
                        : benignDryBoundary ? 'counting pass crossed the send window'
                            : benignExtensionWindow ? 'additional generation in both windows'
                                : 'dry generation completed outside both windows',
                windowIntegrity: parsed?.windowIntegrity ?? null,
                invocationTrails: { gotavern: invocationShape(parsed?.generationInvocations?.gotavern), pinned: invocationShape(parsed?.generationInvocations?.pinned) },
                providerRequests: (extensionExtraGeneration || extensionFollowUpBodyDiffers) ? { gotavern: goList, pinned: pinList } : null,
            }
            : null,
        comparison,
        legsProduced,
    };
    decision.pass = verified && (decision.windowBoundaryException !== null
        || (decision.status === 0
            && decision.providerRequestEqual === true
            && decision.bodyDifferences === 0
            && decision.guardsPass === true));
    return decision;
}
