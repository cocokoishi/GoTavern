// The release artifact summarizes two different measurements: six live
// browser legs and a separately installed roster. Counts alone prove neither.
import assert from 'node:assert/strict';
import { EXPECTED_SELECTED, loadLock } from '../../tests/browser/third-party-extensions.mjs';
import { activePin } from './active-pin.mjs';

const subjects = ['gotavern', 'pinned'];
const legs = subjects.flatMap(subject => ['drive', 'restart', 'handback'].map(phase => subject + '-' + phase));

export function verifyMediumInputs(verdict, extensions) {
    assert.equal(verdict.schemaVersion, 1, 'unknown medium verdict schema');
    assert.ok(Array.isArray(verdict.legReports), 'medium leg reports are missing');
    assert.equal(verdict.startedWith?.pinned, true, 'medium requires live pinned legs');
    assert.deepEqual(verdict.brokenGuards, [], 'medium driver reported broken guards');
    assert.deepEqual(verdict.legReports.map(leg => leg.subject + '-' + leg.phase).sort(), [...legs].sort(), 'incorrect medium leg set');
    for (const name of ['verify-corpus', 'compare', 'teeth']) {
        const steps = verdict.legs?.filter(step => step.name === name);
        assert.equal(steps?.length, 1, 'missing or duplicate medium step: ' + name);
        assert.equal(steps[0].exitCode, 0, 'failed medium step: ' + name);
    }
    for (const leg of verdict.legReports) {
        assert.ok(leg.skipped === undefined || leg.skipped === false, 'skipped medium leg');
        assert.equal(leg.exitCode, 0, 'failed medium leg');
        const report = 'legs/longlived-' + leg.phase + '-' + leg.subject + '.json';
        assert.equal(leg.report, report, 'missing or misattributed medium leg report');
        if (leg.phase === 'handback') {
            const result = verdict.handback?.[leg.subject];
            assert.equal(result?.path, report, 'wrong handback report');
            assert.equal(result.resumed, true, 'handback did not resume');
            assert.deepEqual(result.failedSteps, [], 'handback failed steps');
        }
    }
    assert.equal(extensions.schema, 'gotavern-longlived-pinned-extensions');
    assert.equal(extensions.schemaVersion, 1);
    const { lock, sha256 } = loadLock();
    assert.equal(extensions.lock?.sha256, sha256, 'wrong extension lock');
    const remaining = new Map(lock.selected.map(item => [item.name, item]));
    assert.ok(Array.isArray(extensions.extensions), 'missing installed extension roster');
    for (const row of extensions.extensions) {
        const expected = remaining.get(row.name);
        assert.ok(expected, 'duplicate or unknown extension: ' + row.name);
        remaining.delete(row.name);
        assert.equal(row.repo, expected.repo, 'wrong extension repository');
        assert.equal(row.commit, expected.commit, 'wrong extension pin');
        assert.equal(row.revision, expected.commit, 'wrong installed revision');
        assert.equal(row.manifestPresent, true, 'missing extension manifest');
        assert.match(row.manifestSha256, /^[a-f0-9]{64}$/, 'missing extension manifest hash');
    }
    assert.equal(remaining.size, 0, 'incomplete extension roster');
}

// Called both before writing the summary and after reading the Actions artifact.
// The compact summary must remain independently checkable without runner paths.
export function mediumEvidenceProblems(evidence) {
    const problems = [];
    if (evidence.pinnedVersion !== activePin.version) problems.push('medium pinnedVersion differs from the active version');
    if (evidence.corpus?.size !== 'medium') problems.push('wrong medium corpus size');
    if (evidence.comparator?.ok !== true || evidence.comparator?.verdict !== 'match') problems.push('medium comparator did not match');
    const roster = evidence.pinnedExtensions;
    if (roster?.count !== EXPECTED_SELECTED || roster?.expected !== EXPECTED_SELECTED || roster?.lockSha256 !== loadLock().sha256) {
        problems.push('medium extension count or lock mismatch');
    }
    const rows = evidence.legs;
    if (!Array.isArray(rows) || rows.length !== legs.length || !legs.every(name =>
        rows.some(row => row?.name === name && row.skipped === false && row.exitCode === 0))) {
        problems.push('medium requires exactly six successful legs: drive, restart and handback on both subjects');
    }
    return problems;
}
