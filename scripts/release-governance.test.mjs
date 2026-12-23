// TEETH FOR THE RELEASE GOVERNANCE GATES.
//
// Both gates are fail-closed steps in the publish path, which means their important behaviour is REFUSAL -- and a
// refusal that was never exercised is indistinguishable from a step that cannot refuse. Each case below builds the
// smallest input that should be rejected, requires the rejection, and (for the positive controls) requires acceptance
// of a clean input. The wrong-SHA case is the one this whole change exists for: a perfect set of green runs that belong
// to ANOTHER commit must fail, because that is exactly the state a hand-written checklist cannot tell apart from a
// same-SHA release.
//
// Run: node --test scripts/release-governance.test.mjs   (ci.yml `verify` job runs exactly this)

import { test } from 'node:test';
import { loadLock } from '../tests/browser/third-party-extensions.mjs';
import { activePin } from './release-governance/active-pin.mjs';
import { publishedChannel, publishedImages } from './release-governance/published-channel.mjs';
import { verifyMediumInputs } from './release-governance/longlived-evidence.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { evaluateGates, fetchRunsFromApi, renderEvidence, validateManifest, validateManifestAgainstWorkflowNames, workflowPathMapFromFiles } from './release-governance/gates.mjs';
import { EVIDENCE_MEMBER, parseReleaseEvidence, validateReleaseEvidence } from './release-governance/artifact-evidence.mjs';
import { assembleReleaseBody } from './assemble-release-body.mjs';
import { validateReleaseNotes } from './release-governance/notes.mjs';
import { evaluateMarker, selfTest as darwinArm64SelfTest } from './release-governance/darwin-arm64-qualification.mjs';
import {
    evaluateLimitation as evaluateMacosArm64Limitation,
    parseCrossPlatform as parseThirdPartyCrossPlatform,
    selfTest as macosArm64LimitationSelfTest,
} from './release-governance/macos-arm64-limitation.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);

function manifest(workflows = ['Workflow A', 'Workflow B']) {
    return {
        schemaVersion: 1,
        sameShaRequired: true,
        requiredGates: workflows.map((workflow) => ({ workflow, why: 'because the gate test says so' })),
    };
}

function run(name, { sha = SHA, status = 'completed', conclusion = 'success', id = 1, event = 'workflow_dispatch', createdAt = '2026-10-31T00:00:00Z' } = {}) {
    return {
        id,
        name,
        head_sha: sha,
        status,
        conclusion,
        event,
        created_at: createdAt,
        html_url: `https://example.invalid/${id}`,
    };
}

test('gates: every required workflow green at the target SHA passes', () => {
    const verdict = evaluateGates({
        manifest: manifest(),
        sha: SHA,
        runs: [run('Workflow A', { id: 11 }), run('Workflow B', { id: 12 })],
    });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));
    assert.equal(verdict.rows.length, 2);
    assert.deepEqual(verdict.rows.map((row) => row.verdict), ['success', 'success']);
});

test('gates: a required workflow with no run at all fails closed', () => {
    const verdict = evaluateGates({ manifest: manifest(), sha: SHA, runs: [run('Workflow A')] });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /Workflow B: missing/.test(problem)), JSON.stringify(verdict.problems));
});

test('gates: a push-triggered success at the SHA does NOT satisfy a gate that requires a dispatched run', () => {
    // MEASURED FAILURE THIS TEST PINS: run 41210334467 was a push run of GoTavern CI at the Beta candidate and
    // concluded success while its `oracle` job was SKIPPED -- the push trigger narrows the probe selection by
    // changed paths. It satisfied the old gate, which only asked "is there a successful run at this SHA?". A
    // release gate must ask for the run a release manager DISPATCHED, whose selection is the full one.
    const dispatched = {
        schemaVersion: 1,
        sameShaRequired: true,
        requiredGates: [{ workflow: 'Workflow A', why: 'because the gate test says so', requiredEvent: 'workflow_dispatch' }],
    };
    const narrowed = evaluateGates({
        manifest: dispatched,
        sha: SHA,
        runs: [run('Workflow A', { event: 'push', id: 21 })],
    });
    assert.equal(narrowed.ok, false, 'a push run must not satisfy a dispatch-required gate');
    assert.ok(
        narrowed.problems.some((problem) => /Workflow A: missing/.test(problem) && /narrowed selection/.test(problem)),
        JSON.stringify(narrowed.problems),
    );

    const full = evaluateGates({
        manifest: dispatched,
        sha: SHA,
        runs: [run('Workflow A', { event: 'push', id: 21 }), run('Workflow A', { event: 'workflow_dispatch', id: 22, createdAt: '2026-10-31T01:00:00Z' })],
    });
    assert.equal(full.ok, true, JSON.stringify(full.problems));
    assert.equal(full.rows[0].runId, 22, 'the evidence row must name the dispatched run, not the narrowed push run');
});

test('gates: a green run on a DIFFERENT commit is refused, not counted', () => {
    const verdict = evaluateGates({
        manifest: manifest(),
        sha: SHA,
        runs: [run('Workflow A', { sha: OTHER_SHA }), run('Workflow B', { sha: OTHER_SHA })],
    });
    assert.equal(verdict.ok, false, 'a same-SHA gate that accepts another commit is the defect it exists to catch');
    assert.ok(verdict.problems.every((problem) => /missing/.test(problem)), JSON.stringify(verdict.problems));
});

test('gates: a completed FAILED run at the target SHA is refused', () => {
    const verdict = evaluateGates({
        manifest: manifest(),
        sha: SHA,
        runs: [run('Workflow A', { conclusion: 'failure' }), run('Workflow B')],
    });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /Workflow A: not-green/.test(problem)), JSON.stringify(verdict.problems));
});

test('gates: an in-progress run is not success', () => {
    const verdict = evaluateGates({
        manifest: manifest(),
        sha: SHA,
        runs: [run('Workflow A', { status: 'in_progress', conclusion: null }), run('Workflow B')],
    });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /Workflow A: not-green/.test(problem)), JSON.stringify(verdict.problems));
});

test('gates: a cancelled run is not success', () => {
    const verdict = evaluateGates({
        manifest: manifest(),
        sha: SHA,
        runs: [run('Workflow A', { conclusion: 'cancelled' }), run('Workflow B')],
    });
    assert.equal(verdict.ok, false);
});

test('gates: only successes on the requested SHA can supersede a failed dispatch', () => {
    const failed = run('Workflow A', { id: 17, conclusion: 'timed_out', createdAt: '2026-10-31T02:00:00Z' });
    const other = run('Workflow B', { id: 18 });
    const green = run('Workflow A', { id: 16 });
    for (const [candidate, expectedId, expectedVerdict] of [
        [[], 17, 'not-green'],
        [[{ ...green, head_sha: OTHER_SHA }], 17, 'not-green'],
        [[green], 16, 'success'], // The policy accepts any fully qualifying run on this SHA.
    ]) {
        for (const runs of [[failed, other, ...candidate], [...candidate, other, failed]]) {
            const verdict = evaluateGates({ manifest: manifest(), sha: SHA, runs });
            assert.equal(verdict.ok, expectedVerdict === 'success');
            assert.deepEqual(verdict.rows.map(row => [row.workflow, row.runId, row.verdict]), [
                ['Workflow A', expectedId, expectedVerdict], ['Workflow B', 18, 'success'],
            ]);
            if (!verdict.ok) assert.match(verdict.problems.join(' '), /timed_out/);
        }
    }
});

test('gates: manifest validation refuses a gate that does not demand one SHA', () => {
    const problems = validateManifest({ schemaVersion: 1, sameShaRequired: false, requiredGates: [{ workflow: 'A', why: 'x' }] });
    assert.ok(problems.some((problem) => /sameShaRequired/.test(problem)), JSON.stringify(problems));
});

test('gates: manifest validation refuses duplicate or unjustified entries', () => {
    const problems = validateManifest({
        schemaVersion: 1,
        sameShaRequired: true,
        requiredGates: [{ workflow: 'A', why: 'x' }, { workflow: 'A', why: 'y' }, { workflow: 'B' }],
    });
    assert.ok(problems.some((problem) => /twice/.test(problem)), JSON.stringify(problems));
    assert.ok(problems.some((problem) => /why is required/.test(problem)), JSON.stringify(problems));
});

test('gates: a manifest entry that names no existing workflow is refused', () => {
    const workflows = readdirSync(path.join(ROOT, '.github', 'workflows'))
        .filter((name) => /\.ya?ml$/.test(name))
        .map((name) => {
            const text = readFileSync(path.join(ROOT, '.github', 'workflows', name), 'utf8');
            const match = text.match(/^name:\s*(.+?)\s*$/m);
            return match ? match[1].replace(/^['"]|['"]$/g, '') : null;
        })
        .filter(Boolean);
    const typo = validateManifestAgainstWorkflowNames(manifest(['GoTavern CI Typo']), workflows);
    assert.ok(typo.length === 1 && /names no workflow/.test(typo[0]), JSON.stringify(typo));
    // Positive control: the real committed manifest must name only workflows that exist, or the release gate would fail
    // closed at publish time for a reason that is a typo rather than a missing run.
    const committed = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'release-manifest.json'), 'utf8'));
    assert.deepEqual(validateManifestAgainstWorkflowNames(committed, workflows), []);
    assert.deepEqual(validateManifest(committed), []);
});

test('gates: the published evidence section carries every run id and the target SHA', () => {
    const verdict = evaluateGates({
        manifest: manifest(['Workflow A', 'Workflow B']),
        sha: SHA,
        runs: [run('Workflow A', { id: 11 }), run('Workflow B', { id: 12 })],
    });
    assert.equal(verdict.ok, true);
    const evidence = renderEvidence({ rows: verdict.rows, sha: SHA, repo: 'owner/repo' });
    // A release body without the run ids would be a claim, not evidence; this is the text users can check.
    assert.match(evidence, /## Qualification evidence/);
    assert.match(evidence, /actions\/runs\/11/);
    assert.match(evidence, /actions\/runs\/12/);
    assert.ok(evidence.includes(SHA), 'the evidence section must name the commit every run judged');
    assert.match(evidence, /Target commit: `a{40}`/);
});

// A GATE WHOSE VERDICT IS A MACHINE-CHECKED SET MUST CARRY THAT SET. A green conclusion without the
// artifact is exactly the "the aggregator step was skipped" shape: the workflow can conclude success
// while the step that proves 20/20 never ran.
function manifestWithArtifact(artifact = 'extension-compat-evidence') {
    return {
        schemaVersion: 1,
        sameShaRequired: true,
        requiredGates: [{ workflow: 'Workflow A', why: 'because the gate test says so', requiredEvent: 'workflow_dispatch', requiredArtifact: artifact }],
    };
}

test('gates: a required artifact attached to the same-SHA successful run passes', () => {
    const withArtifact = { ...run('Workflow A', { id: 31 }), artifacts: [{ name: 'extension-compat-evidence', expired: false }] };
    const verdict = evaluateGates({ manifest: manifestWithArtifact(), sha: SHA, runs: [withArtifact] });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));
    assert.equal(verdict.rows[0].artifact, 'extension-compat-evidence');
});

test('gates: a required artifact that is absent fails closed', () => {
    const withoutArtifact = { ...run('Workflow A', { id: 32 }), artifacts: [] };
    const verdict = evaluateGates({ manifest: manifestWithArtifact(), sha: SHA, runs: [withoutArtifact] });
    assert.equal(verdict.ok, false, 'a green conclusion without the required evidence artifact must not satisfy the gate');
    assert.ok(verdict.problems.some((problem) => /missing-artifact/.test(problem)), JSON.stringify(verdict.problems));
});

test('gates: an expired required artifact fails closed', () => {
    const expired = { ...run('Workflow A', { id: 33 }), artifacts: [{ name: 'extension-compat-evidence', expired: true }] };
    const verdict = evaluateGates({ manifest: manifestWithArtifact(), sha: SHA, runs: [expired] });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing-artifact/.test(problem)), JSON.stringify(verdict.problems));
});

test('gates: a required artifact is only accepted from a run at the target SHA', () => {
    const elsewhere = { ...run('Workflow A', { id: 34, sha: OTHER_SHA }), artifacts: [{ name: 'extension-compat-evidence', expired: false }] };
    const verdict = evaluateGates({ manifest: manifestWithArtifact(), sha: SHA, runs: [elsewhere] });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing/.test(problem)), JSON.stringify(verdict.problems));
});

// ===================================================================================================================
// NEGATIVE CONTROLS FOR THE EVIDENCE RAILS (alpha.15).
//
// The rails below exist because a release gate that has never REFUSED is indistinguishable from one that cannot refuse.
// Every case feeds evaluateGates a FABRICATED API RESPONSE (runs, their job lists, their artifact lists, the parsed
// release-evidence document) that a plausible-looking release could actually produce, and requires a named refusal.
// The positive control at the end is the only case allowed to pass, so the matrix cannot read as "the gate is strict"
// by failing everything.
// ===================================================================================================================

const LONG_EVIDENCE_KIND = 'gotavern-longlived-corpus-evidence';
const NODE_EVIDENCE_KIND = 'gotavern-node-stock-tree-evidence';

function gateManifest(entry) {
    return {
        schemaVersion: 1,
        sameShaRequired: true,
        requiredGates: [{ workflow: 'Workflow A', why: 'because the gate test says so', requiredEvent: 'workflow_dispatch', ...entry }],
    };
}

function goodLongEvidence(overrides = {}) {
    return {
        schemaVersion: 1,
        kind: LONG_EVIDENCE_KIND,
        headSha: SHA,
        pinnedCommit: PINNED,
        size: 'medium',
        ok: true,
        pinnedVersion: activePin.version,
        legs: ['gotavern-drive', 'pinned-drive', 'gotavern-restart', 'pinned-restart', 'gotavern-handback', 'pinned-handback']
            .map(name => ({ name, skipped: false, exitCode: 0 })),
        comparator: { ok: true, verdict: 'match' },
        comparatorTeeth: { ok: true },
        pinnedExtensions: { manifestSha256: 'c'.repeat(64), count: 20, expected: 20, lockSha256: loadLock().sha256 },
        corpus: { size: 'medium', treeSha256: 'd'.repeat(64) },
        ...overrides,
    };
}

