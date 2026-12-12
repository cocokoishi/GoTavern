#!/usr/bin/env node
// The gate on the compatibility matrix: it may not claim what this tree cannot show.
//
// AGENTS.md 7, 36 and 40 all fail the same way here: a document says a capability works, no gate
// contradicts it because no gate reads the document, and the first contradiction arrives as a user-visible
// defect. So the matrix is data, and this file is the thing that reads it. Every citation must resolve:
//
//   * a path must exist (file or directory) -- a row may not cite an oracle fixture that was never
//     recorded or a Go package that does not exist;
//   * a test name must be a real `func Test...` in a `*_test.go`, or a real harness file -- a row may not
//     cite a test as evidence for a behaviour no test asserts (the "phantom test" that reads as proof);
//   * a CI citation must name a workflow that exists AND a job in it -- a row may not cite a gate that
//     would never run;
//   * a PASS row may not carry an evidence gap, and a NOT_APPLICABLE row may not be a euphemism for
//     unwritten work;
//   * the committed Markdown must equal what the generator produces, byte for byte, so the human view
//     cannot drift ahead of the data (AGENTS.md 36).
//
// Teeth are demonstrated in the commit that introduced this file: a phantom test name, a phantom path, a
// PASS row with a gap, and a stale Markdown each turn it red with the row named.
//
// Usage: node tools/compat-matrix/check.mjs [--quiet]

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { loadMatrix, render, computeDerived, goTestFunctions, repoRoot, markdownPath } from './render.mjs';
import { auditLedger } from './active-ledger.mjs';
import { checkSurfaceCoverage } from './surface-coverage.mjs';
import { buildReport as buildConfigParityReport, render as renderConfigParity } from '../generate-config-parity.mjs';

const STATUSES = new Set(['PASS', 'PARTIAL', 'FAIL', 'NOT_APPLICABLE']);
const EVIDENCE_SLOTS = ['oracleFixtures', 'upstreamAssets', 'implementation', 'tests', 'browserArtifacts', 'ci'];

const failures = [];
const fail = (where, message) => failures.push(`${where}: ${message}`);

// ---------------------------------------------------------------------------------------------
// A test name is real when some TRACKED *_test.go declares it. The enumeration lives in `render.mjs`
// (`goTestFunctions`) so this gate and the count it validates cannot answer "is this a declared test?"
// from two different walks -- which they did until 2026-10-29: the generator skipped `upstream/` and this
// file did not, so a citation of `TestPinnedAssetManifests` resolved here and counted as uncited there.
// `TestMain` is not a test and is excluded by the shared definition.
// ---------------------------------------------------------------------------------------------
const tests = goTestFunctions().names;

// `ci.yml#job` -- the workflow must exist and the job must be declared in it.
function resolveCi(jobReference) {
    const [workflow, job] = jobReference.split('#');
    if (!workflow || !job) return `"${jobReference}" is not in the form <workflow>.yml#<job>`;
    const workflowPath = path.join(repoRoot, '.github', 'workflows', workflow);
    if (!existsSync(workflowPath)) return `workflow ${workflow} does not exist`;
    const source = readFileSync(workflowPath, 'utf8');
    const declared = new RegExp(`^ {2}${job.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\s*$`, 'm').test(source);
    if (!declared) return `workflow ${workflow} declares no job named "${job}"`;
    return null;
}

// A committed Node harness can be a row's gate when the surface is browser-only. This extends the
// CITATION VOCABULARY, not the evidence standard: the same three facts a Go citation must satisfy are
// required -- (a) the gate exists in this tree, (b) the row lists it among its own evidence.tests, and
// (c) a workflow named by the row's evidence.ci EXECUTES it -- and each failure names the condition that
// broke. It exists because a browser-only row (one page lineage, a restarted process, a Node comparator
// with 39 guards and a named-mutation self-test) has no honest Go citation; before this, such a row could
// only be PASS by citing a Go test that does not guard its claim, which is the phantom evidence this
// checker exists to refuse. The status rules, the PASS-needs-no-gap rule and every evidence standard are
// untouched.
function resolveHarnessGate(relativePath, row) {
    if (!existsSync(path.join(repoRoot, relativePath))) {
        return `wouldGoRedIfWrong cites ${relativePath}, which does not exist in this tree`;
    }
    if (!(row.evidence.tests ?? []).includes(relativePath)) {
        return `wouldGoRedIfWrong cites ${relativePath}, which is not listed in this row's own evidence.tests`;
    }
    const escaped = relativePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const executed = new RegExp(`(?:^|[\\s;&|(])(?:node|npx|bash|sh)\\s+[^\\n]*${escaped}(?=$|[\\s\\\\;|)&])`);
    for (const reference of row.evidence.ci ?? []) {
        const [workflow] = String(reference).split('#');
        const workflowPath = path.join(repoRoot, '.github', 'workflows', workflow);
        if (!existsSync(workflowPath)) continue;
        if (executed.test(readFileSync(workflowPath, 'utf8'))) return null;
    }
    return `wouldGoRedIfWrong cites ${relativePath}, but no workflow named by this row's evidence.ci executes it`;
}

