// Build a receipt for a fixed, ordinary, active-stock subset. This lane can
// never substitute for the separate full oracle or any other release gate.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {readUpstreamPin} from '../lib/upstream-pin.mjs';
import {plan, run} from './profile-runner.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const active = Object.freeze({version: '1.19.1', commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17'});
export const releaseScopedNames = Object.freeze([
    'commandline-paths',
    'settings-get',
    'settings-save',
    'settings-snapshots-ordinary',
    'image-metadata-set-thumbnails',
    'custom-404',
    'heartbeat',
]);

export function makeScopedReceipt(candidate, pin, expected, recorded) {
    assert.match(candidate, /^[0-9a-f]{40}$/, 'expected a full candidate SHA');
    assert.deepEqual(pin, active, 'this scoped set is validated only on the exact active stock pin');
    const fixtures = plan(pin.version, releaseScopedNames).map(row => row.file);
    assert.deepEqual(expected.map(x => x.fixture), fixtures, 'scope does not match the fixed release selection');
    assert.equal(recorded.length, fixtures.length, 'scoped capture count mismatch');
    for (const [i, row] of recorded.entries()) {
        const {fixture, sha256} = expected[i];
        assert.match(sha256, /^[0-9a-f]{64}$/, 'expected a full fixture digest');
        assert.deepEqual(row, {version:pin.version, upstream:pin.commit, fixture, sha256}, 'scoped capture differs from the pinned fixture');
    }
    return {
        schemaVersion: 1,
        kind: 'active-scoped-oracle-replay',
        headSha: candidate,
        pinnedSha: pin.commit,
        upstreamVersion: pin.version,
        verifiedFixtureCount: fixtures.length,
        fixtures: recorded,
        scope: 'ordinary active-stock subset',
        claimsFullRelease: false,
    };
}

export function writeScopedReceipt(checkout, candidate, output) {
    assert(checkout && output, 'usage: STOCK_CHECKOUT CANDIDATE_SHA NEW_RECEIPT');
    assert.match(candidate, /^[0-9a-f]{40}$/, 'expected a full candidate SHA');
    const git = (...args) => execFileSync('git', args, {cwd:root,encoding:'utf8'}).trim();
    assert.equal(git('rev-parse', 'HEAD'), candidate, 'scoped replay must run on its own candidate');
    assert.equal(git('status', '--porcelain', '--untracked-files=no'), '', 'tracked candidate tree differs');
    const pin = readUpstreamPin(root);
    assert.deepEqual(pin, active, 'no scoped set has been validated for this pin');
    const expected = plan(pin.version, releaseScopedNames).map(({file}) => ({
        fixture:file,
        sha256:createHash('sha256').update(readFileSync(path.join(root, 'tests/oracle', file))).digest('hex'),
    }));
    const recorded = run(pin.version, checkout, releaseScopedNames);
    assert.equal(git('status', '--porcelain', '--untracked-files=no'), '', 'a scoped recorder changed tracked candidate files');
    const receipt = makeScopedReceipt(candidate, pin, expected, recorded);
    writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', {flag:'wx'});
    return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    const [checkout, candidate, output, ...extra] = process.argv.slice(2);
    assert.equal(extra.length, 0, 'the scoped release lane does not accept an editable selection');
    console.log(JSON.stringify(writeScopedReceipt(checkout, candidate, output)));
}