function longGateEntry(overrides = {}) {
    return gateManifest({
        requiredJobs: ['medium-corpus'],
        requiredArtifact: 'longlived-medium-evidence',
        requiredEvidence: {
            kind: LONG_EVIDENCE_KIND,
            tierField: 'size',
            tier: 'medium',
            pinnedShaField: 'pinnedCommit',
            requireTruthy: ['ok', 'comparatorTeeth.ok'],
            requireSha256: ['pinnedExtensions.manifestSha256', 'corpus.treeSha256'],
        },
        requiredPinnedSha: PINNED,
        ...overrides,
    });
}

function longRun({ id = 51, sha = SHA, event = 'workflow_dispatch', jobs = [{ name: 'medium-corpus', status: 'completed', conclusion: 'success' }], artifacts = [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence() }], conclusion = 'success', status = 'completed', createdAt = '2026-11-05T00:00:00Z' } = {}) {
    return { ...run('Workflow A', { id, sha, event, conclusion, status, createdAt }), jobs, artifacts };
}

function evaluateLong(candidateRun, manifestOverride = longGateEntry()) {
    return evaluateGates({ manifest: manifestOverride, sha: SHA, runs: [candidateRun] });
}

test('rails: the positive control passes with jobs, artifact and embedded evidence all present', () => {
    const verdict = evaluateLong(longRun());
    assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));
    assert.equal(verdict.rows[0].verdict, 'success');
    assert.equal(verdict.rows[0].artifact, 'longlived-medium-evidence');
    assert.equal(verdict.rows[0].evidence, LONG_EVIDENCE_KIND);
});

test('medium corpus: the gate checks each of six successful legs, comparator, corpus and active roster', () => {
    const controls = [
        doc => { doc.legs.length = 4; },
        doc => { doc.legs.push(doc.legs[0]); },
        doc => { doc.legs[2] = doc.legs[5]; },
        doc => { doc.legs[0].skipped = true; },
        doc => { doc.legs[1].exitCode = 1; },
        doc => { doc.legs[1] = null; },
        doc => { doc.comparator.verdict = 'mismatch'; },
        doc => { delete doc.comparator; },
        doc => { doc.corpus.size = 'small'; },
        doc => { doc.pinnedVersion = '0.0.0'; },
        doc => { doc.pinnedExtensions.count = 19; },
        doc => { doc.pinnedExtensions.lockSha256 = '0'.repeat(64); },
    ];
    for (const change of controls) {
        const evidence = goodLongEvidence();
        change(evidence);
        const result = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence }] }));
        assert.equal(result.ok, false, String(change));
        assert.ok(result.problems.some(problem => /evidence-mismatch/.test(problem)), JSON.stringify(result.problems));
    }
});

test('medium corpus: producer verifies both resumed handbacks and every installed extension against the lock', () => {
    const { lock, sha256 } = loadLock();
    const extensions = {
        schema: 'gotavern-longlived-pinned-extensions', schemaVersion: 1, lock: { sha256 },
        extensions: lock.selected.map(({ name, repo, commit }) =>
            ({ name, repo, commit, revision: commit, manifestPresent: true, manifestSha256: 'a'.repeat(64) })),
    };
    const verdict = {
        schemaVersion: 1, legReports: [], handback: {}, startedWith: { pinned: true }, brokenGuards: [],
        legs: ['verify-corpus', 'compare', 'teeth'].map(name => ({ name, exitCode: 0 })),
    };
    for (const subject of ['pinned', 'gotavern']) {
        for (const phase of ['drive', 'restart', 'handback']) {
            const report = 'legs/longlived-' + phase + '-' + subject + '.json';
            verdict.legReports.push({ subject, phase, report, exitCode: 0 });
            if (phase === 'handback') verdict.handback[subject] = { path: report, failedSteps: [], resumed: true };
        }
    }
    verifyMediumInputs(verdict, extensions);
    for (const change of [
        doc => { doc.legReports[1].report = null; },
        doc => { doc.legReports.pop(); },
        doc => { doc.legs[1].exitCode = 1; },
        doc => { doc.startedWith.pinned = false; },
        doc => { doc.brokenGuards.push('failed'); },
        doc => { doc.handback.pinned.resumed = false; },
        doc => { doc.handback.gotavern.failedSteps.push('failed'); },
        doc => { doc.schemaVersion = 99; },
    ]) {
        const bad = structuredClone(verdict);
        change(bad);
        assert.throws(() => verifyMediumInputs(bad, extensions), { name: 'AssertionError' });
    }
    for (const change of [
        doc => { doc.extensions.pop(); },
        doc => { doc.extensions[0] = doc.extensions[2]; },
        doc => { doc.extensions[7].manifestPresent = false; },
        doc => { doc.extensions[8].revision = OTHER_SHA; },
        doc => { doc.extensions[13].repo = 'wrong'; },
        doc => { doc.lock.sha256 = '0'.repeat(64); },
    ]) {
        const bad = structuredClone(extensions);
        change(bad);
        assert.throws(() => verifyMediumInputs(verdict, bad), { name: 'AssertionError' });
    }
});

test('medium corpus: historical or absent stock identity cannot satisfy active-oracle evidence', () => {
    for (const pinnedCommit of ['06bde939fb1e9c4c8d8641d810f0a916b5bce127', undefined]) {
        const evidence = goodLongEvidence({ pinnedCommit });
        const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence }] }));
        assert.equal(verdict.ok, false);
        assert.ok(verdict.problems.some(problem => /pinned/i.test(problem)), JSON.stringify(verdict.problems));
    }
});

test('rails: jobs and artifacts must coexist on one eligible run, independent of API ordering', () => {
    const at = (hour) => `2026-11-05T0${hour}:00:00Z`;
    const incomplete = [
        longRun({ id: 101, createdAt: at(1), artifacts: [] }), // eligible, green job only
        longRun({ id: 102, createdAt: at(2), jobs: [] }), // eligible, intact evidence only
        longRun({ id: 103, createdAt: at(3), sha: OTHER_SHA }),
        longRun({ id: 104, createdAt: at(4), event: 'push' }),
        { ...longRun({ id: 105, createdAt: at(5) }), name: 'Workflow B' },
    ];
    const good = longRun({ id: 100, createdAt: at(0) });
    for (const extras of [[], [good]]) {
        const inputs = [...incomplete, ...extras];
        for (const runs of [inputs, [...inputs].reverse()]) {
            const result = evaluateGates({ manifest: longGateEntry(), sha: SHA, runs });
            assert.equal(result.rows.length, 1);
            const [row] = result.rows;
            assert.equal(result.ok, extras.length > 0, JSON.stringify(result.problems));
            if (!result.ok) {
                assert.ok([101, 102].includes(row.runId), 'show an incomplete eligible run, never a decoy');
                assert.equal(row.verdict, row.runId === 101 ? 'missing-artifact' : 'missing-job');
            } else {
                assert.equal(row.runId, 100);
                assert.equal(row.evidenceHeadSha, SHA);
                assert.equal(row.tier, 'medium');
            }
        }
    }
});

test('rails: a SKIPPED required job fails closed even though the run concluded success', () => {
    // THIS IS THE MASKERADE THE RAIL EXISTS FOR: a workflow_dispatch of the long-lived workflow with size=small runs
    // only the small tier, leaves medium-corpus SKIPPED, and the RUN is green. A manifest that only asked "is there a
    // successful dispatched run?" would publish on it.
    const verdict = evaluateLong(longRun({ jobs: [
        { name: 'small-corpus', status: 'completed', conclusion: 'success' },
        { name: 'medium-corpus', status: 'completed', conclusion: 'skipped' },
    ] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /job-not-green/.test(problem) && /medium-corpus/.test(problem) && /skipped job is not a green job/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: a required job that is absent from the run fails closed', () => {
    const verdict = evaluateLong(longRun({ jobs: [{ name: 'small-corpus', status: 'completed', conclusion: 'success' }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing-job/.test(problem) && /medium-corpus/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: a required job that FAILED fails closed', () => {
    const verdict = evaluateLong(longRun({ jobs: [{ name: 'medium-corpus', status: 'completed', conclusion: 'failure' }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /job-not-green/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: a job list that was never fetched fails closed (not "no requirement")', () => {
    const verdict = evaluateLong(longRun({ jobs: null }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing-jobs/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: the required artifact under the WRONG name fails closed, naming what was observed', () => {
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-small-evidence', expired: false, evidence: goodLongEvidence() }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing-artifact/.test(problem) && /longlived-small-evidence/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: an EXPIRED required artifact fails closed even when its content is right', () => {
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: true, evidence: goodLongEvidence() }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing-artifact/.test(problem) && /EXPIRED/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: an artifact with no readable evidence document fails closed', () => {
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidenceError: 'the artifact archive has no readable release-evidence.json member' }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing-evidence/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: the TIER MARKER is enforced (a small-tier document in the medium artifact is refused)', () => {
    // The embedded marker is what separates a default small dispatch from the qualified medium run even when both
    // upload a similarly-named document. A name is not content.
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ size: 'small' }) }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /evidence-mismatch/.test(problem) && /size/.test(problem) && /"small"/.test(problem) && /"medium"/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: the EMBEDDED HEAD SHA is enforced (evidence recorded at another commit is refused)', () => {
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ headSha: OTHER_SHA }) }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /evidence-mismatch/.test(problem) && /headSha/.test(problem) && problem.includes(OTHER_SHA)), JSON.stringify(verdict.problems));
});

test('rails: a wrong evidence KIND is refused', () => {
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ kind: NODE_EVIDENCE_KIND }) }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /evidence-mismatch/.test(problem) && /kind/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: a required truthy field that is false is refused', () => {
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ ok: false }) }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /evidence-mismatch/.test(problem) && /ok/.test(problem) && /expected exactly true/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: a required digest that is not 64-hex is refused', () => {
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ pinnedExtensions: { manifestSha256: 'not-a-digest', count: 20 } }) }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /evidence-mismatch/.test(problem) && /manifestSha256/.test(problem) && /64-hex/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: an evidence document with the wrong schemaVersion is refused', () => {
    const verdict = evaluateLong(longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ schemaVersion: 2 }) }] }));
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /evidence-mismatch/.test(problem) && /schemaVersion/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: evidence at a DIFFERENT SHA is refused (an old run cannot be reused)', () => {
    const elsewhere = longRun({ sha: OTHER_SHA });
    const verdict = evaluateLong(elsewhere);
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing/.test(problem) && /other SHAs/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: a null head_sha on the run is refused (a nonexistent SHA cannot match)', () => {
    const verdict = evaluateLong({ ...longRun(), head_sha: null });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: a PUSH run carrying the same fixed-name artifact fails closed (event rail)', () => {
    // node-stock-tree uploads the SAME fixed artifact name on push runs. Without the requiredEvent rail a push run
    // would therefore satisfy its release gate; this is the case that proves the rail is doing the work.
    const pushed = longRun({ event: 'push' });
    const verdict = evaluateLong(pushed);
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /missing/.test(problem) && /narrowed selection/.test(problem)), JSON.stringify(verdict.problems));
});

test('rails: a SCHEDULE-required gate is not satisfied by a dispatch run, and a scheduled run satisfies it', () => {
    const scheduled = gateManifest({
        requiredEvent: 'schedule',
        requiredJobs: ['medium-corpus'],
        requiredArtifact: 'longlived-medium-evidence',
        requiredEvidence: { kind: LONG_EVIDENCE_KIND, tierField: 'size', tier: 'medium', requireTruthy: ['ok'] },
    });
    const dispatched = evaluateGates({ manifest: scheduled, sha: SHA, runs: [longRun({ event: 'workflow_dispatch' })] });
    assert.equal(dispatched.ok, false);
    assert.ok(dispatched.problems.some((problem) => /missing/.test(problem) && /scheduled\/cron run/.test(problem)), JSON.stringify(dispatched.problems));
    const nightly = evaluateGates({ manifest: scheduled, sha: SHA, runs: [longRun({ event: 'schedule' })] });
    assert.equal(nightly.ok, true, JSON.stringify(nightly.problems));
});

test('rails: a newer GREEN run that lacks the evidence rails does not hide an older run that satisfies them', () => {
    const satisfying = longRun({ id: 61, createdAt: '2026-11-04T00:00:00Z' });
    const newerButEmpty = longRun({
        id: 62,
        createdAt: '2026-11-05T00:00:00Z',
        jobs: [{ name: 'medium-corpus', status: 'completed', conclusion: 'skipped' }],
        artifacts: [],
    });
    const verdict = evaluateGates({ manifest: longGateEntry(), sha: SHA, runs: [satisfying, newerButEmpty] });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));
    assert.equal(verdict.rows[0].runId, 61, 'the run that actually carries the evidence must be the one cited');
});

test('rails: manifest validation refuses evidence rails that could be satisfied by an unintended trigger', () => {
    const noEvent = validateManifest(gateManifest({ requiredArtifact: 'longlived-medium-evidence', requiredEvent: undefined }));
    assert.ok(noEvent.some((problem) => /no requiredEvent/.test(problem)), JSON.stringify(noEvent));
    const typo = validateManifest(gateManifest({ requiredEvent: 'workflow_disaptch' }));
    assert.ok(typo.some((problem) => /not a known Actions event/.test(problem)), JSON.stringify(typo));
    const evidenceWithoutArtifact = validateManifest(gateManifest({ requiredEvidence: { kind: LONG_EVIDENCE_KIND } }));
    assert.ok(evidenceWithoutArtifact.some((problem) => /requires requiredArtifact/.test(problem)), JSON.stringify(evidenceWithoutArtifact));
    const badSpec = validateManifest(gateManifest({ requiredArtifact: 'x-evidence', requiredEvidence: { kind: LONG_EVIDENCE_KIND, requireTruthy: 'ok' } }));
    assert.ok(badSpec.some((problem) => /requireTruthy/.test(problem)), JSON.stringify(badSpec));
    const duplicateJob = validateManifest(gateManifest({ requiredJobs: ['a', 'a'] }));
    assert.ok(duplicateJob.some((problem) => /twice/.test(problem)), JSON.stringify(duplicateJob));
});