const matrix = loadMatrix();

if (matrix.schemaVersion !== 1) fail('meta', `schemaVersion is ${matrix.schemaVersion}, expected 1`);

// The 1.19.0 declaration matrix remains sealed (except live counters). Verify the
// exact active stock, its registered captures and the separate 1.19.1 receipt ledger.
// Neither historical PASS rows nor old preview receipts authorize this release.
auditLedger();

const seenIds = new Set();
for (const row of matrix.rows) {
    const where = `row "${row.id ?? '(missing id)'}"`;
    if (!row.id) fail('row', 'a row has no id');
    if (seenIds.has(row.id)) fail(where, 'duplicate row id');
    seenIds.add(row.id);
    if (!row.area) fail(where, 'no area');
    if (!STATUSES.has(row.status)) fail(where, `status ${JSON.stringify(row.status)} is not one of ${[...STATUSES].join(', ')}`);
    if (!Array.isArray(row.evidenceGap)) fail(where, 'evidenceGap must be an array (empty when there is no gap)');
    if (!row.evidence || typeof row.evidence !== 'object') {
        fail(where, 'no evidence object');
        continue;
    }
    for (const slot of EVIDENCE_SLOTS) {
        const value = row.evidence[slot];
        if (value === undefined) fail(where, `evidence.${slot} is missing (use [] when there is none, so "none" is stated rather than implied)`);
        if (value !== undefined && !Array.isArray(value)) fail(where, `evidence.${slot} must be an array`);
    }

    // PATHS. A citation that does not resolve is a phantom: it reads as evidence and is not.
    for (const slot of ['oracleFixtures', 'upstreamAssets', 'implementation', 'browserArtifacts']) {
        for (const citation of row.evidence[slot] ?? []) {
            if (!existsSync(path.join(repoRoot, citation))) fail(where, `evidence.${slot} cites ${citation}, which does not exist in this tree`);
        }
    }

    // TESTS. A name is real only if it resolves to a declared Go test or an existing harness file.
    for (const citation of row.evidence.tests ?? []) {
        if (citation.endsWith('.mjs')) {
            if (!existsSync(path.join(repoRoot, citation))) fail(where, `evidence.tests cites harness file ${citation}, which does not exist`);
            continue;
        }
        if (!tests.has(citation)) fail(where, `evidence.tests cites ${citation}, which is not a declared Go test in this tree`);
    }

    // CI. A gate that never runs is not a gate.
    for (const citation of row.evidence.ci ?? []) {
        const problem = resolveCi(citation);
        if (problem) fail(where, `evidence.ci: ${problem}`);
    }

    // A PASS row with a gap is the exact shape of the three shipped P0s.
    if (row.status === 'PASS' && (row.evidenceGap?.length ?? 0) > 0) {
        fail(where, 'status PASS but evidenceGap is not empty: missing evidence may never be reported as PASS');
    }
    if (row.status === 'PASS') {
        for (const slot of ['oracleFixtures', 'implementation', 'tests', 'ci']) {
            if ((row.evidence[slot] ?? []).length === 0) fail(where, `status PASS but evidence.${slot} is empty`);
        }
    }
    // NOT_APPLICABLE is a decided exclusion, and an exclusion still needs a reason and no gap.
    if (row.status === 'NOT_APPLICABLE') {
        if ((row.evidenceGap?.length ?? 0) > 0) fail(where, 'NOT_APPLICABLE carries an evidence gap, which means work is missing rather than excluded');
        if (!row.notes || row.notes.length < 40) fail(where, 'NOT_APPLICABLE must name the decision and its source in notes');
    }
    // Every non-PASS, non-excluded row states what is missing, because "PARTIAL" alone is a feeling.
    if (row.status === 'PARTIAL' && (row.evidenceGap?.length ?? 0) === 0) {
        fail(where, 'status PARTIAL but evidenceGap is empty: name what is missing');
    }
    if (row.status === 'FAIL' && (row.evidenceGap?.length ?? 0) === 0) {
        fail(where, 'status FAIL but evidenceGap is empty: a FAIL row is a finding, so it must say what the evidence does not cover');
    }
    for (const blocked of row.blockedBy ?? []) {
        if (!matrix.rows.some(candidate => candidate.id === blocked)) fail(where, `blockedBy names "${blocked}", which is not a row id`);
    }
}

