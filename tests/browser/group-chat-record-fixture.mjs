// PACKAGE / FRESHNESS CHECK FOR THE COMMITTED GROUP-CHAT ORACLE FIXTURE.
//
// The committed fixture is the PINNED NODE observation of every group-chat scenario: the exact
// provider request bytes (method, raw target, body sha256, body length, raw body text) plus the
// page-side observations that are deterministic. It is recorded by running
// group-chat-probe.mjs against pinned Node, and the GoTavern leg is compared against it at run
// time -- the fixture never contains a GoTavern observation.
//
// HOST-DEPENDENT FIELDS ARE STRIPPED, NOT NORMALISED AWAY FROM THE COMPARISON: `dataRoot`, the
// ephemeral base URL and the page's own incidental HTTP failures are provenance, not evidence, and
// they differ on every run. Everything that IS evidence survives byte-for-byte, so a fresh
// re-record can be diffed against the committed file (the same discipline as the provider-wire
// oracle: a fixture that re-records byte-identically is the check that it describes behaviour
// rather than a moment).
//
// Usage:
//   node tests/browser/group-chat-record-fixture.mjs --write <fixture.json> --full <pinned leg> --restart <pinned leg>
//   node tests/browser/group-chat-record-fixture.mjs --check <fixture.json> --full <fresh pinned leg> --restart <fresh pinned leg>

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { readUpstreamPin } from '../../tools/lib/upstream-pin.mjs';

const BASELINE = Object.freeze({
    name: 'SillyTavern',
    ...readUpstreamPin(path.resolve(import.meta.dirname, '../..')),
});

function argumentValue(name, fallback = null) {
    const index = process.argv.indexOf(name);
    return index === -1 ? fallback : process.argv[index + 1];
}

// Verify the actual checkout identity BEFORE removing CI-dependent abbreviation
// and branch names. Relabelling an old recording as today's pin is never valid.
function matchesActiveVersion(version) {
    const revision = version?.gitRevision;
    return version?.pkgVersion === BASELINE.version && typeof revision === 'string'
        && /^[0-9a-f]{7,40}$/.test(revision) && BASELINE.commit.startsWith(revision);
}

function readLeg(filePath, label) {
    try {
        const leg = JSON.parse(readFileSync(path.resolve(filePath), 'utf8'));
        if (leg.subject !== 'pinned') throw new Error(`the ${label} leg is ${JSON.stringify(leg.subject)}, not the pinned oracle`);
        if (leg.phase !== label || leg.failure !== null || !Array.isArray(leg.cases) || leg.cases.length === 0
            || !Array.isArray(leg.pageErrors) || leg.pageErrors.length !== 0) {
            throw new Error('incomplete or failed pinned ' + label + ' capture');
        }
        if (!matchesActiveVersion(JSON.parse(leg.serverVersion))) throw new Error('pinned /version differs from active upstream');
        return leg;
    } catch (error) {
        const failure = new Error(`cannot read the ${label} pinned leg at ${filePath}: ${error.message}`);
        failure.harness = true;
        throw failure;
    }
}

// THE CHECKOUT'S IDENTITY IS NOT PINNED BEHAVIOUR. `/version` answers with the *checkout's* derived
// fields: `gitRevision` is the short hash as this clone abbreviates it (`06bde939f` here, `06bde93` on
// a CI clone that fetched the commit by SHA) and `gitBranch` is whatever ref was checked out (`release`
// on the oracle mirror, `HEAD` on a detached CI fetch). Neither is a property of SillyTavern 1.19.0 at
// its historical revision, and comparing them made the committed fixture fail its own
// freshness check on the first Linux CI run (run 41270986544: `gitRevision: "06bde939f" != "06bde93"`,
// `gitBranch: "release" != "HEAD"`). They are removed here, by name, instead of being tolerated by a
// looser comparison: `agent` (build identity), `pkgVersion`, `commitDate` and `isLatest` stay in the
// record and are still compared byte-for-byte.
function normaliseServerVersion(raw) {
    if (typeof raw !== 'string' || raw.trim() === '') return raw ?? null;
    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return raw; // unparseable: the raw value is the observation, and a difference must stay visible
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return raw;
    const { gitRevision, gitBranch, ...pinned } = parsed;
    return JSON.stringify(pinned);
}