// ---- the artifact archive reader: the evidence is READ, not assumed from the artifact name ------------------------

function buildZip(files, { method = 0 } = {}) {
    const locals = [];
    const centrals = [];
    let offset = 0;
    for (const [name, content] of Object.entries(files)) {
        const nameBuffer = Buffer.from(name, 'utf8');
        const raw = Buffer.from(content, 'utf8');
        const data = method === 8 ? deflateRawSync(raw) : raw;
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(method, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(0, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(raw.length, 22);
        local.writeUInt16LE(nameBuffer.length, 26);
        local.writeUInt16LE(0, 28);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(method, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0, 14);
        central.writeUInt32LE(0, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(raw.length, 24);
        central.writeUInt16LE(nameBuffer.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        locals.push(local, nameBuffer, data);
        centrals.push(central, nameBuffer);
        offset += local.length + nameBuffer.length + data.length;
    }
    const centralSize = centrals.reduce((total, part) => total + part.length, 0);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(Object.keys(files).length, 8);
    eocd.writeUInt16LE(Object.keys(files).length, 10);
    eocd.writeUInt32LE(centralSize, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    return Buffer.concat([...locals, ...centrals, eocd]);
}

test('artifact: a stored and a deflated release-evidence member are both read', () => {
    for (const method of [0, 8]) {
        const zip = buildZip({ [EVIDENCE_MEMBER]: JSON.stringify(goodLongEvidence()) }, { method });
        const parsed = parseReleaseEvidence(zip);
        assert.equal(parsed.error, null, `method ${method}: ${parsed.error}`);
        assert.equal(parsed.evidence.kind, LONG_EVIDENCE_KIND);
    }
});

test('artifact: a missing member or a corrupt archive is a REFUSAL, never empty evidence', () => {
    assert.equal(parseReleaseEvidence(buildZip({ 'other.json': '{}' })).evidence, null);
    assert.match(parseReleaseEvidence(buildZip({ other: '{}' })).error, /no readable release-evidence.json member/);
    assert.equal(parseReleaseEvidence(Buffer.from('not a zip at all, definitely')).evidence, null);
    assert.match(parseReleaseEvidence(Buffer.from('not a zip at all, definitely')).error, /no readable/);
    // A member that is present but not JSON is still a refusal, not an object with missing fields.
    const notJson = parseReleaseEvidence(buildZip({ [EVIDENCE_MEMBER]: '{not json' }));
    assert.equal(notJson.evidence, null);
    assert.match(notJson.error, /not valid JSON/);
});

test('artifact: the evidence validator names each contract violation independently', () => {
    const spec = { kind: LONG_EVIDENCE_KIND, tierField: 'size', tier: 'medium', requireTruthy: ['ok'], requireSha256: ['corpus.treeSha256'] };
    assert.deepEqual(validateReleaseEvidence({ evidence: goodLongEvidence(), spec, sha: SHA, artifactName: 'a' }), []);
    const problems = validateReleaseEvidence({ evidence: goodLongEvidence({ schemaVersion: 0, kind: 'x', headSha: OTHER_SHA, size: 'large', ok: false, corpus: { treeSha256: 'zz' } }), spec, sha: SHA, artifactName: 'a' });
    for (const expected of [/schemaVersion/, /kind/, /headSha/, /size/, /ok/, /corpus.treeSha256/]) {
        assert.ok(problems.some((problem) => expected.test(problem)), `${expected} missing from ${JSON.stringify(problems)}`);
    }
});

// ---- the LIVE PLUMBING: fabricated GitHub API responses, including the refusals ---------------------------------
test('live: the query fetches jobs and downloads the named artifact evidence, and refusals surface as nulls', async () => {
    const zip = buildZip({ [EVIDENCE_MEMBER]: JSON.stringify(goodLongEvidence()) });
    const baseRun = { ...run('Workflow A', { id: 71 }), artifacts_url: 'x' };
    const calls = [];
    const fetchImpl = async (url, options) => {
        calls.push(url);
        if (/\/actions\/runs\?/.test(url)) return jsonResponse({ workflow_runs: [baseRun] });
        if (/\/runs\/71\/artifacts/.test(url)) return jsonResponse({ artifacts: [{ id: 900, name: 'longlived-medium-evidence', expired: false, size_in_bytes: 1234 }] });
        if (/\/runs\/71\/jobs/.test(url)) return jsonResponse({ jobs: [{ name: 'medium-corpus', status: 'completed', conclusion: 'success' }] });
        if (/\/artifacts\/900\/zip/.test(url)) return { ok: true, arrayBuffer: async () => zip };
        throw new Error(`unexpected fetch ${url} ${options?.headers?.Accept ?? ''}`);
    };
    const runs = await fetchRunsFromApi({ sha: SHA, repo: 'owner/repo', token: 't', includeArtifacts: true, includeJobs: true, includeEvidence: true, artifactNames: ['longlived-medium-evidence'], fetchImpl });
    assert.equal(runs[0].jobs[0].name, 'medium-corpus');
    assert.equal(runs[0].artifacts[0].evidence.kind, LONG_EVIDENCE_KIND);
    const verdict = evaluateGates({ manifest: longGateEntry(), sha: SHA, runs });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));

    // THE FAILURE DIRECTION: listing failures become nulls, and the gate refuses (it never treats "not fetched" as OK).
    const failing = async (url) => {
        if (/\/actions\/runs\?/.test(url)) return jsonResponse({ workflow_runs: [baseRun] });
        return { ok: false, status: 500, text: async () => 'boom' };
    };
    const refusedRuns = await fetchRunsFromApi({ sha: SHA, repo: 'owner/repo', token: 't', includeArtifacts: true, includeJobs: true, includeEvidence: true, artifactNames: [], fetchImpl: failing });
    const refused = evaluateGates({ manifest: longGateEntry(), sha: SHA, runs: refusedRuns });
    assert.equal(refused.ok, false);
    assert.ok(refused.problems.some((problem) => /missing-jobs/.test(problem)), JSON.stringify(refused.problems));

    // A zip download that answers 404 is named in the refusal, not silently skipped.
    const missingZip = async (url) => {
        if (/\/actions\/runs\?/.test(url)) return jsonResponse({ workflow_runs: [baseRun] });
        if (/\/runs\/71\/artifacts/.test(url)) return jsonResponse({ artifacts: [{ id: 900, name: 'longlived-medium-evidence', expired: false, size_in_bytes: 1234 }] });
        if (/\/runs\/71\/jobs/.test(url)) return jsonResponse({ jobs: [{ name: 'medium-corpus', status: 'completed', conclusion: 'success' }] });
        return { ok: false, status: 404, text: async () => 'gone' };
    };
    const missingRuns = await fetchRunsFromApi({ sha: SHA, repo: 'owner/repo', token: 't', includeArtifacts: true, includeJobs: true, includeEvidence: true, artifactNames: ['longlived-medium-evidence'], fetchImpl: missingZip });
    const missing = evaluateGates({ manifest: longGateEntry(), sha: SHA, runs: missingRuns });
    assert.equal(missing.ok, false);
    assert.ok(missing.problems.some((problem) => /missing-evidence/.test(problem) && /404/.test(problem)), JSON.stringify(missing.problems));
    assert.ok(calls.length >= 4);
});

function jsonResponse(payload) {
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
}

// ---- RELEASE WORKFLOW WIRING: the publish path must call the same classifier and the updated gate ----------------
test('workflow wiring: release.yml publish uses the shared classifier and the same-SHA gate, and a dispatch cannot publish', () => {
    const text = readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
    const jobBlock = (name) => {
        const match = new RegExp(`^  ${name}:\\s*$([\\s\\S]*?)(?=^  [A-Za-z0-9_-]+:\\s*$|(?!([\\s\\S])))`, 'm').exec(text);
        assert.ok(match, `release.yml has no ${name} job`);
        return match[1];
    };
    for (const name of ['build', 'execute-linux-arm64', 'execute-darwin-amd64', 'darwin-arm64-recorded-downgrade', 'execute-windows-arm64', 'prepublish-qualification', 'publish']) {
        const checkouts = jobBlock(name).split(/(?=^      - )/m).filter(step => /^\s*(?:- )?uses: actions\/checkout@v\d+\s*$/m.test(step));
        assert.equal(checkouts.length, 1, name);
        assert.match(checkouts[0], /^\s+ref: \$\{\{ inputs\.ref \|\| github\.ref \}\}\s*$/m, name + ' checkout must select the artifact source');
    }
    // Six platform assets in the build matrix.
    for (const archive of ['gotavern-linux-amd64.tar.gz', 'gotavern-linux-arm64.tar.gz', 'gotavern-darwin-amd64.tar.gz', 'gotavern-darwin-arm64.tar.gz', 'gotavern-windows-amd64.zip', 'gotavern-windows-arm64.zip']) {
        assert.ok(text.includes(archive), `release.yml does not build ${archive}`);
    }
    const publish = jobBlock('publish');
    assert.ok(/refs\/tags\/v\*/.test(publish) || /github\.ref_type == 'tag'/.test(text), 'the publish job must be gated on a TAG ref so a dispatch is a dry run');
    // A manual run can also target refs/tags/v*. Check the actual write steps;
    // a tag-only gate elsewhere in the file would not make that dispatch a rehearsal.
    // Binding the event (not run_attempt) also preserves reruns of real tag pushes.
    const tagPush = "github.event_name == 'push' && github.ref_type == 'tag' && startsWith(github.ref, 'refs/tags/v')";
    const writers = publish.split(/(?=^      - )/m).filter(step => /^          gh release create /m.test(step));
    assert.equal(writers.length, 1);
    assert.equal(writers[0].match(/^        if: (.+)$/m)?.[1], tagPush, 'manual tag dispatch must never create a Release');
    assert.equal(jobBlock('post-release-facts').match(/^    if: (.+)$/m)?.[1], tagPush, 'manual tag dispatch must never push main or dispatch post-release CI');
    assert.match(publish, /classify-version-tag\.sh/, 'the publish job must ask the ONE classifier for the channel');
    assert.match(publish, /assemble-release-body\.mjs/, 'the curated-body path must use the shared gate through the assembler');
    assert.match(publish, /verify-release-gates\.mjs/, 'the generated-notes path must call the same-SHA gate CLI');
    assert.match(publish, /needs:[\s\S]*prepublish-qualification/, 'publish must depend on the prepublish qualification at the tag commit');
    const prepublish = jobBlock('prepublish-qualification');
    assert.match(prepublish, /candidate_version/, 'the prepublish job must be exercisable by a candidate_version dispatch');
});

// Exercise only the real decision shell. No Docker daemon, credentials, dispatch or registry I/O.
test('Docker publication depends on the event, not just a tag ref', {skip:process.platform !== 'linux'}, async t => {
    const fs = await import('node:fs');
    const {tmpdir} = await import('node:os');
    const {spawnSync} = await import('node:child_process');
    const y = readFileSync(path.join(ROOT,'.github/workflows/docker.yml'),'utf8');
    const step = y.split('      - name: Decide what may be published\n')[1].split('\n      - name:')[0];
    assert.match(step,/DISPATCH_PUSH_IMAGE: \$\{\{ inputs\.push_image \}\}/);
    assert.match(step,/DISPATCH_IMAGE_TAG: \$\{\{ inputs\.image_tag \}\}/);
    const script = step.split('        run: |\n')[1];
    const dir = fs.mkdtempSync(path.join(tmpdir(),'gotavern-docker-decision-'));
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    for (const [evt,ref,tag,opt,label,want,handoff=false] of [
        ['push','tag','v0.1.0-beta.2',false,'',['','false','','false']],
        ['push','tag','v0.1.0-beta.2',false,'',['v0.1.0-beta.2','true','stable','true'],true],
        ['push','tag','v1.2.3',false,'',['v1.2.3','true','stable','true']],
        ['schedule','branch','main',false,'',['','false','','false']],
        ['push','tag','v0.1.0-alpha.1',false,'',['v0.1.0-alpha.1','true','prerelease','false']],
        ['push','branch','main',false,'',['','false','','false']],
        ['workflow_dispatch','tag','v0.1.0-beta.2',false,'',['','false','','false']],
        ['workflow_dispatch','branch','main',false,'',['','false','','false']],
        ['workflow_dispatch','tag','v0.1.0-beta.2',true,'dispatch-rc2',['dispatch-rc2','true','dispatch','false']],
        ['workflow_dispatch','branch','main',true,'dispatch-test',['dispatch-test','true','dispatch','false']],
        ['workflow_dispatch','tag','v0.1.0-beta.2',true,'latest',null],
        ['workflow_dispatch','tag','v0.1.0-beta.2',true,'v0.1.0-beta.2',null],
        ['workflow_dispatch','branch','main',true,'',null],
        ['workflow_dispatch','branch','main',true,'staging\nnext',null],
        ['workflow_dispatch','branch','main',true,'staging\r',null],
    ]) {
        const output = path.join(dir,'out');fs.writeFileSync(output,'');
        const r = spawnSync('bash',['-c',script],{cwd:ROOT,encoding:'utf8',env:{PATH:process.env.PATH,
            GITHUB_EVENT_NAME:evt,GITHUB_REF_TYPE:ref,GITHUB_REF_NAME:tag,GITHUB_OUTPUT:output,
            BETA2_HANDOFF_VERIFIED:String(handoff),DISPATCH_PUSH_IMAGE:String(opt),DISPATCH_IMAGE_TAG:label,IMAGE_REPOSITORY:'test/decision'}});
        const values = fs.readFileSync(output,'utf8');
        if (!want) {assert.notEqual(r.status,0);assert.equal(values,'');continue;}
        assert.equal(r.status,0,r.stderr);
        const expected = ['tag','publish','channel','latest'].map((k,i)=>k+'='+want[i]).join('\n')+'\n';
        assert.equal(values,expected,[evt,ref,tag,opt,label].join('/'));
    }
});

test('post-publication checks require the correct GitHub and image channels', () => {
    const stable = 'v0.1.0-beta.2';
    const preview = 'v0.1.0-beta.1';
    const url = 'https://github.com/cocokoishi/GoTavern/releases/tag/' + stable;
    const image = 'ghcr.io/cocokoishi/gotavern@sha256:';
    const current = image + 'a'.repeat(64), candidate = image + 'b'.repeat(64);
    const asset = { name: 'gotavern-linux-amd64.tar.gz', state: 'uploaded', digest: 'sha256:' + 'c'.repeat(64) };
    const latest = { tag_name: stable, draft: false, prerelease: false, assets: [asset] };
    const beta = { ...latest, tag_name: preview, prerelease: true };
    for (const release of [latest, beta]) {
        assert.deepEqual(publishedChannel(release.tag_name, release, latest, url), { stable, digest: asset.digest });
    }
    assert.throws(() => publishedChannel(stable, { ...latest, prerelease: true }, latest, url), /release channel/);
    assert.throws(() => publishedChannel(preview, { ...beta, draft: true }, latest, url), /draft release/);
    assert.throws(() => publishedChannel(preview, { ...beta, prerelease: false }, latest, url), /release channel/);
    assert.throws(() => publishedChannel(preview, beta, beta, url), /prerelease at latest/);
    assert.throws(() => publishedChannel(preview, beta, latest, url + '-other'), /public redirect/);
    assert.throws(() => publishedChannel(preview, { ...beta, assets: [asset, asset] }, latest, url), /unique Linux archive/);
    assert.throws(() => publishedChannel(preview, { ...beta, assets: [{ ...asset, digest: 'sha256:' }] }, latest, url), /archive digest/);
    publishedImages(stable, stable, current, current, current);
    publishedImages(preview, stable, candidate, current, current);
    assert.throws(() => publishedImages(preview, stable, candidate, current, candidate), /latest image/);
    assert.throws(() => publishedImages(preview, stable, current, current, current), /wrong channel/);
    assert.throws(() => publishedImages(stable, stable, candidate, current, current), /wrong channel/);
    assert.throws(() => publishedImages(preview, stable, '', current, current), /image digest/);
});

test('body: a curated note plus green same-SHA runs assembles a publishable body with the evidence table', () => {
    const result = assembleReleaseBody({
        notesText: noteBody(),
        tag: 'v0.1.0-beta.1',
        checksumsText: CHECKSUMS,
        runs: [run('Workflow A', { id: 21 }), run('Workflow B', { id: 22 })],
        manifest: manifest(),
        sha: SHA,
        repo: 'owner/repo',
    });
    assert.equal(result.ok, true, JSON.stringify(result.problems));
    assert.match(result.body, /## Qualification evidence/);
    assert.match(result.body, /actions\/runs\/21/);
    assert.ok(result.body.startsWith('# GoTavern Beta 1'), 'the curated note must remain the body lead, evidence appended');
    assert.ok(result.body.includes(SHA));
});

test('body: a curated note with a missing same-SHA run is NOT publishable, and no body is produced', () => {
    const result = assembleReleaseBody({
        notesText: noteBody(),
        tag: 'v0.1.0-beta.1',
        checksumsText: CHECKSUMS,
        runs: [run('Workflow A', { id: 21 })],
        manifest: manifest(),
        sha: SHA,
    });
    assert.equal(result.ok, false);
    assert.equal(result.body, null, 'a failing gate must not produce a body that could be published');
    assert.ok(result.problems.some((problem) => /Workflow B: missing/.test(problem)), JSON.stringify(result.problems));
});

test('body: a curated note whose checksums do not match this run is NOT publishable', () => {
    const wrongChecksums = `${'d'.repeat(64)}  gotavern-linux-amd64.tar.gz`;
    const result = assembleReleaseBody({
        notesText: noteBody(),
        tag: 'v0.1.0-beta.1',
        checksumsText: wrongChecksums,
        runs: [run('Workflow A', { id: 21 }), run('Workflow B', { id: 22 })],
        manifest: manifest(),
        sha: SHA,
    });
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => /not in checksums|matches no asset|not its checksum/.test(problem)), JSON.stringify(result.problems));
});

test('body: no curated note means generated notes, but the same-SHA gate still has to pass', () => {
    const red = assembleReleaseBody({
        notesText: null,
        tag: 'v0.1.0-beta.1',
        runs: [run('Workflow A', { id: 21 })],
        manifest: manifest(),
        sha: SHA,
    });
    assert.equal(red.ok, false, 'a prerelease without a curated body is not exempt from the same-SHA gate');
    assert.equal(red.body, null);
    const green = assembleReleaseBody({
        notesText: null,
        tag: 'v0.1.0-beta.1',
        runs: [run('Workflow A', { id: 21 }), run('Workflow B', { id: 22 })],
        manifest: manifest(),
        sha: SHA,
    });
    assert.equal(green.ok, true);
    assert.equal(green.body, null, 'the caller falls back to gh --generate-notes when there is no curated body');
});

test('gates: the API query paginates and refuses a non-200 instead of treating it as no runs', async () => {
    const seen = [];
    const fetchImpl = async (url) => {
        seen.push(url);
        if (seen.length === 1) {
            return {
                ok: true,
                json: async () => ({ workflow_runs: Array.from({ length: 100 }, (_, index) => run('Workflow A', { id: index + 1 })) }),
                text: async () => '',
            };
        }
        return {
            ok: true,
            json: async () => ({ workflow_runs: [run('Workflow B', { id: 201 })] }),
            text: async () => '',
        };
    };
    const runs = await fetchRunsFromApi({ sha: SHA, repo: 'owner/repo', token: 'x', fetchImpl });
    assert.equal(runs.length, 101, 'a full first page must be followed by a second request');
    assert.match(seen[0], /head_sha=/);
    assert.match(seen[1], /page=2/);

    let deniedError = null;
    try {
        await fetchRunsFromApi({
            sha: SHA,
            repo: 'owner/repo',
            token: 'x',
            fetchImpl: async () => ({ ok: false, status: 403, text: async () => 'forbidden' }),
        });
    } catch (error) {
        deniedError = error;
    }
    assert.ok(deniedError && /403/.test(deniedError.message), 'a permission failure must be a named error, not an empty run list');
});

function noteBody(extra = '') {    const filler = 'GoTavern Beta 1 is a long-lived test release. '.repeat(40);
    return `# GoTavern Beta 1 (v0.1.0-beta.1)

${filler}

## Compatibility

Everything here is measured against the pinned oracle. ${extra}

## Known limitations

None beyond the recorded gaps.

## Checksums

SHA256 of the canonical assets is in checksums.txt.

- gotavern-linux-amd64.tar.gz ${DIGEST_LINUX}
`;
}

const DIGEST_LINUX = '3f9a1b7c'.repeat(8);
const DIGEST_WIN = 'b8e4d2c6'.repeat(8);
const DIGEST_OTHER = '9a1c5e7b'.repeat(8);

const CHECKSUMS = [
    `${DIGEST_LINUX}  gotavern-linux-amd64.tar.gz`,
    `${DIGEST_WIN}  gotavern-windows-amd64.zip`,
].join('\n');

test('notes: a clean curated body is accepted', () => {
    const verdict = validateReleaseNotes({ text: noteBody(), tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));
});

test('notes: a drafting word is refused', () => {
    const verdict = validateReleaseNotes({ text: noteBody('TODO: fill this in.'), tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /drafting word TODO/.test(problem)), JSON.stringify(verdict.problems));
});

test('notes: an angle-bracket placeholder is refused', () => {
    const verdict = validateReleaseNotes({ text: noteBody('Measured at <date>.'), tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /<date>/.test(problem)), JSON.stringify(verdict.problems));
});

test('notes: a too-short (fabricated) run id is refused, a real one is accepted', () => {
    const short = validateReleaseNotes({ text: noteBody('Qualified in run 123.'), tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(short.ok, false);
    assert.ok(short.problems.some((problem) => /too-short run id/.test(problem)), JSON.stringify(short.problems));
    const real = validateReleaseNotes({ text: noteBody('Qualified in run 41173508011.'), tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(real.ok, true, JSON.stringify(real.problems));
});

test('notes: an example checksum is refused', () => {
    const body = noteBody().replace(DIGEST_LINUX, '0'.repeat(64));
    const verdict = validateReleaseNotes({ text: body, tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /degenerate|matches no asset/.test(problem)), JSON.stringify(verdict.problems));
});

test('notes: a digest that matches no release asset is refused', () => {
    const body = noteBody().replace(DIGEST_LINUX, DIGEST_OTHER);
    const verdict = validateReleaseNotes({ text: body, tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /matches no asset/.test(problem)), JSON.stringify(verdict.problems));
});

test('notes: the right digest beside the wrong asset is refused and names the asset', () => {
    const body = noteBody().replace('gotavern-linux-amd64.tar.gz', 'gotavern-windows-amd64.zip');
    const verdict = validateReleaseNotes({ text: body, tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /gotavern-windows-amd64\.zip/.test(problem)), JSON.stringify(verdict.problems));
});

test('notes: a body that never names its own tag is refused', () => {
    const verdict = validateReleaseNotes({ text: noteBody(), tag: 'v0.1.0', checksumsText: CHECKSUMS });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /do not name the tag/.test(problem)), JSON.stringify(verdict.problems));
});

test('notes: a stub body, or one without the required sections, is refused', () => {
    const stub = validateReleaseNotes({ text: `# GoTavern Beta 1\n\nv0.1.0-beta.1\n`, tag: 'v0.1.0-beta.1', checksumsText: CHECKSUMS });
    assert.equal(stub.ok, false);
    assert.ok(stub.problems.some((problem) => /stub/.test(problem)), JSON.stringify(stub.problems));
    const missing = validateReleaseNotes({
        text: noteBody().replace('## Known limitations', '## Limits'),
        tag: 'v0.1.0-beta.1',
        checksumsText: CHECKSUMS,
    });
    assert.equal(missing.ok, false);
    assert.ok(missing.problems.some((problem) => /Known limitations/.test(problem)), JSON.stringify(missing.problems));
});

// ---- darwin/arm64 recorded platform limitation --------------------------------------------------------------------
// The publish gate must REFUSE a darwin/arm64 archive whose execution is neither proven nor recorded, and it must
// refuse a recorded downgrade that is not stated in the release notes. These planted cases exercise the same
// `evaluateMarker` the publish job runs; `darwinArm64SelfTest` is the program the publish job runs before it reads
// the real marker, and the wiring case below keeps the workflow from quietly dropping either step.
const DOWNGRADE_DIGEST = 'c'.repeat(64);
const PLATFORM_ANNOTATION = "The configuration 'macos-14-arm64-us-default' is not supported";

function downgradeMarker(overrides = {}) {
    return JSON.stringify({
        schemaVersion: 1,
        kind: 'gotavern-darwin-arm64-platform-limitation',
        target: 'darwin/arm64',
        version: 'v0.1.0-alpha.16',
        archive: 'gotavern-darwin-arm64.tar.gz',
        archiveSha256: DOWNGRADE_DIGEST,
        mode: 'recorded-downgrade',
        reasonCode: 'platform-runner-unavailable',
        inspection: {
            machO: { magic: '0xfeedfacf', cpuType: '0x0100000c', cpuTypeName: 'arm64' },
            buildInfo: { goos: 'darwin', goarch: 'arm64' },
        },
        platformEvidence: {
            attempts: [{ runId: '42242191281', jobId: '127975851110', conclusion: 'cancelled', annotation: PLATFORM_ANNOTATION }],
        },
        execution: { performed: false, evidence: null },
        ...overrides,
    });
}

const LIMITATION_NOTES = '## Known limitations\n\nThe darwin/arm64 target is NOT runtime-qualified; runtime execution is not qualified.\n';
const NO_LIMITATION_NOTES = '## Known limitations\n\nNothing to report.\n';

test('darwin/arm64: a missing platform-limitation marker is refused by name', () => {
    const verdict = evaluateMarker({ markerText: '', notesText: LIMITATION_NOTES, archiveSha256: DOWNGRADE_DIGEST });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => problem.includes('missing-marker')), JSON.stringify(verdict.problems));
});

test('darwin/arm64: a recorded downgrade without the release-notes limitation line is refused', () => {
    const verdict = evaluateMarker({ markerText: downgradeMarker(), notesText: NO_LIMITATION_NOTES, archiveSha256: DOWNGRADE_DIGEST });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => problem.includes('notes-limitation-missing')), JSON.stringify(verdict.problems));
});