// The session inventory: every step either cites a probe that exists, or says why it does not exist.
for (const step of matrix.session?.steps ?? []) {
    const where = `session step "${step.step}"`;
    if (!step.userAction) fail(where, 'no userAction');
    if (step.probe) {
        if (!existsSync(path.join(repoRoot, step.probe))) fail(where, `cites probe ${step.probe}, which does not exist`);
        if (typeof step.comparesBothLegs !== 'boolean') fail(where, 'comparesBothLegs must be stated as a boolean');
    } else if (!step.notImplemented) {
        fail(where, 'has no probe and does not say why (notImplemented)');
    }
    if (step.browserArtifact && !existsSync(path.join(repoRoot, step.browserArtifact))) {
        fail(where, `cites browser artefact ${step.browserArtifact}, which does not exist`);
    }
}
if (matrix.session?.steps?.length && matrix.session.sharedFixture === true) {
    // If this ever becomes true, the whole-session row must be re-derived rather than left as FAIL.
    const sessionRow = matrix.rows.find(row => row.id === 'whole-session-e2e');
    if (sessionRow && sessionRow.status === 'FAIL') fail('session', 'sharedFixture is true but the whole-session-e2e row still says FAIL');
}

// The gaps table is what a reader acts on, so it must point at real rows and be ranked without holes.
const ranks = (matrix.gaps ?? []).map(gap => gap.rank).sort((a, b) => a - b);
ranks.forEach((rank, index) => {
    if (rank !== index + 1) fail('gaps', `ranks are not 1..N without holes (found ${ranks.join(',')})`);
});
for (const gap of matrix.gaps ?? []) {
    if (!matrix.rows.some(row => row.id === gap.row)) fail(`gap #${gap.rank}`, `names row "${gap.row}", which is not a row id`);
    if (!gap.evidence) fail(`gap #${gap.rank}`, 'no evidence line (a gap without an evidence line is an opinion)');
    if (!gap.wouldStopARealUser) fail(`gap #${gap.rank}`, 'does not answer "would this stop a real user"');
}

// EVERY ROW NAMES WHAT WOULD GO RED IF IT WERE WRONG. A row whose verdict no test can contradict is a
// document, not a gate (AGENTS.md 31: every bug reproduced before it is fixed; 32: a test that cannot fail
// is worse than no test). A FAIL row names the gate that does not exist yet instead. A committed Node
// harness can be cited when the row's surface is browser-only; `resolveHarnessGate` requires existence,
// same-row evidence and a cited workflow that actually executes it (see its comment).
for (const row of matrix.rows) {
    const where = `row "${row.id}"`;
    const claim = row.wouldGoRedIfWrong;
    if (!claim || typeof claim !== 'object') {
        fail(where, 'no wouldGoRedIfWrong: name the test that fails when this row is wrong');
        continue;
    }
    if (claim.test === null) {
        if (row.status !== 'FAIL') fail(where, 'wouldGoRedIfWrong.test is null, which is only allowed for a FAIL row that names its absent gate');
        if (!claim.explanation || claim.explanation.length < 80) fail(where, 'a null wouldGoRedIfWrong needs an explanation naming the absent gate and what it must assert');
    } else if (typeof claim.test === 'string' && claim.test.endsWith('.mjs')) {
        const problem = resolveHarnessGate(claim.test, row);
        if (problem) fail(where, problem);
    } else if (!tests.has(claim.test)) {
        fail(where, `wouldGoRedIfWrong cites ${JSON.stringify(claim.test)}, which is not a declared Go test in this tree`);
    } else if (!(row.evidence.tests ?? []).includes(claim.test)) {
        fail(where, `wouldGoRedIfWrong cites ${claim.test}, which is not among this row's own evidence.tests`);
    }
}

// A FAIL ROW OWNS ITS GATE AS DATA. Naming the owning lane and the assertion that must land keeps a FAIL row
// from decaying into "in progress": the row can only be promoted by supplying that gate, and this refuses a
// FAIL row that names neither an owner nor what the gate must assert.
for (const row of matrix.rows) {
    if (row.status !== 'FAIL') continue;
    const where = `row "${row.id}"`;
    if (!row.absentGate) {
        fail(where, 'status FAIL but no absentGate: name the owning lane and the assertion that must land');
        continue;
    }
    if (!row.absentGate.owner) fail(where, 'absentGate.owner is empty: say which lane owns the gate');
    if (!row.absentGate.mustAssert || row.absentGate.mustAssert.length < 60) {
        fail(where, 'absentGate.mustAssert is empty or too short to be a requirement');
    }
}

