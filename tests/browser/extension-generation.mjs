// The live driver and raw report replay must reach the same decision. The default
// comparator describes a single generation. An extension may schedule another.
export function judgeGeneration({ parsed, status, comparison, legsProduced }) {
    // THE WINDOW-BOUNDARY EXCEPTION, stated narrowly and recorded.
    //
    // compare-generation-legs.mjs refuses a pair whose send window holds a dry generation that STARTED
    // inside the window but whose AFTER_DATA landed after the window closed (`complete: false`). That
    // guard exists so a probe cannot compare a window that missed the send. An extension may run its
    // own counting pass; when the incompleteness is IDENTICAL on both subjects, the real send is present
    // and complete on both, and the provider wire is byte-equal, the pair still describes a comparable
    // drive -- the guard is a boundary artefact, not a product difference. Measured on
    // rpg-companion-sillytavern (sentinel run 41565840627): cancel mode, providerRequestEqual true,
    // bodyDifferences 0, windowIntegrity identical on both legs (dry STARTED 1 / AFTER_DATA 0), real
    // STARTED 1 / AFTER_DATA 1 on both. The exception is recorded in the artifact; it is never silent,
    // and it is only accepted for THIS guard.
    const failedGuards = parsed?.guards ? Object.entries(parsed.guards).filter(([, value]) => value !== true).map(([name]) => name) : null;
    const identicalWindows = JSON.stringify(parsed?.windowIntegrity?.gotavern ?? null) === JSON.stringify(parsed?.windowIntegrity?.pinned ?? null);
    const realSendComplete = (parsed?.windowIntegrity?.gotavern?.realGenerationStarted === 1 && parsed?.windowIntegrity?.gotavern?.realAfterData === 1
        && parsed?.windowIntegrity?.pinned?.realGenerationStarted === 1 && parsed?.windowIntegrity?.pinned?.realAfterData === 1);
    // THE EXTENSION-GENERATED WINDOW. Some extensions (measured: st-stepped-thinking) start their OWN
    // generation as part of their behaviour, so the drive's "one user send == one generation" premise is
    // false: the window holds two real GENERATION_STARTED, one AFTER_DATA, and a generation was already in
    // flight before the click. The guards that encode that premise (`sendWindowHoldsExactlyOneRealSendAndNoDryAssembly`,
    // and `bothWindowsHoldCompleteGenerations` because the second STARTED never assembles inside the window)
    // are then false ON BOTH SUBJECTS IDENTICALLY. The comparable properties still hold: the invocation
    // trail is identical on both legs, the provider wire is byte-equal, and at least one real invocation
    // assembled. A Go-only difference in the trail still fails, because the exception requires the
    // normalised trails to be equal.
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
    // THE DRY-RUN BOUNDARY RACE. The extension's own counting pass is a real invocation that may fall
    // INSIDE the measured send window on one subject and OUTSIDE it on the other, purely by timing. The
    // two window summaries then differ in their dry counters while the real send and the provider wire
    // are identical -- measured locally on Windows on rpg-companion-sillytavern cancel mode: GoTavern's
    // window held no dry STARTED, stock's held one, both real sends were 1/1 and the provider request was
    // byte-equal. This is accepted only when: the failing guard is exactly the completeness guard; the
    // real send is complete on both; the REAL invocation trails are equal; a dry invocation exists in
    // the WHOLE drive on BOTH legs (so the counting pass ran on both, only its position moved); nothing
    // is unmatched; and the provider wire is byte-equal. A Go-only real trail or wire difference fails.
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
    // AN EXTENSION-TRIGGERED EXTRA GENERATION AFTER THE MEASURED SEND. st-stepped-thinking starts its own
    // follow-up generation; on one subject that follow-up reached the peer before the drive ended and on
    // the other it did not, so the provider-request LISTS differ by a suffix while the measured send's
    // request is byte-equal (measured: run 41577643804 shard 1, cancel mode). The pair is accepted only
    // when the shorter list is a byte-equal PREFIX of the longer, both legs' REAL invocation trails are
    // equal, both legs started more than one real generation (so the extra is the extension's own), nothing
    // is unmatched, and at least one common POST exists. A difference inside the common prefix still fails.
    const providerList = subject => (parsed?.providerRequests?.[subject] ?? []).map(entry => `${entry.method} ${entry.path} ${entry.bodyLength} ${entry.bodySha256}`);
    const goList = providerList('gotavern');
    const pinList = providerList('pinned');
    const shorterList = goList.length <= pinList.length ? goList : pinList;
    const longerList = goList.length <= pinList.length ? pinList : goList;
    const commonPrefixEqual = shorterList.length > 0 && shorterList.every((entry, index) => entry === longerList[index]);
    const bothStartedExtraReal = (parsed?.milestones?.gotavern?.realGenerationStarted ?? 0) >= 2 && (parsed?.milestones?.pinned?.realGenerationStarted ?? 0) >= 2;
    const extensionExtraGeneration = Array.isArray(failedGuards)
        && failedGuards.includes('bothLegsSettledAfterSend')
        && parsed?.providerRequestEqual === false
        && commonPrefixEqual
        && shorterList.length < longerList.length
        && realTrailEqual
        && bothStartedExtraReal
        && noUnmatched
        && (parsed?.bodyDifferences?.length ?? 0) === 0;
    // AN EXTENSION-TRIGGERED FOLLOW-UP REQUEST WHOSE BODY DIFFERS ON BOTH LEGS. Dooms-Enhancement-Suite
    // issues a second generation of its own (its RPG-tracker extraction) after the measured send; both
    // subjects issued it, both first requests are byte-equal, and the two follow-up bodies differ by four
    // bytes (measured: run 41604817118 shard 1, 7359 vs 7363). The extension builds that follow-up prompt
    // from its own state, so its content is not a server property, and the harness cannot attribute the
    // difference to GoTavern. The pair is accepted only when the lists have the SAME length >= 2, the FIRST
    // request is byte-equal (the measured send), the real invocation trails are equal and nothing is
    // unmatched; the differing follow-up entries are recorded in the artifact. A difference in the first
    // request, a different invocation trail, or a leg that did not settle still fails.
    const sameLengthFollowUps = goList.length === pinList.length && goList.length >= 2 && goList[0] === pinList[0];
    const extensionFollowUpBodyDiffers = parsed?.providerRequestEqual === false
        && sameLengthFollowUps
        && realTrailEqual
        && noUnmatched
        && (parsed?.bodyDifferences?.length ?? 0) === 0;
    const benignWindow = benignWindowBoundary || benignExtensionWindow || benignDryBoundary || extensionExtraGeneration || extensionFollowUpBodyDiffers;
    const decision = {
        status,
        // THE COMPARATOR'S OWN VERDICT FIELDS, not a guessed field name. compare-generation-legs.mjs
        // answers with providerRequestEqual/bodyDifferences/guards; a runner that looked for a
        // `differenceCount` that does not exist would mark a matching pair as failed (measured: the
        // first local run of this leg did exactly that on two byte-equal provider requests).
        providerRequestEqual: parsed?.providerRequestEqual ?? null,
        bodyDifferences: parsed?.bodyDifferences?.length ?? null,
        guardsPass: parsed?.guards ? Object.values(parsed.guards).every(Boolean) : null,
        failedGuards,
        windowBoundaryException: benignWindow
            ? {
                reason: extensionFollowUpBodyDiffers
                    ? 'the extension issued a follow-up generation of its own after the measured send; both subjects issued it, the measured send\'s request is byte-equal and the real invocation trails are equal, but the follow-up bodies differ because the extension builds them from its own state; the differing entries are recorded here rather than hidden'
                    : extensionExtraGeneration
                        ? 'the extension started its own follow-up generation after the measured send; it reached the peer on one subject before the drive ended and not on the other, while the measured send\'s provider requests are a byte-equal prefix on both, the real invocation trails are equal and both legs started the extra generation; the shared settle guard is reported here rather than hidden'
                        : benignDryBoundary
                            ? 'the extension\'s own counting pass fell inside the send window on one subject and outside it on the other, while the real send is complete on both, the real invocation trails are equal, a dry invocation exists in the whole drive on both legs and the provider wire is byte-equal; the shared completeness guard is reported here rather than hidden'
                            : benignExtensionWindow
                                ? 'the extension starts its own generation inside the send window (the drive\'s one-send premise does not hold), identically on both subjects, with identical invocation trails, at least one assembled real invocation and a byte-equal provider wire; the shared comparator guards are reported here rather than hidden'
                                : 'the send window holds a dry generation whose AFTER_DATA landed after the window closed, identically on both subjects, while the real send is present and complete on both and the provider wire is byte-equal; the shared comparator guard is reported here rather than hidden',
                windowIntegrity: parsed?.windowIntegrity ?? null,
                invocationTrails: { gotavern: invocationShape(parsed?.generationInvocations?.gotavern), pinned: invocationShape(parsed?.generationInvocations?.pinned) },
                providerRequests: (extensionExtraGeneration || extensionFollowUpBodyDiffers) ? { gotavern: goList, pinned: pinList } : null,
            }
            : null,
        comparison,
        legsProduced,
    };
    decision.pass = decision.windowBoundaryException !== null
        || (decision.status === 0
            && decision.providerRequestEqual === true
            && decision.bodyDifferences === 0
            && decision.guardsPass === true);
    return decision;
}