test('darwin/arm64: a recorded downgrade with the marker and the published note line is accepted', () => {
    const verdict = evaluateMarker({ markerText: downgradeMarker(), notesText: LIMITATION_NOTES, archiveSha256: DOWNGRADE_DIGEST });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));
});

test('darwin/arm64: a marker claiming execution without execution evidence is refused', () => {
    const claimed = downgradeMarker({ mode: 'executed', execution: { performed: true, evidence: null } });
    const verdict = evaluateMarker({ markerText: claimed, notesText: LIMITATION_NOTES, archiveSha256: DOWNGRADE_DIGEST });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => problem.includes('execution-evidence-missing')), JSON.stringify(verdict.problems));
});

test('darwin/arm64: the workflow wires the recorded downgrade into the publish gate', () => {
    const workflow = readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
    assert.match(workflow, /^  darwin-arm64-recorded-downgrade:/m, 'the recorded-downgrade job is missing');
    assert.match(
        workflow,
        /needs: \[[^\]]*darwin-arm64-recorded-downgrade[^\]]*\]/,
        'the publish job no longer waits for the recorded-downgrade job',
    );
    assert.match(workflow, /darwin-arm64-qualification\.mjs --self-test/, 'the publish job no longer runs the planted cases');
    assert.match(workflow, /darwin-arm64-qualification\.mjs verify/, 'the publish job no longer verifies the marker');
    assert.doesNotMatch(workflow, /^  execute-darwin-arm64:/m, 'a pure-execution darwin/arm64 job is back without an execution marker');
});

test('darwin/arm64: the planted limitation cases hold', () => {
    assert.equal(darwinArm64SelfTest(), 0);
});

// Gate 11 requires native observations. The old macOS 14 marker remains
// testable as a historical record and cannot satisfy the active contract.
const THIRD_PARTY_WORKFLOW = path.join(ROOT, '.github', 'workflows', 'third-party-extension-compat.yml');