function normalise(leg) {
    // `setup.rosterAttempts` is a HARNESS diagnostic (how many times the bounded roster re-ask was
    // needed on this host) and is not evidence about pinned behaviour; a run that needed one retry
    // and one that needed none describe the same oracle. It is stripped so the freshness check can
    // be byte-comparison rather than a tolerance.
    const setup = leg.setup ? { ...leg.setup } : null;
    if (setup) delete setup.rosterAttempts;
    return {
        subject: 'pinned',
        phase: leg.phase,
        prngSeed: leg.prngSeed ?? null,
        seedDigest: leg.seedDigest ?? null,
        serverVersion: normaliseServerVersion(leg.serverVersion ?? null),
        tokenizerRoot: leg.tokenizerRoot ?? null,
        setup,
        cases: (leg.cases ?? []).map(entry => ({
            name: entry.name,
            groupId: entry.groupId,
            notes: entry.notes,
            steps: (entry.steps ?? []).map(step => step),
            requests: (entry.requests ?? []).map(record => ({
                method: record.method,
                target: record.target,
                batch: record.batch,
                bodySha256: record.bodySha256,
                bodyLength: record.bodyLength,
                bodyText: record.bodyText,
            })),
        })),
    };
}

function buildFixture(fullLeg, restartLeg) {
    if (!/^[0-9a-f]{64}$/.test(fullLeg.seedDigest) || fullLeg.seedDigest !== restartLeg.seedDigest) {
        throw new Error('missing or inconsistent group chat seed digest');
    }
    return {
        schemaVersion: 1,
        question: 'What provider request does pinned Node send for each group-chat scenario?',
        baseline: BASELINE,
        recordedFrom: 'pinned Node via run-against-pinned.mjs + group-chat-probe.mjs',
        legs: {
            full: normalise(fullLeg),
            restart: normalise(restartLeg),
        },
    };
}

function describeDifference(left, right, prefix = '') {
    if (JSON.stringify(left) === JSON.stringify(right)) return null;
    if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
        return `${prefix || '(root)'}: ${JSON.stringify(left)?.slice(0, 120)} != ${JSON.stringify(right)?.slice(0, 120)}`;
    }
    if (Array.isArray(left) !== Array.isArray(right)) {
        return `${prefix}: array/non-array mismatch`;
    }
    if (Array.isArray(left)) {
        if (left.length !== right.length) return `${prefix}.length: ${left.length} != ${right.length}`;
        for (let index = 0; index < left.length; index++) {
            const found = describeDifference(left[index], right[index], `${prefix}[${index}]`);
            if (found) return found;
        }
        return null;
    }
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
        const found = describeDifference(left[key], right[key], prefix ? `${prefix}.${key}` : key);
        if (found) return found;
    }
    return null;
}