// THE DERIVED COUNTS ARE RECOUNTED HERE. The generator writes them; this recomputes them from the tree, so a
// deleted fixture, a renamed test or a removed CI job fails until the matrix is regenerated. A number typed
// into a document is what this check exists to make impossible.
const derived = computeDerived(matrix);
if (!matrix.derived) {
    fail('derived', 'the matrix carries no derived counts; run node tools/compat-matrix/render.mjs --emit');
} else if (JSON.stringify(matrix.derived) !== JSON.stringify(derived)) {
    const keys = Object.keys(derived);
    const drifted = keys.filter(key => JSON.stringify(matrix.derived[key]) !== JSON.stringify(derived[key]));
    fail('derived', `counts disagree with a recount of this tree (${drifted.join(', ')}): committed ${JSON.stringify(matrix.derived)} vs measured ${JSON.stringify(derived)}. Run node tools/compat-matrix/render.mjs --emit`);
}

// THE HUMAN VIEW MAY NOT DRIFT. Regenerated in memory: a mismatch means the document says something the
// data does not, which is AGENTS.md 36 in its most direct form.
const expected = render(matrix);
const committed = readFileSync(markdownPath, 'utf8');
if (expected !== committed) {
    const expectedLines = expected.split('\n');
    const committedLines = committed.split('\n');
    let first = 0;
    while (first < expectedLines.length && first < committedLines.length && expectedLines[first] === committedLines[first]) first++;
    fail('docs/compatibility-matrix.md', `differs from the generator output at line ${first + 1}: committed ${JSON.stringify(committedLines[first] ?? '(end)')} vs generated ${JSON.stringify(expectedLines[first] ?? '(end)')}. Run node tools/compat-matrix/render.mjs`);
}

// THE FRONTEND-DERIVED SURFACE INVENTORY (AGENTS.md 42/43/44). Separate from the capability rows because it
// answers a different question: not "how far is this capability" but "does every backend surface the pinned
// frontend builds, and every route this tree registers, have a classification, and does every reachable pinned
// route have a registration". A finding here is a missing or unclassified SURFACE, which is the shape of the
// two shipped P0s ("/thumbnail" and the three user-data mounts) that no capability row could see.
const surface = checkSurfaceCoverage(repoRoot);
for (const problem of surface.problems) fail('surface coverage', problem);

// CONFIGURATION PARITY (docs/config-parity.md) is generated for the same reason the matrix is: a document
// that classifies every pinned config key may not drift from its data, and its warned-key rows must agree
// with the honesty channel (internal/commandline/unimplemented_config.go) in BOTH directions. The generator
// itself fails on a cited Go test that does not exist, so a phantom test cannot make this check green.
const configParity = buildConfigParityReport();
for (const problem of configParity.problems) fail('config parity', problem);
const expectedConfigParity = `${renderConfigParity(configParity)}\n`;
if (readFileSync(path.join(repoRoot, 'docs', 'config-parity.md'), 'utf8').replaceAll('\r\n', '\n') !== expectedConfigParity) {
    fail('docs/config-parity.md', 'differs from the generator output. Run node tools/generate-config-parity.mjs --emit');
}

if (failures.length > 0) {
    process.stderr.write(`compatibility matrix: ${failures.length} problem(s)\n`);
    for (const failure of failures) process.stderr.write(`  - ${failure}\n`);
    process.exit(1);
}

if (!process.argv.includes('--quiet')) {
    const counts = {};
    for (const row of matrix.rows) counts[row.status] = (counts[row.status] || 0) + 1;
    const summary = ['PASS', 'PARTIAL', 'FAIL', 'NOT_APPLICABLE'].map(status => `${status} ${counts[status] || 0}`).join(' | ');
    process.stdout.write(`active 1.19.1 scoped ledger verified (not release evidence); historical 1.19.0 compatibility matrix: ${matrix.rows.length} rows (${summary}), ${(matrix.gaps ?? []).length} gaps, ${matrix.session?.steps?.length ?? 0} session steps — every citation resolves\n`);
    const surfaces = surface.report.classificationCounts;
    const aliases = surface.report.redirectAliasCounts;
    process.stdout.write(`surface coverage: ${surfaces.surfaces} frontend surface(s) (implemented ${surfaces.implemented}, intentionally-passthrough ${surfaces['intentionally-passthrough']}, not-applicable ${surfaces['not-applicable']}, unsupported-with-reason ${surfaces['unsupported-with-reason']}; 0 unknown), ${surface.report.goClassificationCounts.routes} Go registration(s), ${aliases.registered}/${aliases.aliases} redirect alias(es) registered, ${surface.report.missingReachablePinnedRoutes.length} recorded open missing route(s) — drift gate green\n`);
}