test('third-party: representative lifecycle requires three real desktop targets', () => {
    const workflow = readFileSync(THIRD_PARTY_WORKFLOW, 'utf8').replaceAll('\r\n', '\n');
    const parsed = parseThirdPartyCrossPlatform(workflow);
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.platforms, ['windows-amd64', 'macos-amd64', 'macos-arm64']);
    assert.match(workflow, /- os: macos-26\n +platform: macos-arm64/);
    assert.match(workflow, /name: lifecycle-\$\{\{ matrix\.platform \}\}/);
    assert.match(workflow, /test "\$RUNNER_ARCH" = ARM64/);
    assert.match(workflow, /go version -m \.browser-bin\/gotavern .*GOARCH=arm64/);
    assert.doesNotMatch(workflow, /^  macos-arm64-recorded-limitation:/m);
    const aggregate = workflow.slice(workflow.indexOf('\n  aggregate:'), workflow.indexOf('\n  cross-platform:'));
    assert.match(aggregate, /needs: \[shard, cross-platform\]/);
    for (const target of parsed.platforms) assert.ok(aggregate.includes('name: extension-compat-' + target));
    assert.match(aggregate, /node scripts\/release-governance\/desktop-evidence\.mjs/);
    assert.doesNotMatch(aggregate, /continue-on-error/);
});

test('gate 11: no skipped desktop, marker, estimated verdict or stale receipt qualifies', () => {
    const manifest = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'release-manifest.json')));
    const gate = manifest.requiredGates.find(entry => entry.workflow === 'Third-party extension compatibility');
    const one = { ...manifest, requiredGates: [gate] };
    const names = ['windows-amd64', 'macos-amd64', 'macos-arm64'];
    const digest = '1'.repeat(64);
    const build = () => ({
        ...run(gate.workflow, { id: 111 }),
        jobs: ['selftest', 'aggregate', 'corpus', 'soak', 'overhead', ...names.map(n => 'lifecycle-' + n)]
            .map(name => ({ name, status: 'completed', conclusion: 'success' })),
        artifacts: [{
            name: 'extension-compat-evidence', expired: false, digest: 'sha256:' + digest,
            created_at: '2026-10-31T00:01:00Z', workflow_run: { id: 111, head_sha: SHA },
            evidence: {
                schemaVersion: 1, headSha: SHA, pinnedSha: PINNED, kind: 'extension-lifecycle-evidence',
                ok: true, tier: 'full', fullCorpus: 20, controls: Array(11).fill('tested'), summarySha256: digest, lockSha256: digest, configSha256: digest,
                generation: { measured: 40, cancellations: 20, refused: Array(10).fill('tested'), sha256: digest },
                native: Object.fromEntries(names.map(name => [name, {
                    os: name === 'windows-amd64' ? 'win32' : 'darwin', pairs: [{}, {}],
                    ok: true, arch: name === 'macos-arm64' ? 'arm64' : 'x64', shardSha256: digest,
                }])),
            },
        }],
    });
    const judge = sample => evaluateGates({ manifest: one, sha: SHA, runs: [sample] });
    const before = judge(build());
    assert.equal(before.ok, true, JSON.stringify(before.problems));
    function refuse(mutate, reason) {
        const sample = build();
        mutate(sample, sample.artifacts[0].evidence);
        const verdict = judge(sample);
        assert.equal(verdict.ok, false);
        assert.match(verdict.problems.join('\n'), reason);
    }
    for (const target of names) {
        refuse(sample => { sample.jobs.find(job => job.name === 'lifecycle-' + target).conclusion = 'skipped'; }, /job-not-green|skipped/);
        refuse((_, e) => { e.native[target].ok = false; }, /native\..+\.ok/);
        refuse((_, e) => { delete e.native[target].shardSha256; }, /shardSha256/);
    }
    refuse((_, e) => { e.native['macos-arm64'].arch = 'x64'; }, /native\.macos-arm64\.arch/);
    refuse((_, e) => { e.fullCorpus = 19; }, /fullCorpus/);
    refuse((_, e) => { delete e.generation; }, /generation/);
    refuse((_, e) => { e.generation.measured = 34; }, /generation\.measured/);
    refuse((_, e) => { e.generation.cancellations = 19; }, /generation\.cancellations/);
    refuse((_, e) => { e.generation.refused.pop(); }, /generation\.refused\.length/);
    refuse((_, e) => { delete e.generation.sha256; }, /generation\.sha256/);
    refuse((_, e) => { e.controls.pop(); }, /controls\.length/);
    refuse((_, e) => { e.controls.length = 9; }, /controls\.length/);
    refuse((_, e) => { e.tier = 'diagnostic'; }, /tier/);
    refuse((_, e) => { e.native['windows-amd64'].os = 'linux'; }, /native\.windows-amd64\.os/);
    refuse((_, e) => { e.native['macos-amd64'].pairs.pop(); }, /pairs\.length/);
    refuse((_, e) => { e.tier = 'sentinel'; }, /tier/);
    refuse((_, e) => { e.pinnedSha = OTHER_SHA; }, /pinnedSha/);
    refuse((_, e) => { e.headSha = OTHER_SHA; }, /headSha/);
    refuse(sample => { sample.artifacts[0].evidence = JSON.parse(macosArm64Marker()); }, /kind/);
    assert.equal(judge(build()).ok, true);
});

function macosArm64Marker(overrides = {}) {
    return JSON.stringify({
        schemaVersion: 1,
        kind: 'gotavern-macos-arm64-platform-limitation',
        workflow: 'Third-party extension compatibility',
        target: 'macos/arm64',
        mode: 'recorded-limitation',
        reasonCode: 'platform-runner-unavailable',
        matrix: { crossPlatformPresent: ['windows-amd64', 'macos-amd64'], removed: ['macos-arm64'], arm64LegPresent: false },
        platformEvidence: {
            attempts: [
                {
                    runId: '42247719306',
                    jobId: '127994821648',
                    conclusion: 'cancelled',
                    annotation: "The configuration 'macos-14-arm64-us-default' is not supported",
                },
            ],
        },
        execution: { performed: false, evidence: null },
        ...overrides,
    });
}

test('third-party: a missing macos/arm64 limitation record is refused by name', () => {
    const verdict = evaluateMacosArm64Limitation({ markerText: '', workflowText: readFileSync(THIRD_PARTY_WORKFLOW, 'utf8') });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => problem.includes('missing-marker')), JSON.stringify(verdict.problems));
});

test('third-party: a limitation record that still claims the arm64 leg is refused', () => {
    const marker = macosArm64Marker({ matrix: { crossPlatformPresent: ['windows-amd64', 'macos-amd64'], removed: [], arm64LegPresent: true } });
    const verdict = evaluateMacosArm64Limitation({ markerText: marker, workflowText: readFileSync(THIRD_PARTY_WORKFLOW, 'utf8') });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => problem.includes('arm64-leg-still-claimed')), JSON.stringify(verdict.problems));
});

test('third-party: a limitation record claiming execution without evidence is refused', () => {
    const marker = macosArm64Marker({ execution: { performed: true, evidence: {} } });
    const verdict = evaluateMacosArm64Limitation({ markerText: marker, workflowText: readFileSync(THIRD_PARTY_WORKFLOW, 'utf8') });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => problem.includes('execution-claim-without-evidence')), JSON.stringify(verdict.problems));
});

test('third-party: the historical platform refusal cannot describe this native matrix', () => {
    const verdict = evaluateMacosArm64Limitation({
        markerText: macosArm64Marker(),
        workflowText: readFileSync(THIRD_PARTY_WORKFLOW, 'utf8'),
    });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some(problem => problem.includes('workflow-still-has-arm64-leg')), JSON.stringify(verdict.problems));
});

test('third-party: the planted limitation cases hold', () => {
    assert.equal(macosArm64LimitationSelfTest(), 0);
});

// ===================================================================================================================
// UNIFIED EVIDENCE CONTRACT + ALPHA.17 RAILS.
//
// Every gate below names ONE new rail and requires the refusal by name, because a rail that has never refused is
// indistinguishable from one that cannot refuse (this file's opening rule). The emitter is exercised on the SAME
// synthetic runs the gate judges, so the document can be shown to agree with the verdict.
// ===================================================================================================================

const { buildReleaseEvidence, emitReleaseEvidence, renderReleaseEvidenceMarkdown, serializeReleaseEvidence, RELEASE_EVIDENCE_KIND } = await import('./release-governance/release-evidence.mjs');
const PINNED = readFileSync(path.join(ROOT, 'upstream/SILLYTAVERN_COMMIT'), 'utf8').trim();

function selectionGate(selection, extra = {}) {
    return gateManifest({ requiredSelection: selection, ...extra });
}

test('selection: a required job set that is green in the cited run proves the full selection', () => {
    const verdict = evaluateGates({ manifest: selectionGate({ jobs: ['medium-corpus'] }), sha: SHA, runs: [longRun()] });
    assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));
    assert.equal(verdict.rows[0].selection.provenBy, 'jobs');
});

test('selection: a SKIPPED job in the required selection is a narrowed dispatch, refused by name', () => {
    const verdict = evaluateGates({
        manifest: selectionGate({ jobs: ['medium-corpus'] }),
        sha: SHA,
        runs: [longRun({ jobs: [{ name: 'medium-corpus', status: 'completed', conclusion: 'skipped' }] })],
    });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /narrowed-selection/.test(problem) && /medium-corpus/.test(problem)), JSON.stringify(verdict.problems));
});

test('selection: embedded evidence proves the selection, and a mismatched member NARROWS it by name', () => {
    const entry = gateManifest({
        requiredArtifact: 'longlived-medium-evidence',
        requiredEvidence: { kind: LONG_EVIDENCE_KIND },
        requiredSelection: { evidence: [{ path: 'size', equals: 'medium' }] },
    });
    const good = evaluateGates({ manifest: entry, sha: SHA, runs: [longRun()] });
    assert.equal(good.ok, true, JSON.stringify(good.problems));
    assert.equal(good.rows[0].selection.provenBy, 'evidence');
    const narrowed = evaluateGates({
        manifest: entry,
        sha: SHA,
        runs: [longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ size: 'small' }) }] })],
    });
    assert.equal(narrowed.ok, false);
    assert.ok(
        narrowed.problems.some((problem) => /narrowed-selection/.test(problem) && /size=.*"small"/.test(problem)),
        JSON.stringify(narrowed.problems),
    );
});

test('selection: a selection whose proof sources cannot be read is selection-unverifiable, never accepted', () => {
    // No job list was fetched and no evidence document is attached: the gate cannot PROVE the full selection. The
    // refusal must say so instead of treating an absent observation as a passing one.
    const verdict = evaluateGates({
        manifest: selectionGate({ jobs: ['medium-corpus'], titleIncludes: ['full'] }),
        sha: SHA,
        runs: [{ ...longRun({ jobs: null }), display_title: '' }],
    });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /selection-unverifiable/.test(problem) && /no declared proof source/.test(problem)), JSON.stringify(verdict.problems));
});

test('selection: the run display title can prove a selection, and a missing title is unverifiable', () => {
    const entry = selectionGate({ titleIncludes: ['tier=full'] });
    const proven = evaluateGates({ manifest: entry, sha: SHA, runs: [{ ...longRun(), display_title: 'long-lived tier=full corpus' }] });
    assert.equal(proven.ok, true, JSON.stringify(proven.problems));
    assert.equal(proven.rows[0].selection.provenBy, 'display-title');
    const unprovable = evaluateGates({ manifest: entry, sha: SHA, runs: [longRun()] });
    assert.equal(unprovable.ok, false);
    assert.ok(unprovable.problems.some((problem) => /selection-unverifiable/.test(problem)), JSON.stringify(unprovable.problems));
});

test('pinnedSha: an embedded document that omits the pinned commit is refused by name', () => {
    const entry = gateManifest({
        requiredArtifact: 'longlived-medium-evidence',
        requiredEvidence: { kind: LONG_EVIDENCE_KIND },
        requiredPinnedSha: PINNED,
    });
    const missing = evaluateGates({ manifest: entry, sha: SHA, runs: [longRun()] });
    assert.equal(missing.ok, false);
    assert.ok(missing.problems.some((problem) => /pinned-sha-missing/.test(problem) && problem.includes(PINNED)), JSON.stringify(missing.problems));
});

test('pinnedSha: an embedded document naming ANOTHER pinned commit is refused by name, the right one passes', () => {
    const entry = gateManifest({
        requiredArtifact: 'longlived-medium-evidence',
        requiredEvidence: { kind: LONG_EVIDENCE_KIND },
        requiredPinnedSha: PINNED,
    });
    const wrong = evaluateGates({
        manifest: entry,
        sha: SHA,
        runs: [longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ pinnedSha: OTHER_SHA }) }] })],
    });
    assert.equal(wrong.ok, false);
    assert.ok(wrong.problems.some((problem) => /pinned-sha-mismatch/.test(problem) && problem.includes(OTHER_SHA)), JSON.stringify(wrong.problems));
    const right = evaluateGates({
        manifest: entry,
        sha: SHA,
        runs: [longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ pinnedSha: PINNED }) }] })],
    });
    assert.equal(right.ok, true, JSON.stringify(right.problems));
});

test('stale artifact: an artifact belonging to an OLDER run is refused by name', () => {
    const entry = gateManifest({
        requiredArtifact: 'longlived-medium-evidence',
        requiredEvidence: { kind: LONG_EVIDENCE_KIND },
        requiredArtifactFresh: true,
    });
    const stale = evaluateGates({
        manifest: entry,
        sha: SHA,
        runs: [longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence(), workflow_run: { id: 999, head_sha: SHA } }] })],
    });
    assert.equal(stale.ok, false);
    assert.ok(stale.problems.some((problem) => /stale-artifact/.test(problem) && /belongs to run 999/.test(problem)), JSON.stringify(stale.problems));
    const fresh = evaluateGates({ manifest: entry, sha: SHA, runs: [longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence(), workflow_run: { id: 51, head_sha: SHA }, created_at: '2026-11-05T00:05:00Z' }] })] });
    assert.equal(fresh.ok, true, JSON.stringify(fresh.problems));
});

