import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {makeScopedReceipt, releaseScopedNames} from '../../tools/oracle/release-scoped-replay.mjs';

const candidate = 'a'.repeat(40);
const pin = {version: '1.19.1', commit:'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const expected = releaseScopedNames.map(name => {
    const fixture = pin.version + '/' + name + '.json';
    return {fixture, sha256:createHash('sha256').update(readFileSync(new URL(fixture, import.meta.url))).digest('hex')};
});
const measured = expected.map(row => ({version:pin.version, upstream:pin.commit, ...row}));

test('accept exactly all seven ordinary active fixtures and never claim a full release', () => {
    const r = makeScopedReceipt(candidate, pin, expected, measured);
    assert.equal(r.headSha,candidate);
    assert.equal(r.verifiedFixtureCount,7);
    assert.equal(r.claimsFullRelease,false);
    assert.deepEqual(r.fixtures,measured);
});
test('wrong candidate syntax, historical/mixed pin and incomplete, repeated or substituted evidence are refused', () => {
    assert.throws(() => makeScopedReceipt('a'.repeat(7), pin, expected, measured), /full candidate/);
    assert.throws(() => makeScopedReceipt(candidate, {...pin,commit:'b'.repeat(40)}, expected, measured), /exact active/);
    assert.throws(() => makeScopedReceipt(candidate, pin, expected.slice(1), measured), /fixed release selection/);
    assert.throws(() => makeScopedReceipt(candidate, pin, expected, measured.slice(1)), /count mismatch/);
    for (const wrong of [measured[1], {...measured[0],upstream:'b'.repeat(40)}, {...measured[0],sha256:'c'.repeat(64)}]) {
        assert.throws(() => makeScopedReceipt(candidate, pin, expected, [wrong, ...measured.slice(1)]), /differs/);
    }
});
test('the manual bounded producer is wired separately from the required full selector', () => {
    const file = readFileSync(new URL('../../.github/workflows/ci.yml',import.meta.url),'utf8');
    const job = file.split('\n  scoped-oracle-replay:\n')[1]?.split('\n  offline-browser-shell:')[0];
    assert.match(job,/github\.event_name == 'workflow_dispatch'/);
    assert.match(job,/node tools\/oracle\/release-scoped-replay\.mjs \.reference\/SillyTavern "\$GITHUB_SHA"/);
    assert.match(job,/name: active-scoped-oracle-replay/);
    assert.doesNotMatch(job,/inputs\.probes|build-generated-lib|whole-session/);
    const policy = JSON.parse(readFileSync(new URL('../../docs/release-manifest.json',import.meta.url)));
    const ci = policy.requiredGates.find(x => x.workflow === 'GoTavern CI');
    assert(ci.requiredJobs.includes('oracle') && ci.requiredJobs.includes('scoped-oracle-replay'));
    assert.deepEqual(ci.requiredSelection.titleIncludes,['probes=full']);
});