try {
    // --selftest proves the checkout-identity normalisation is both effective and narrow, with no
    // browser and no pinned boot: two `/version` bodies that differ only in the clone-derived fields
    // must compare equal, while a different pinned build identity must still compare different.
    if (process.argv.includes('--selftest')) {
        const base = { agent: 'SillyTavern:' + BASELINE.version + ':Cohee#1207', pkgVersion: BASELINE.version,
            gitRevision: BASELINE.commit.slice(0, 9), gitBranch: 'release', commitDate: 'synthetic', isLatest: true };
        const onCi = { ...base, gitRevision: BASELINE.commit.slice(0, 7), gitBranch: 'HEAD' };
        const differentBuild = { ...base, agent: base.agent + '-different' };
        const failures = [];
        if (!matchesActiveVersion(base) || !matchesActiveVersion(onCi)) failures.push('refused correct checkout identity');
        for (const wrong of [{ pkgVersion: '0.0.0' }, { gitRevision: '' }, { gitRevision: BASELINE.commit.slice(0, 6) },
            { gitRevision: BASELINE.commit + '0' }, { gitRevision: '00000000' }]) {
            if (matchesActiveVersion({ ...base, ...wrong })) failures.push('accepted wrong /version: ' + JSON.stringify(wrong));
        }
        if (normaliseServerVersion(JSON.stringify(base)) !== normaliseServerVersion(JSON.stringify(onCi))) {
            failures.push('clone-derived gitRevision/gitBranch change the normalised /version');
        }
        if (normaliseServerVersion(JSON.stringify(base)) === normaliseServerVersion(JSON.stringify(differentBuild))) {
            failures.push('a DIFFERENT pinned build identity normalises equal');
        }
        if (normaliseServerVersion('not json') !== 'not json') {
            failures.push('an unparseable /version body was rewritten instead of preserved');
        }
        const verdict = failures.length === 0 ? 'normalisation-proven' : 'normalisation-broken';
        console.log(JSON.stringify({ schemaVersion: 1, verdict, failures }, null, 2));
        process.exit(failures.length === 0 ? 0 : 1);
    }
    const fullPath = argumentValue('--full');
    const restartPath = argumentValue('--restart');
    // --migrate rewrites an existing fixture's serverVersion fields through the SAME normaliser. It is
    // for a comparison-scope change, never for a behaviour change: the pinned observation itself is not
    // re-recorded here, and a fixture whose other fields differ from a fresh recording still fails.
    const migratePath = argumentValue('--migrate');
    if (migratePath) {
        const fixture = JSON.parse(readFileSync(path.resolve(migratePath), 'utf8'));
        for (const leg of Object.values(fixture.legs ?? {})) {
            if (leg && typeof leg === 'object' && 'serverVersion' in leg) {
                leg.serverVersion = normaliseServerVersion(leg.serverVersion);
            }
        }
        writeFileSync(path.resolve(migratePath), `${JSON.stringify(fixture, null, 2)}\n`);
        console.log(JSON.stringify({ migrated: path.resolve(migratePath) }));
        process.exit(0);
    }
    if (!fullPath || !restartPath) {
        throw Object.assign(new Error('--full and --restart pinned legs are required'), { harness: true });
    }
    const fresh = buildFixture(readLeg(fullPath, 'full'), readLeg(restartPath, 'restart'));
    const writePath = argumentValue('--write');
    const checkPath = argumentValue('--check');
    if (writePath) {
        writeFileSync(path.resolve(writePath), `${JSON.stringify(fresh, null, 2)}\n`);
        console.log(JSON.stringify({ wrote: path.resolve(writePath), cases: fresh.legs.full.cases.length + fresh.legs.restart.cases.length }));
    }
    if (checkPath) {
        const committed = JSON.parse(readFileSync(path.resolve(checkPath), 'utf8'));
        const difference = describeDifference(committed, fresh);
        if (difference) {
            console.error(JSON.stringify({ verdict: 'stale', firstDifference: difference }));
            console.error('The pinned oracle recorded a different observation than the committed fixture. Re-record ONLY if the pinned behaviour or the scenario legitimately changed, and say which in the commit message (AGENTS.md doctrine 9).');
            process.exit(1);
        }
        console.log(JSON.stringify({ verdict: 'fresh', cases: fresh.legs.full.cases.length + fresh.legs.restart.cases.length }));
    }
    if (!writePath && !checkPath) {
        throw Object.assign(new Error('either --write or --check is required'), { harness: true });
    }
} catch (error) {
    console.error(`GROUP-CHAT FIXTURE TOOL FAILED: ${error.message}`);
    process.exit(2);
}