test('stale artifact: an artifact created BEFORE the cited run started is refused by name', () => {
    const entry = gateManifest({ requiredArtifact: 'longlived-medium-evidence', requiredEvidence: { kind: LONG_EVIDENCE_KIND }, requiredArtifactFresh: true });
    const stale = evaluateGates({
        manifest: entry,
        sha: SHA,
        runs: [longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence(), workflow_run: { id: 51, head_sha: SHA }, created_at: '2026-11-04T23:00:00Z' }] })],
    });
    assert.equal(stale.ok, false);
    assert.ok(stale.problems.some((problem) => /stale-artifact/.test(problem) && /BEFORE the cited run/.test(problem)), JSON.stringify(stale.problems));
});

test('artifact digest: a required sha256 digest that the API does not expose is refused by name', () => {
    const entry = gateManifest({ requiredArtifact: 'longlived-medium-evidence', requiredEvidence: { kind: LONG_EVIDENCE_KIND }, requireArtifactDigest: true });
    const missing = evaluateGates({ manifest: entry, sha: SHA, runs: [longRun()] });
    assert.equal(missing.ok, false);
    assert.ok(missing.problems.some((problem) => /artifact-digest-missing/.test(problem) && /sha256:<64-hex>/.test(problem)), JSON.stringify(missing.problems));
    const bound = evaluateGates({
        manifest: entry,
        sha: SHA,
        runs: [longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence(), digest: `sha256:${'e'.repeat(64)}` }] })],
    });
    assert.equal(bound.ok, true, JSON.stringify(bound.problems));
    assert.equal(bound.rows[0].artifactDigest, `sha256:${'e'.repeat(64)}`);
});

test('evidence fields: a required member that is absent is refused by name', () => {
    const entry = gateManifest({
        requiredArtifact: 'longlived-medium-evidence',
        requiredEvidence: { kind: LONG_EVIDENCE_KIND, requireFields: ['mode', 'tier'] },
    });
    const verdict = evaluateGates({ manifest: entry, sha: SHA, runs: [longRun()] });
    assert.equal(verdict.ok, false);
    assert.ok(verdict.problems.some((problem) => /evidence-mismatch/.test(problem) && /evidence mode is missing/.test(problem)), JSON.stringify(verdict.problems));
});

test('selection: manifest validation refuses a selection requirement that cannot be checked', () => {
    const noSource = validateManifest(gateManifest({ requiredSelection: {} }));
    assert.ok(noSource.some((problem) => /names no proof source/.test(problem)), JSON.stringify(noSource));
    const typo = validateManifest(gateManifest({ requiredSelection: { jobz: ['a'] } }));
    assert.ok(typo.some((problem) => /not a known selection source/.test(problem)), JSON.stringify(typo));
    const badEvidence = validateManifest(gateManifest({ requiredSelection: { evidence: [{ path: 'm' }] } }));
    assert.ok(badEvidence.some((problem) => /names no expected value/.test(problem)), JSON.stringify(badEvidence));
    const badPinned = validateManifest(gateManifest({ requiredPinnedSha: 'nope', requiredEvidence: { kind: LONG_EVIDENCE_KIND }, requiredArtifact: 'a' }));
    assert.ok(badPinned.some((problem) => /requiredPinnedSha.*40-hex/.test(problem)), JSON.stringify(badPinned));
    const badFresh = validateManifest(gateManifest({ requiredArtifactFresh: 'yes' }));
    assert.ok(badFresh.some((problem) => /requiredArtifactFresh.*exactly true/.test(problem)), JSON.stringify(badFresh));
    const contradictory = validateManifest({ schemaVersion: 1, sameShaRequired: true, pinnedSha: OTHER_SHA, requiredGates: [{ workflow: 'A', why: 'x', requiredEvent: 'workflow_dispatch', requiredArtifact: 'a', requiredEvidence: { kind: 'k' }, requiredPinnedSha: PINNED }] });
    assert.ok(contradictory.some((problem) => /contradicts the manifest's pinnedSha/.test(problem)), JSON.stringify(contradictory));
    // Backward compatibility: the committed manifest must still validate, because alpha.16's wave is historical evidence.
    assert.deepEqual(validateManifest(JSON.parse(readFileSync(path.join(ROOT, 'docs', 'release-manifest.json'), 'utf8'))), []);
});

test('emitter: a passing wave produces ONE deterministic document, with unprovable fields null+reason', () => {
    const runs = [run('Workflow A', { id: 11 }), run('Workflow B', { id: 12 })];
    const first = buildReleaseEvidence({ manifest: manifest(), runs, sha: SHA, repo: 'owner/repo', workflow: 'GoTavern Release', event: 'push', pinnedSha: PINNED, pinnedShaSource: '--pinned-sha' });
    const second = buildReleaseEvidence({ manifest: manifest(), runs, sha: SHA, repo: 'owner/repo', workflow: 'GoTavern Release', event: 'push', pinnedSha: PINNED, pinnedShaSource: '--pinned-sha' });
    assert.deepEqual(first, second, 'the document must be deterministic');
    assert.equal(first.schemaVersion, 1);
    assert.equal(first.kind, RELEASE_EVIDENCE_KIND);
    assert.equal(first.headSha.value, SHA);
    assert.equal(first.headSha.derived, true);
    assert.equal(first.pinnedSha.value, PINNED);
    assert.equal(first.overall.result, 'PASS');
    assert.equal(first.publishable, true);
    // THE HONEST HALF: fields the API cannot answer are null with a reason, never a plausible value.
    for (const name of ['dispatchInputs', 'selectedTests', 'executedTests', 'unexecutedTests', 'tier']) {
        assert.equal(first[name].derived, false, `${name} must not claim to be derived`);
        assert.equal(first[name].value, null, `${name} must not carry an invented value`);
        assert.equal(typeof first[name].reason, 'string', `${name} must explain why it is absent`);
    }
    assert.deepEqual(first.selection.proven, [], 'no gate names requiredSelection, so nothing is proven');
    assert.deepEqual(first.selection.unverifiable, ['Workflow A', 'Workflow B']);
    const markdown = renderReleaseEvidenceMarkdown(first);
    assert.match(markdown, /Unified release evidence contract/);
    assert.match(markdown, /\*\*Overall: PASS\*\*/);
    assert.match(markdown, /unverifiable \(derived:false\)/);
    assert.match(markdown, /dispatchInputs/);
    // Serialisation is deterministic too (no clock, no ordering drift).
    assert.equal(serializeReleaseEvidence(first), serializeReleaseEvidence(second));
});

test('unified evidence CLI distinguishes --runs-json from a live selection even when every fixture gate passes', async t => {
    const fs = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { spawnSync } = await import('node:child_process');
    const dir = fs.mkdtempSync(path.join(tmpdir(), 'gotavern-fixture-provenance-'));
    t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
    const mf = path.join(dir,'manifest.json'), fixture = path.join(dir,'fixture.json'), out = path.join(dir,'out.json');
    fs.writeFileSync(mf, JSON.stringify(manifest()));
    fs.writeFileSync(fixture, JSON.stringify([run('Workflow A', {id:11}), run('Workflow B', {id:12})]));
    const cli = spawnSync(process.execPath, [path.join(ROOT,'scripts/verify-release-gates.mjs'),
        '--sha',SHA,'--manifest',mf,'--runs-json',fixture,'--release-evidence-out',out], {cwd:dir,encoding:'utf8'});
    assert.equal(cli.status,0,cli.stderr);
    const doc = JSON.parse(fs.readFileSync(out));
    assert.equal(doc.overall.result,'PASS');
    assert.equal(doc.runsFixture,'--runs-json');
    assert.match(doc.overall.source,/offline/);
    assert.equal(buildReleaseEvidence({manifest:manifest(),runs:[],sha:SHA}).runsFixture,null);
});

test('emitter: a failing wave is NOT publishable and writes no evidence file', async () => {
    const doc = buildReleaseEvidence({ manifest: manifest(), runs: [run('Workflow A', { id: 11 })], sha: SHA });
    assert.equal(doc.overall.result, 'FAIL');
    assert.equal(doc.publishable, false);
    assert.ok(doc.overall.problems.some((problem) => /Workflow B: missing/.test(problem)), JSON.stringify(doc.overall.problems));
    const outPath = path.join(ROOT, 'node_modules', '.tmp-release-evidence-should-not-exist.json');
    const result = await emitReleaseEvidence({ manifest: manifest(), sha: SHA, runs: [run('Workflow A', { id: 11 })], outPath });
    assert.equal(result.ok, false);
    assert.equal(result.jsonPath, null);
    assert.match(renderReleaseEvidenceMarkdown(doc), /this document is NOT publishable/);
    const { existsSync } = await import('node:fs');
    assert.equal(existsSync(outPath), false, 'a FAIL document must never be written where a publish path could read it');
});

// ===================================================================================================================
// ALPHA.18: THE RAILS ARE APPLIED TO THE COMMITTED MANIFEST, AND THE WORKFLOWS PROVE WHAT THEY CLAIM.
//
// Alpha.17 added the rails but left the manifest unchanged, so nothing enforced them. These cases pin the APPLIED
// state: every gate must carry a selection requirement, the four artifact gates must bind bytes and identity, the two
// gates whose producer writes a differently named pinned member must name that member, and the job names must be the
// ACTUAL display names the Actions API reports (never a matrix-generated name, which would make the manifest brittle).
// ===================================================================================================================

test('manifest: the applied alpha.18 rails are present on all thirteen gates, and alpha.19 adds the real-UI oracle gate', () => {
    const committed = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'release-manifest.json'), 'utf8'));
    assert.deepEqual(validateManifest(committed), []);
    assert.equal(committed.pinnedSha, PINNED, 'the release policy must name the pinned oracle commit');
    assert.equal(committed.requiredGates.length, 14);
    const byWorkflow = Object.fromEntries(committed.requiredGates.map((gate) => [gate.workflow, gate]));
    // Every gate proves its selection somehow; a gate with no selection requirement is the narrowed-dispatch hole.
    for (const gate of committed.requiredGates) {
        assert.ok(gate.requiredSelection, `${gate.workflow}: no requiredSelection`);
        assert.ok(Object.keys(gate.requiredSelection).length > 0, `${gate.workflow}: empty requiredSelection`);
        assert.equal(gate.requiredEvent, 'workflow_dispatch', `${gate.workflow}: release evidence must be a deliberate dispatch`);
    }
    // The two gates whose full selection is NOT visible in a job list must read the run-name (display_title) that the
    // workflow itself sets from the dispatch input.
    assert.deepEqual(byWorkflow['GoTavern CI'].requiredSelection, { titleIncludes: ['probes=full'] });
    assert.deepEqual(byWorkflow['Browser differential'].requiredSelection, { titleIncludes: ['mode=all', 'sources=all'] });
    // The outcome-defined gates prove it from their content instead.
    assert.deepEqual(byWorkflow['Combination journey differential'].requiredSelection.evidence, [
        { path: 'profile', equals: 'e03e04' },
        { path: 'tier', equals: 'full' },
    ]);
    assert.deepEqual(byWorkflow['GoTavern long-lived corpus qualification'].requiredSelection.evidence, [{ path: 'size', equals: 'medium' }]);
    // Pinned-oracle binding where the producer actually writes a pinned member; the Node gate's producer calls it
    // pinnedCommit, so the manifest names that member rather than pretending every producer uses the same field name.
    assert.equal(byWorkflow['Combination journey differential'].requiredPinnedSha, PINNED);
    assert.equal(byWorkflow['GoTavern long-lived corpus qualification'].requiredPinnedSha, PINNED);
    assert.equal(byWorkflow['GoTavern long-lived corpus qualification'].requiredEvidence.pinnedShaField, 'pinnedCommit');
    assert.equal(byWorkflow['GoTavern Node stock tree round trip'].requiredPinnedSha, PINNED);
    assert.equal(byWorkflow['GoTavern Node stock tree round trip'].requiredEvidence.pinnedShaField, 'pinnedCommit');
    // The five artifact gates bind the bytes (API sha256 digest) and the run identity (freshness).
    for (const workflow of [
        'Combination journey differential',
        'Third-party extension compatibility',
        'GoTavern long-lived corpus qualification',
        'GoTavern Node stock tree round trip',
        'GoTavern real-UI oracle differential',
    ]) {
        const gate = byWorkflow[workflow];
        assert.ok(gate.requiredArtifact, `${workflow}: no requiredArtifact`);
        assert.equal(gate.requireArtifactDigest, true, `${workflow}: artifact digest not bound`);
        assert.equal(gate.requiredArtifactFresh, true, `${workflow}: artifact freshness not bound`);
    }
    // THE alpha.19 GATE. Its value is the selection and the content, not the workflow name: a narrowed dispatch, a
    // generator corpus, or an artifact that does not carry five matched observable layers must not satisfy it. The
    // applied rails are asserted by VALUE here so a later manifest edit cannot quietly relax one.
    const realUi = byWorkflow['GoTavern real-UI oracle differential'];
    assert.deepEqual(realUi.requiredJobs, ['real-ui-oracle']);
    assert.deepEqual(realUi.requiredSelection, {
        titleIncludes: ['mode=all'],
        evidence: [
            { path: 'selection.mode', equals: 'all' },
            { path: 'corpus.origin', equals: 'ui' },
        ],
    });
    assert.equal(realUi.requiredArtifact, 'a19-real-ui-oracle-evidence');
    assert.equal(realUi.requiredPinnedSha, PINNED);
    assert.equal(realUi.requiredEvidence.kind, 'a19-real-ui-oracle-v1');
    assert.equal(realUi.requiredEvidence.pinnedShaField, 'pinnedCommit');
    assert.deepEqual(realUi.requiredEvidence.requireTruthy, [
        'ok',
        'corpus.detail.manifestVerification',
        'layers.browser.ok',
        'layers.http.ok',
        'layers.providerWire.ok',
        'layers.persistence.ok',
        'layers.lifecycle.ok',
    ]);
    assert.deepEqual(realUi.requiredEvidence.requireSha256, ['corpus.manifestSha256', 'corpus.detail.treeSha256']);
    // JOB NAMES MUST BE THE API DISPLAY NAMES. Matrix-generated names carry their values ("shard (1)",
    // "cross-platform (os, platform, binary)") and would break on a matrix change; the helper-state job's display name
    // is not its job id, which is the only place the mapping needs recording.
    for (const gate of committed.requiredGates) {
        for (const job of gate.requiredJobs ?? []) {
            assert.doesNotMatch(job, /^(shard|cross-platform) \(/, `${gate.workflow}: matrix-generated job name ${JSON.stringify(job)} must not be required`);
        }
    }
    const helperWorkflow = readFileSync(path.join(ROOT, '.github', 'workflows', 'helper-state.yml'), 'utf8');
    assert.match(helperWorkflow, /^    name: helper state differential \(ubuntu, bounded\)\s*$/m, 'the helper-state job display name moved; the manifest name would silently stop matching');
    assert.deepEqual(byWorkflow['Helper state differential'].requiredJobs, ['helper state differential (ubuntu, bounded)']);
});

test('selection: all browser surfaces with a provider subset cannot qualify a release', () => {
    const committed = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'release-manifest.json'), 'utf8'));
    const gate = committed.requiredGates.find(g => g.workflow === 'Browser differential');
    const text = readFileSync(path.join(ROOT, '.github/workflows/browser-differential.yml'), 'utf8');
    const title = text.split('\n').find(line => line.startsWith('run-name: Browser differential'));
    assert.ok(title.includes("sources=${{ inputs.sources && 'selected' || 'all' }}"));
    const judge = selection => evaluateGates({
        manifest: { ...committed, requiredGates: [gate] }, sha: SHA,
        runs: [{
            ...run(gate.workflow), display_title: 'Browser differential ' + selection,
            jobs: [{ name: 'differential', status: 'completed', conclusion: 'success' }],
        }],
    });
    for (const narrowed of ['mode=all sources=selected', 'mode=all', 'mode=stream sources=all']) {
        const result = judge(narrowed);
        assert.equal(result.ok, false, narrowed);
        assert.match(result.problems.join(' '), /narrowed-selection/);
    }
    const full = judge('mode=all sources=all');
    assert.equal(full.ok, true, JSON.stringify(full.problems));
});

test('selection: a legacy run whose display title predates the run-name is refused as narrowed-selection', () => {
    // THIS IS THE MEASURED SHAPE of the alpha.17 CI/Browser refusals: the historical wave's display_title is just the
    // workflow name because the workflow did not set run-name yet. The rail must refuse both by name rather than
    // treating "no title evidence" as a pass, and the positive control must pass with the run-name the workflow sets.
    for (const [workflowName, marker] of [['GoTavern CI', 'probes=full'], ['Browser differential', 'mode=all']]) {
        const entry = {
            schemaVersion: 1,
            sameShaRequired: true,
            requiredGates: [{ workflow: workflowName, why: 'alpha.18 selection rail', requiredEvent: 'workflow_dispatch', requiredSelection: { titleIncludes: [marker] } }],
        };
        const legacy = evaluateGates({ manifest: entry, sha: SHA, runs: [{ ...run(workflowName, { id: 81 }), display_title: workflowName }] });
        assert.equal(legacy.ok, false, `${workflowName}: a title without ${marker} must not pass`);
        assert.ok(legacy.problems.some((problem) => /narrowed-selection/.test(problem) && problem.includes(marker)), JSON.stringify(legacy.problems));
        const named = evaluateGates({ manifest: entry, sha: SHA, runs: [{ ...run(workflowName, { id: 82 }), display_title: `${workflowName} ${marker}` }] });
        assert.equal(named.ok, true, JSON.stringify(named.problems));
        assert.equal(named.rows[0].selection.provenBy, 'display-title');
    }
});

test('pinnedSha: requiredEvidence.pinnedShaField reads the producer\'s differently named member', () => {
    const entry = gateManifest({
        requiredArtifact: 'node-stock-tree-evidence',
        requiredEvidence: { kind: NODE_EVIDENCE_KIND, pinnedShaField: 'pinnedCommit' },
        requiredPinnedSha: PINNED,
    });
    const evidence = (extra = {}) => ({ schemaVersion: 1, kind: NODE_EVIDENCE_KIND, headSha: SHA, ok: true, roundTripOk: true, pinnedCommit: PINNED, ...extra });
    const runWith = (evidenceDoc) => ({ ...run('Workflow A', { id: 83 }), artifacts: [{ name: 'node-stock-tree-evidence', expired: false, evidence: evidenceDoc }] });
    const right = evaluateGates({ manifest: entry, sha: SHA, runs: [runWith(evidence())] });
    assert.equal(right.ok, true, JSON.stringify(right.problems));
    const missing = evaluateGates({ manifest: entry, sha: SHA, runs: [runWith(evidence({ pinnedCommit: undefined }))] });
    assert.equal(missing.ok, false);
    assert.ok(missing.problems.some((problem) => /pinned-sha-missing/.test(problem) && /pinnedCommit/.test(problem)), JSON.stringify(missing.problems));
});

test('emitter: a title-proven gate is recorded in selection.proven, not in the unverifiable list', () => {
    const entry = {
        schemaVersion: 1,
        sameShaRequired: true,
        requiredGates: [{ workflow: 'Browser differential', why: 'alpha.18 selection rail', requiredEvent: 'workflow_dispatch', requiredSelection: { titleIncludes: ['mode=all'] } }],
    };
    const doc = buildReleaseEvidence({
        manifest: entry,
        sha: SHA,
        runs: [{ ...run('Browser differential', { id: 84 }), display_title: 'Browser differential mode=all' }],
        pinnedSha: PINNED,
        pinnedShaSource: 'manifest.pinnedSha',
    });
    assert.equal(doc.overall.result, 'PASS');
    assert.deepEqual(doc.selection.proven, ['Browser differential']);
    assert.deepEqual(doc.selection.unverifiable, []);
    assert.equal(doc.gates[0].selection.status, 'proven');
    assert.equal(doc.gates[0].selection.provenBy, 'display-title');
    assert.match(renderReleaseEvidenceMarkdown(doc), /proven \(display-title\)/);
});

// ---- MEASURED ALPHA.18 REGRESSION: a workflow's `run-name` becomes the run object's `name` ------------------------
// Run 42439335334 (Browser differential, dispatched `-f mode=assets` after the run-name change) reported
// `name: "Browser differential mode=assets"` and `path: ".github/workflows/browser-differential.yml"`. Matching a
// manifest workflow by `name` alone then found NO run at the right SHA ("no run of this workflow exists") and would
// have refused a legitimate dispatch. The gate must also match the run's stable `path`, built from the checkout, and
// every row must name the MANIFEST workflow rather than the evaluated run-name.
test('manifest matching: a run whose API name is its run-name is matched by workflow path', () => {
    const dispatch = { ...run('Browser differential mode=assets', { id: 42439335334 }), path: '.github/workflows/browser-differential.yml', display_title: 'Browser differential mode=assets' };
    // Without the checkout-derived map the measured breakage is reproduced: the gate cannot find its run.
    const withoutMap = evaluateGates({ manifest: manifest(['Browser differential']), sha: SHA, runs: [dispatch] });
    assert.equal(withoutMap.ok, false);
    assert.ok(withoutMap.problems.some((problem) => /missing/.test(problem) && /no run of this workflow exists/.test(problem)), JSON.stringify(withoutMap.problems));
    // With it, the dispatch is found and the row names the manifest workflow, not the run-name.
    const workflowPaths = workflowPathMapFromFiles([
        { path: '.github/workflows/browser-differential.yml', text: 'name: Browser differential\n\non:\n  workflow_dispatch:\n' },
    ]);
    const withMap = evaluateGates({ manifest: manifest(['Browser differential']), sha: SHA, runs: [dispatch], workflowPaths });
    assert.equal(withMap.ok, true, JSON.stringify(withMap.problems));
    assert.equal(withMap.rows[0].workflow, 'Browser differential');
    assert.equal(withMap.rows[0].runId, 42439335334);
    // A run of the SAME workflow file at the right SHA but with the WRONG event is still refused: path matching must not
    // weaken the event rail.
    const pushed = { ...run('Browser differential mode=auto', { id: 42439299625, event: 'push' }), path: '.github/workflows/browser-differential.yml' };
    const narrowed = evaluateGates({
        manifest: { schemaVersion: 1, sameShaRequired: true, requiredGates: [{ workflow: 'Browser differential', why: 'x', requiredEvent: 'workflow_dispatch' }] },
        sha: SHA,
        runs: [pushed],
        workflowPaths,
    });
    assert.equal(narrowed.ok, false);
    assert.ok(narrowed.problems.some((problem) => /missing/.test(problem) && /push/.test(problem)), JSON.stringify(narrowed.problems));
});

// ===================================================================================================================
// THE alpha.19 GATE, JUDGED BY THE REAL COMMITTED MANIFEST ENTRY. A gate whose rails are only asserted as JSON fields
// has not been shown to ACCEPT a conforming artifact or to REFUSE a non-conforming one; these cases drive the real
// evaluateGates path with a synthetic run/artifact so every rail is demonstrated in both directions before the
// workflow is ever dispatched. The positive control is first, because a suite that only refuses proves nothing about
// the shape a producer must write.
// ===================================================================================================================
test('gate 14: the real-UI oracle gate accepts a conforming artifact and refuses every contract mutation by name', () => {
    const committed = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'release-manifest.json'), 'utf8'));
    const gate = committed.requiredGates.find((entry) => entry.workflow === 'GoTavern real-UI oracle differential');
    assert.ok(gate, 'the committed manifest must carry the alpha.19 real-UI oracle gate');
    const oneGate = { schemaVersion: 1, sameShaRequired: true, pinnedSha: PINNED, requiredGates: [gate] };
    const baseEvidence = () => ({
        schemaVersion: 1,
        kind: 'a19-real-ui-oracle-v1',
        headSha: SHA,
        pinnedCommit: PINNED,
        ok: true,
        corpus: {
            origin: 'ui',
            manifestSha256: '1'.repeat(64),
            files: 12,
            bytes: 3456,
            detail: { treeSha256: '2'.repeat(64), manifestVerification: true },
        },
        selection: { mode: 'all', dispatch: 'workflow_dispatch', corpusTier: 'full' },
        layers: Object.fromEntries(['browser', 'http', 'providerWire', 'persistence', 'lifecycle'].map((layer) => [layer, { ok: true, verdict: 'match', guards: [] }])),
        normalisations: [],
        notCompared: [],
        startedAt: '2026-10-31T00:00:00Z',
        finishedAt: '2026-10-31T00:30:00Z',
    });
    const gateRun = (evidence = baseEvidence(), overrides = {}) => ({
        ...run('GoTavern real-UI oracle differential', { id: 91 }),
        display_title: 'GoTavern real-UI oracle differential mode=all',
        jobs: [{ name: 'real-ui-oracle', status: 'completed', conclusion: 'success' }],
        artifacts: [
            {
                name: 'a19-real-ui-oracle-evidence',
                expired: false,
                digest: `sha256:${'3'.repeat(64)}`,
                created_at: '2026-10-31T00:01:00Z',
                workflow_run: { id: 91, head_sha: SHA },
                evidence,
            },
        ],
        ...overrides,
    });
    const verdictOf = (evidence, overrides) => evaluateGates({ manifest: oneGate, sha: SHA, runs: [gateRun(evidence, overrides)] });

    const accepted = verdictOf(baseEvidence());
    assert.equal(accepted.ok, true, JSON.stringify(accepted.problems));

    const mutations = [
        ['browser layer mismatch', (evidence) => { evidence.layers.browser = { ok: false, verdict: 'mismatch' }; }, /layers\.browser/],
        // A layer that is NOT a match must not carry ok:true. The generic release rail can only check the boolean, so a
        // CONTRADICTORY document (ok:true + verdict:not-observed) is refused by the deeper evidence verifier that the
        // workflow runs as its own step: `scripts/verify-a19-evidence.mjs --self-test` mutates exactly that shape and
        // requires the named red. This case proves the boolean rail itself is load-bearing.
        ['provider wire layer not a match', (evidence) => { evidence.layers.providerWire = { ok: false, verdict: 'not-observed' }; }, /layers\.providerWire/],
        ['generated corpus', (evidence) => { evidence.corpus.origin = 'generator'; }, /corpus\.origin/],
        ['narrowed selection member', (evidence) => { evidence.selection.mode = 'smoke'; }, /selection\.mode/],
        ['wrong candidate head sha', (evidence) => { evidence.headSha = OTHER_SHA; }, /headSha/],
        ['wrong pinned commit', (evidence) => { evidence.pinnedCommit = OTHER_SHA; }, /pinnedSha|pinnedCommit/],
        ['manifest not verified against the walk', (evidence) => { evidence.corpus.detail.manifestVerification = false; }, /manifestVerification/],
        ['malformed tree digest', (evidence) => { evidence.corpus.detail.treeSha256 = 'not-a-digest'; }, /corpus\.detail\.treeSha256/],
        ['overall not ok', (evidence) => { evidence.ok = false; }, /ok/],
    ];
    for (const [name, mutate, expected] of mutations) {
        const evidence = baseEvidence();
        mutate(evidence);
        const verdict = verdictOf(evidence);
        assert.equal(verdict.ok, false, `${name}: a non-conforming artifact must be refused`);
        assert.ok(verdict.problems.some((problem) => expected.test(problem)), `${name}: expected ${expected} in ${JSON.stringify(verdict.problems)}`);
    }

    // RUN-LEVEL RAILS. Each of these keeps the artifact documents conforming and breaks one property of the RUN or of
    // the artifact's identity, which is a different class of refusal (and the class a green workflow can fake).
    const runMutations = [
        ['narrowed display title', {}, { display_title: 'GoTavern real-UI oracle differential mode=smoke' }, /narrowed-selection/],
        ['wrong event', {}, { event: 'push' }, /missing/],
        ['skipped required job', {}, { jobs: [{ name: 'real-ui-oracle', status: 'completed', conclusion: 'skipped' }] }, /job-not-green|skipped/],
        ['absent required job', {}, { jobs: [] }, /missing-job/],
        ['missing artifact', {}, { artifacts: [] }, /missing-artifact/],
        ['stale artifact from another run', {}, { artifacts: [{ name: 'a19-real-ui-oracle-evidence', expired: false, digest: `sha256:${'3'.repeat(64)}`, created_at: '2026-10-31T00:01:00Z', workflow_run: { id: 92 }, evidence: baseEvidence() }] }, /stale-artifact/],
        ['artifact digest not bound', {}, { artifacts: [{ name: 'a19-real-ui-oracle-evidence', expired: false, digest: 'sha256:short', created_at: '2026-10-31T00:01:00Z', workflow_run: { id: 91 }, evidence: baseEvidence() }] }, /artifact-digest/],
    ];
    for (const [name, , overrides, expected] of runMutations) {
        const verdict = verdictOf(baseEvidence(), overrides);
        assert.equal(verdict.ok, false, `${name}: a broken run rail must be refused`);
        assert.ok(verdict.problems.some((problem) => expected.test(problem)), `${name}: expected ${expected} in ${JSON.stringify(verdict.problems)}`);
    }
});


test('a historical pin cannot pass an active manifest, document, or command override', () => {
    const version = readFileSync(path.join(ROOT, 'upstream/SILLYTAVERN_VERSION'), 'utf8').trim();
    const otherVersion = version === '1.19.1' ? '1.19.0' : '1.19.1';
    const otherPin = JSON.parse(readFileSync(path.join(ROOT, 'tests/oracle', otherVersion, 'version-wire.json'))).baseline.commit;
    const expected = JSON.parse(readFileSync(path.join(ROOT, 'tests/oracle', version, 'version-wire.json'))).baseline.commit;
    assert.equal(PINNED, expected);
    assert.notEqual(PINNED, otherPin);
    assert.match(validateManifest({ ...manifest(), pinnedSha: otherPin }).join(';'), /active upstream commit/);
    const entry = gateManifest({ requiredArtifact: 'longlived-medium-evidence', requiredEvidence: { kind: LONG_EVIDENCE_KIND }, requiredPinnedSha: PINNED });
    const mixed = longRun({ artifacts: [{ name: 'longlived-medium-evidence', expired: false, evidence: goodLongEvidence({ pinnedSha: PINNED, pinnedCommit: otherPin }) }] });
    assert.equal(evaluateGates({ manifest: entry, runs: [mixed], sha: SHA }).rows[0].verdict, 'pinned-sha-mismatch');
    const wrongLabel = buildReleaseEvidence({ manifest: manifest(), runs: [run('Workflow A'), run('Workflow B')], sha: SHA, pinnedSha: otherPin });
    assert.equal(wrongLabel.publishable, false);
    assert.match(wrongLabel.overall.problems.join(';'), /requested evidence pin/);
});

// The preview boot is not the actual archive the release workflow may publish.
// Check that the Beta 2 publish route waits for and binds native proofs by bytes.
function assertNativeBeta2ArchiveWiring(workflow) {
    const job = key => {
        const prefix = '\n  ' + key + ':\n';
        const start = workflow.indexOf(prefix);
        assert.notEqual(start, -1, 'missing job ' + key);
        const current = workflow.slice(start + prefix.length);
        const end = current.search(/^  [\w-]+:\s*$/m);
        return end < 0 ? current : current.slice(0, end);
    };
    const step = (yaml, title) => {
        const prefix = '      - name: ' + title + '\n';
        const start = yaml.indexOf(prefix);
        assert.notEqual(start, -1, 'missing step ' + title);
        const current = yaml.slice(start + prefix.length);
        const end = current.search(/^      - /m);
        return end < 0 ? current : current.slice(0, end);
    };
    const publish = job('publish');
    const needs = /^    needs: \[([^\]]+)\]/m.exec(publish)?.[1].split(',').map(s => s.trim()) ?? [];
    for (const item of [
        ['execute-linux-arm64', 'ubuntu-24.04-arm', 'linux', 'Linux'],
        ['darwin-arm64-recorded-downgrade', 'macos-26', 'darwin', 'macOS'],
        ['execute-windows-arm64', 'windows-11-arm', 'windows', 'Windows'],
    ]) {
        const [key, runner, target, label] = item;
        assert.ok(needs.includes(key), 'publish is not waiting for ' + key);
        const proof = job(key);
        assert.match(proof, /^    needs: build$/m);
        assert.ok(/^    runs-on:.+$/m.exec(proof)?.[0].includes(runner), 'wrong native runner for ' + target);
        const archive = 'gotavern-' + target + '-arm64.' + (target === 'windows' ? 'zip' : 'tar.gz');
        assert.ok(proof.includes('name: ' + archive), 'missing same-run build artifact for ' + target);
        if (target === 'windows') {
            assert.match(proof, /check-native-windows-arm64\.ps1.*-ExpectedCommit.*-Report/);
            assert.match(proof, /name: native-windows-arm64-evidence/);
            const check = step(publish, 'Bind the native Windows result to the exact Beta 2 release bytes');
            assert.match(check, /archiveSha256'\] == archive_hash/);
            assert.match(check, /binarySha256'\] == binary_hash/);
            assert.match(check, /report\['commit'\] == expected/);
        } else {
            assert.ok(proof.includes('check-active-runtime-pin.mjs'));
            assert.match(proof, /candidate_sha=.*GITHUB_OUTPUT/);
            assert.match(proof, /archive_sha256=.*GITHUB_OUTPUT/);
            const check = step(publish, 'Bind the native ' + label + ' ARM64 proof to the distributed Beta 2 archive');
            assert.ok(check.includes('needs.' + key + '.outputs.archive_sha256'), 'missing digest from ' + key);
            assert.ok(check.includes('needs.' + key + '.outputs.candidate_sha'), 'missing revision from ' + key);
            assert.ok(check.includes('test "$TESTED_COMMIT" = "$(git rev-parse HEAD)"'), 'missing local revision check for ' + target);
            assert.ok(check.includes('sha256sum dist/' + archive), 'wrong publish archive for ' + target);
        }
    }
    assert.match(publish, /GOTAVERN_BETA2_SOAK_ATTESTATION/);
    assert.match(publish, /verify-release-gates\.mjs/);
}

test('Beta 2 native archive wiring checks the actual matrix packages before publication', () => {
    const workflow = readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
    assert.doesNotThrow(() => assertNativeBeta2ArchiveWiring(workflow));
});

test('Beta 2 native archive wiring refuses missing or misrouted proofs', () => {
    const workflow = readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
    assert.throws(() => assertNativeBeta2ArchiveWiring(workflow.replace('runs-on: windows-11-arm', 'runs-on: windows-latest')));
    assert.throws(() => assertNativeBeta2ArchiveWiring(workflow.replace("'macos-26'", "'macos-15-intel'")));
    assert.throws(() => assertNativeBeta2ArchiveWiring(workflow.replace('needs.execute-linux-arm64.outputs.archive_sha256', 'needs.execute-linux-arm64.outputs.other_sha256')));
    assert.throws(() => assertNativeBeta2ArchiveWiring(workflow.replace('sha256sum dist/gotavern-darwin-arm64.tar.gz', 'sha256sum dist/another.tar.gz')));
    assert.throws(() => assertNativeBeta2ArchiveWiring(workflow.replace("binarySha256'] == binary_hash", "binarySha256'] == archive_hash")));
});

test('Beta 2 registry publication needs the successful same-run Release and uniquely bound outputs', () => {
    const release = readFileSync(path.join(ROOT,'.github/workflows/release.yml'),'utf8');
    const docker = readFileSync(path.join(ROOT,'.github/workflows/docker.yml'),'utf8');
    const job = release.split('\n  publish-beta2-image:\n')[1].split('\n  post-release-facts:')[0];
    assert.match(job,/^    needs: \[publish\]$/m);
    assert.match(job,/^    if: needs\.publish\.result == 'success' && github\.event_name == 'push' && github\.ref_type == 'tag' && github\.ref_name == 'v0\.1\.0-beta\.2'$/m);
    assert.match(job,/uses: \.\/\.github\/workflows\/docker\.yml/);
    assert.match(job,/beta2_after_release: true/);
    for (const key of ['beta2_commit','beta2_linux_digest']) {
        assert.ok(job.includes(key+': ${{ needs.publish.outputs.'+key+' }}'));
        assert.ok(release.includes(key+': ${{ steps.published.outputs.'+key+' }}'));
    }
    const publishing = release.split('      - name: Publish the release\n')[1].split('\n  publish-beta2-image:')[0];
    assert.match(publishing,/id: published/);
    assert.match(publishing,/gh release create .*?\n[\s\S]*git rev-parse HEAD[\s\S]*sha256sum dist\/gotavern-linux-amd64\.tar\.gz/);
    const on = docker.split('\npermissions:')[0];
    assert.match(on.split('  workflow_call:\n')[1].split('  workflow_dispatch:')[0],/beta2_after_release:/);
    assert.doesNotMatch(on.split('  workflow_dispatch:\n')[1],/beta2_after_release|beta2_commit|beta2_linux_digest/);
    const steps = docker.split(/(?=^      - name: )/m);
    const verify = steps.find(s=>s.includes('id: beta2_release'));
    const decide = steps.find(s=>s.includes('id: publishable'));
    assert.ok(steps.indexOf(verify)<steps.indexOf(decide));
    assert.match(verify,/if: inputs\.beta2_after_release/);
    assert.match(verify,/set -euo pipefail\s+bash scripts\/release-governance\/check-beta2-docker-release\.sh\s+echo 'verified=true' >> "\$GITHUB_OUTPUT"/);
    assert.ok(decide.includes("BETA2_HANDOFF_VERIFIED: ${{ steps.beta2_release.outputs.verified || 'false' }}"));
    const writes = steps.filter(s=>/^          .*docker (?:login|push) /m.test(s)||/run: .*docker login /m.test(s));
    assert.equal(writes.length,2);
    for (const s of writes) assert.match(s,/if: steps\.publishable\.outputs\.publish == 'true'/);
});

test('Beta 2 Docker gate requires the promoted release at latest, the staged archive and the live tag', {skip:process.platform !== 'linux'}, async t => {
    const fs=await import('node:fs'), {tmpdir}=await import('node:os'), {spawnSync}=await import('node:child_process');
    const dir=fs.mkdtempSync(path.join(tmpdir(),'gotavern-beta2-image-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const sha=spawnSync('git',['rev-parse','HEAD'],{cwd:ROOT,encoding:'utf8'}).stdout.trim();assert.match(sha,/^[a-f0-9]{40}$/);
    const tag='v0.1.0-beta.2', digest='sha256:'+'b'.repeat(64), anno='e'.repeat(40), other='d'.repeat(40);
    const asset={name:'gotavern-linux-amd64.tar.gz',state:'uploaded',digest};
    const beta={tag_name:tag,draft:false,prerelease:false,published_at:'2026-01-01T00:00:00Z',assets:[asset]};
    const direct={ref:'refs/tags/'+tag,object:{type:'commit',sha}},annotated={...direct,object:{type:'tag',sha:anno}},deref={sha:anno,object:direct.object};
    fs.writeFileSync(path.join(dir,'gh'),`#!/bin/sh
set -eu
test "$1" = api; test "$#" = 2
case "$2" in
 repos/test/project/releases/latest) cat "$FAKES/latest" ;;
 repos/test/project/releases/tags/v0.1.0-beta.2) cat "$FAKES/beta" ;;
 repos/test/project/git/ref/tags/v0.1.0-beta.2) cat "$FAKES/ref" ;;
 repos/test/project/git/tags/${anno}) cat "$FAKES/annotated" ;;
 *) exit 1 ;;
esac
`,{mode:0o755});
    for(const [label,ok,release,ref=direct,object=deref,override={},latestTag=tag] of [
        ['published lightweight tag',true,beta],['published annotated tag',true,beta,annotated],
        ['stale stable pointer',false,beta,direct,deref,{},'v0.1.0-alpha.20'],
        ['empty latest',false,beta,direct,deref,{},''],
        ['release read failure',false,null],['wrong beta tag',false,{...beta,tag_name:'v1.0.0'}],
        ['draft',false,{...beta,draft:true}],['prerelease',false,{...beta,prerelease:true}],
        ['not published',false,{...beta,published_at:null}],
        ['missing archive',false,{...beta,assets:[]}],['ambiguous archive',false,{...beta,assets:[asset,asset]}],
        ['not uploaded',false,{...beta,assets:[{...asset,state:'open'}]}],
        ['wrong archive',false,{...beta,assets:[{...asset,digest:'sha256:'+'c'.repeat(64)}]}],
        ['wrong git ref',false,beta,{...direct,ref:'refs/tags/other'}],
        ['moved tag',false,beta,{...direct,object:{type:'commit',sha:other}}],
        ['moved annotated tag',false,beta,annotated,{sha:anno,object:{type:'commit',sha:other}}],
        ['substituted annotation',false,beta,annotated,{...deref,sha:other}],
        ['wrong checkout',false,beta,direct,deref,{RELEASE_COMMIT:other}],
        ['manual tag',false,beta,direct,deref,{GITHUB_EVENT_NAME:'workflow_dispatch'}],
        ['branch push',false,beta,direct,deref,{GITHUB_REF_TYPE:'branch'}],
        ['missing digest',false,beta,direct,deref,{RELEASE_LINUX_DIGEST:''}],
    ]) {
        fs.writeFileSync(path.join(dir,'latest'),JSON.stringify({tag_name:latestTag,draft:false,prerelease:false}));
        if(release==null)fs.rmSync(path.join(dir,'beta'),{force:true});
        else fs.writeFileSync(path.join(dir,'beta'),JSON.stringify(release));
        fs.writeFileSync(path.join(dir,'ref'),JSON.stringify(ref));fs.writeFileSync(path.join(dir,'annotated'),JSON.stringify(object));
        const r=spawnSync('bash',[path.join(ROOT,'scripts/release-governance/check-beta2-docker-release.sh')],{cwd:ROOT,encoding:'utf8',env:{
            PATH:dir+':'+process.env.PATH,FAKES:dir,GITHUB_REPOSITORY:'test/project',GITHUB_REF_TYPE:'tag',GITHUB_REF_NAME:tag,
            GITHUB_EVENT_NAME:'push',RELEASE_COMMIT:sha,RELEASE_LINUX_DIGEST:digest,...override}});
        assert.equal(r.status===0,ok,label+': '+r.stderr);
    }
});
