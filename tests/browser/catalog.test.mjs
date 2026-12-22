// The browser catalogue's own contract, tested without a browser.
//
// Three things can go wrong with a source catalogue and none of them need a run to detect:
//
//   1. a catalogue ENTRY is incomplete -- no secret slot, no aiming mechanism, no capability row -- so a
//      drive built from it would reach the real provider or silently measure nothing;
//   2. an ARTEFACT names a source the catalogue does not have (or two sources claim one artefact), so a
//      committed comparison is checked against nothing, or against the wrong row;
//   3. the LEG-NAME patterns in tests/browser/.gitignore stop covering the names the harness actually
//      writes, so a re-record leaves 100-250 KB of untracked debris beside the gated artefact.
//
// Run: node --test tests/browser/catalog.test.mjs
// This file is also what the "show it RED" evidence in the PR body was produced with: add a bogus entry
// and the first subtest names it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runHooks } from '../../tools/browser-evidence/source-hooks.mjs';
import { SOURCES, validateCatalog, sourceForArtifact, PINNED_ROUTE, PEER_CIRCUIT } from './sources.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

test('the catalogue is valid', () => {
    assert.deepEqual(validateCatalog(), []);
});

test('the validator itself rejects an incomplete entry (a passing validator that cannot fail is decoration)', () => {
    // Every one of these is a real way a row can be wrong, and each must be named. The omissions are
    // built by DELETING the key, not by assigning undefined: `'key' in object` is true for an explicit
    // undefined, so a test written the other way would pass against a validator that checks nothing.
    const withoutKey = (object, key) => Object.fromEntries(Object.entries(object).filter(([name]) => name !== key));
    // A source that carries its peer NEITHER in custom_url nor in reverse_proxy: strip its seam and its
    // redirect and the only way either leg could reach the peer is the live provider.
    const seamOnly = SOURCES.find(entry => entry.probe.seams.length > 0 && !entry.probe.customUrl && !entry.probe.reverseProxy);
    assert.ok(seamOnly, 'expected a catalogued source aimed by seam and redirect alone');
    const cases = [
        [{ probe: withoutKey(SOURCES[0].probe, 'secretKey') }, 'probe.secretKey'],
        [{ probe: { ...seamOnly.probe, seams: [], redirectFrom: [] }, pinnedRoute: PINNED_ROUTE.DIRECT_LITERAL }, 'can reach the real provider'],
        [{ probe: { ...seamOnly.probe, seams: [], redirectFrom: [] }, pinnedRoute: PINNED_ROUTE.BODY_DERIVED }, 'can reach the real provider'],
        [{ capabilities: { ...SOURCES[0].capabilities, streaming: 'yes' } }, 'capabilities.streaming'],
        [{ evidence: { generation: null, streaming: null } }, 'no committed artefact'],
        [{ expectedBody: 'probe reply' }, 'expectation-shaped'],
        [{ driveSupported: false }, 'unproven reason'],
    ];
    for (const [patch, needle] of cases) {
        const problems = validateCatalog([{ ...SOURCES[0], ...patch }]);
        assert.ok(problems.length > 0, `a row with ${JSON.stringify(Object.keys(patch))} must be rejected`);
        assert.ok(problems.some(problem => problem.includes(needle)), `the rejection must name ${JSON.stringify(needle)}; got ${JSON.stringify(problems)}`);
    }
});

test('every catalogued source is complete enough to drive and to cite', () => {
    for (const source of SOURCES) {
        const where = `source ${source.id}`;
        // A SECRET SLOT: null is allowed (a keyless source), absent is not -- the probe writes the key
        // before the drive and an absent slot would throw at run time instead of here.
        assert.ok('secretKey' in source.probe, `${where}: no secret slot`);
        // AN AIMING MECHANISM on both legs, or the drive can reach the live network.
        const carriesPeer = source.probe.customUrl === true || source.probe.reverseProxy === true;
        if (carriesPeer) {
            assert.ok(source.pinnedRoute === PINNED_ROUTE.CUSTOM_URL || source.pinnedRoute === PINNED_ROUTE.REVERSE_PROXY,
                `${where}: carries the peer in the request, so its pinnedRoute must say so`);
        } else {
            assert.ok(source.probe.seams.length > 0, `${where}: no seam to aim the GoTavern leg`);
            assert.ok(source.probe.redirectFrom.length > 0, `${where}: no pinned origin to redirect`);
        }
        // A CAPABILITY ROW for every surface this lane records.
        for (const surface of ['generation', 'streaming', 'cancellation']) {
            assert.equal(typeof source.capabilities[surface], 'boolean', `${where}: capabilities.${surface} must be a boolean`);
        }
        // A GAP MUST BE STATED. A drivable surface with no artefact is a row nobody measured; it is
        // allowed, but only with the reason attached.
        const hasEvidence = Boolean(source.evidence.generation || source.evidence.streaming);
        if (!hasEvidence) {
            assert.equal(typeof source.unproven, 'string', `${where}: claims a drivable surface with no artefact and no reason`);
        }
        assert.equal(Object.values(PEER_CIRCUIT).includes(source.probe.peer.circuit), true, `${where}: unknown peer circuit`);
    }
});

test('every committed chat-completion artefact belongs to exactly one catalogued source', () => {
    const claimed = new Map();
    for (const source of SOURCES) {
        for (const surface of ['generation', 'streaming']) {
            const file = source.evidence?.[surface];
            if (!file) continue;
            assert.ok(existsSync(path.join(here, file)), `source ${source.id}: evidence.${surface} names ${file}, which is not in tests/browser`);
            assert.ok(!claimed.has(file), `${file} is claimed by both ${claimed.get(file)} and ${source.id}`);
            claimed.set(file, source.id);
            const back = sourceForArtifact(file);
            assert.equal(back?.source.id, source.id, `${file} does not map back to ${source.id}`);
            assert.equal(back?.surface, surface, `${file} maps back to the wrong surface`);
        }
    }
    // THE CONVERSE: an artefact that no row claims is an artefact no invariant runs against.
    const onDisk = readdirSync(here)
        .filter(name => /^generation-.*-comparison\.json$/.test(name) || /^streaming-.*-comparison\.json$/.test(name));
    for (const file of onDisk) {
        assert.ok(claimed.has(file), `${file} is committed but no catalogued source claims it -- add the row or delete the file`);
    }
});

// ---- .gitignore: the patterns must cover what the harness writes -------------------------------
// A minimal gitignore matcher: every pattern in this file is a basename glob (no `/`), which git
// matches at any depth, so a basename match is exactly git's behaviour here.
const globToRegExp = glob => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`);

const ignorePatterns = () => readFileSync(path.join(here, '.gitignore'), 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#') && !line.startsWith('!'))
    .map(pattern => pattern.replace(/\/$/, ''));

const isIgnored = fileName => ignorePatterns().some(pattern => pattern.endsWith('/')
    ? fileName.startsWith(pattern)
    : globToRegExp(pattern).test(fileName));

test('the ignore patterns cover every leg name the committed artefacts record', () => {
    // THE REAL NAMES, read out of the committed artefacts' own `captures`/`inputs` fields: these are
    // what the harness wrote, not what someone imagined it would write.
    const recorded = new Set();
    for (const file of readdirSync(here).filter(name => name.endsWith('-comparison.json'))) {
        const artifact = JSON.parse(readFileSync(path.join(here, file), 'utf8'));
        for (const holder of [artifact.captures, artifact.inputs]) {
            for (const value of Object.values(holder ?? {})) {
                if (typeof value === 'string') recorded.add(path.basename(value));
            }
        }
    }
    assert.ok(recorded.size >= 10, `expected the committed artefacts to name their legs; found ${recorded.size}`);
    for (const leg of recorded) {
        assert.ok(isIgnored(leg), `the harness wrote ${leg} and tests/browser/.gitignore does not ignore it`);
    }
    // AND THE NAMES A NEXT RUN WILL PLAUSIBLY USE, per source, which is the case the old exact-name
    // list failed: a leg named after its source.
    for (const source of SOURCES.filter(entry => entry.evidence?.generation)) {
        for (const name of [
            `gen-${source.id}.json`, `gen-${source.id}-gotavern.json`, `gen-${source.id}-pinned.json`,
            `stream-${source.id}-gotavern.json`, `stream-${source.id}-pinned.json`,
            `cancel-${source.id}-gotavern.json`, `nonstream-${source.id}-pinned.json`,
        ]) {
            assert.ok(isIgnored(name), `a per-source leg named ${name} would escape the ignore list`);
        }
    }
    // THE FRAMING SURFACE'S OWN LEG NAMES, from the workflow step that writes them: without these, a
    // stream run would leave six 150 KB legs beside the gated artefact -- exactly the failure this
    // check exists for, one surface over.
    for (const name of ['framing-stream-gotavern.json', 'framing-buffered-pinned.json', 'framing-abort-gotavern.json', 'framing-abort-pinned.json', 'redirect-framing-abort.json']) {
        assert.ok(isIgnored(name), ` would escape the ignore list`);
    }
    for (const name of ['startup-gotavern-3.json', 'data-domain-gotavern-3.json', 'dd3-g1.json', 'ext-lwb-B1-leg.json']) {
        assert.ok(isIgnored(name), `${name} would escape the ignore list`);
    }
    assert.ok(isIgnored('generation-probe-report.json'));
});

// THE 酒馆助手 VARIABLE LEGS, ASSERTED IN BOTH DIRECTIONS AND FOR THE NAMES THE WORKFLOW WILL ACTUALLY USE.
//
// Why this is its own test rather than two more names in the list above: the variable leg writes SIX legs from the
// helper mode (both subjects x on/off, plus both subjects restarted), and the committed artefacts are deliberately
// named OUTSIDE the ignored prefix (`helper-variables-comparison.json`, long form, versus `helper-vars-*.json`). A
// rename that put the artefact back under the prefix would leave it silently untracked -- a committed artefact that
// no longer exists in git is the exact failure the pattern design is meant to prevent -- so the negative direction is
// asserted here by name, not left to the generic `never swallow a committed artefact` loop above (which only sees
// files that are still on disk and still tracked).
test('the 酒馆助手 variable legs are ignored, and the artefact they produce is not', () => {
    for (const subject of ['gotavern', 'pinned']) {
        for (const suffix of ['on', 'off', 'on-restart', 'off-restart']) {
            const leg = `helper-vars-${subject}-${suffix}.json`;
            assert.ok(isIgnored(leg), `${leg} is a leg this lane writes and tests/browser/.gitignore does not ignore it`);
        }
    }
    // The one name that MUST stay tracked. It is not on disk yet in a checkout that has never recorded it, so this
    // asserts the PATTERN rather than the file: a future rename into the ignored prefix fails here.
    assert.equal(isIgnored('helper-variables-comparison.json'), false,
        'helper-variables-comparison.json is the committed artefact and must never be ignored');
    // And the prefix really is narrow: it must not swallow the other helper surfaces' artefacts.
    for (const other of ['helper-comparison.json', 'helper-generation-comparison.json']) {
        assert.equal(isIgnored(other), false, `${other} belongs to another surface and must not be ignored by this lane's pattern`);
    }
});

test('the ignore patterns never swallow a committed artefact', () => {
    const committed = readdirSync(here).filter(name => name.endsWith('-comparison.json'));
    assert.ok(committed.length >= 25, `expected the committed artefacts on disk; found ${committed.length}`);
    for (const file of committed) {
        assert.equal(isIgnored(file), false, `${file} is committed but tests/browser/.gitignore would ignore it`);
    }
});

// THE WORKFLOW FILE DECIDES WHETHER ANYTHING RUNS AT ALL, so it is checked here without a YAML library and
// without a runner. This exists because a commit shipped a workflow whose `run: |` body had one line at
// column 0 (a `git commit -m` message inside the script): the file stopped parsing, GitHub dropped every
// job, and the symptom was "CI never ran" rather than "the harness broke". Three ways that happens:
//
//   1. a block scalar whose body dedents to its key's indentation (the shipped defect);
//   2. a TAB in indentation, which YAML forbids and editors insert;
//   3. a file that is not UTF-8 -- PowerShell `>` writes UTF-16LE -- which GitHub reads as garbage.
test('the differential workflow is structurally sound (a file nobody can parse runs nobody)', () => {
    const workflowPath = path.join(repoRoot, '.github', 'workflows', 'browser-differential.yml');
    const bytes = readFileSync(workflowPath);
    // NO BOM, AND NOT UTF-16. The first byte is checked explicitly because a BOM decodes perfectly and
    // renders as nothing (AGENTS verification rule 12), and because PowerShell's `>` writes UTF-16LE --
    // which is how this repository once committed a workflow that YAML still parsed while git called it
    // binary. `---` is NOT required by GitHub, so this asserts the absence of the encodings rather than
    // the presence of a marker.
    assert.notDeepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'the workflow begins with a UTF-8 BOM');
    assert.notDeepEqual([...bytes.subarray(0, 2)], [0xff, 0xfe], 'the workflow begins with a UTF-16LE BOM');
    assert.notDeepEqual([...bytes.subarray(0, 2)], [0xfe, 0xff], 'the workflow begins with a UTF-16BE BOM');
    assert.notEqual(bytes[1], 0x00, 'the workflow looks UTF-16LE: its second byte is 0x00, so GitHub would read it as noise rather than as YAML');
    const text = bytes.toString('utf8');
    assert.equal(text.includes('\uFFFD'), false, 'the workflow is not valid UTF-8');
    const lines = text.split(/\r?\n/);

    const blocks = [];
    lines.forEach((line, index) => {
        const match = line.match(/^(\s*)(?:-\s+)?([A-Za-z0-9_.-]+):\s*[|>][-+]?\s*$/);
        if (match) blocks.push({ indent: match[1].length, key: match[2], line: index + 1 });
    });
    assert.ok(blocks.length >= 5, `expected the workflow's block scalars (run: |); found ${blocks.length}, so this check would be decoration`);

    for (const block of blocks) {
        let body = 0;
        for (let index = block.line; index < lines.length; index++) {
            const line = lines[index];
            if (line.trim() === '') continue;
            const indent = line.match(/^\s*/)[0].length;
            if (indent <= block.indent) break;
            body += 1;
            assert.equal(/^\s*\t/.test(line), false,
                `.github/workflows/browser-differential.yml:${index + 1}: a TAB in the indentation of the "${block.key}" block scalar opened at line ${block.line}; YAML forbids tabs for indentation`);
        }
        assert.ok(body > 0, `.github/workflows/browser-differential.yml:${block.line}: the "${block.key}" block scalar has no body, so it would satisfy the indentation check vacuously`);
    }

    assert.match(text, /^jobs:\s*$/m, 'the workflow has no top-level jobs: key');
    const jobNames = [...text.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)].map(match => match[1]);
    assert.ok(jobNames.length > 0, 'the workflow declares no jobs at all');
    for (const job of jobNames) {
        const body = text.slice(text.indexOf(`  ${job}:`));
        assert.match(body, /^ {4}runs-on:/m, `job ${job} has no "runs-on:"; the job would never start`);
    }
});

test('automatic checks validate committed declarations only; live modes require manual dispatch and matching pins', () => {
    const workflow = readFileSync(path.join(repoRoot, '.github', 'workflows', 'browser-differential.yml'), 'utf8');
    const jobs = workflow.split('\njobs:\n').at(-1);
    const position = [...jobs.matchAll(/^ {2}([\w-]+):\s*$/gm)];
    const blocks = Object.fromEntries(position.map((m, i) => [m[1], jobs.slice(m.index, position[i + 1]?.index)]));
    const catalogue = blocks['static-catalogue'];
    assert.match(catalogue, /github\.event_name != 'workflow_dispatch'/);
    assert.match(catalogue, /node tools\/verify-browser-comparisons\.mjs/);
    assert.doesNotMatch(catalogue, /checkout-pinned|playwright install|actions\/upload-artifact|run-against-pinned/);
    for (const name of ['differential', 'handback-stability']) {
        const block = blocks[name];
        assert.match(block, /github\.event_name == 'workflow_dispatch'/);
        const refuse = block.indexOf('Live browser qualification is not yet migrated');
        assert.ok(refuse > 0 && refuse < block.indexOf('uses: ./.github/actions/checkout-pinned'), name);
    }
    const modeHelperAfterFailure = blocks.differential.split('\n').filter(line => line.includes('!cancelled()') && line.includes('env.MODE_HELPER'));
    assert.equal(modeHelperAfterFailure.length, 4);
    assert.ok(modeHelperAfterFailure.every(line => line.includes("steps.live-ready.outcome == 'success'")));
});

test('Workers AI cannot lose a lookup, a typed account or a single request field in any drive', () => {
    const source = SOURCES.find(item => item.id === 'workers_ai');
    assert.ok(source && source.driveSupported !== false && !source.unproven);
    assert.ok(source.hooks.includes('workers-account-route'));
    const cases = [
        ['generation', ['generation']],
        ['streaming', ['streaming', 'cancellation', 'nonstream']],
    ];
    for (const [surface, modes] of cases) {
        const original = JSON.parse(readFileSync(path.join(here, source.evidence[surface])));
        const check = artifact => {
            const errors = [];
            runHooks({ fail: message => errors.push(message) }, source, artifact, surface);
            return errors;
        };
        assert.deepEqual(check(original), []);
        for (const mode of modes) {
            const refuse = (cause, change) => {
                const artifact = structuredClone(original);
                change(artifact.providerRoutes[mode]);
                assert.notDeepEqual(artifact, original, 'no-op mutation ' + cause);
                const errors = check(artifact);
                assert.ok(errors.some(error => error.includes(mode) && error.includes(cause)), errors.join('\n'));
            };
            refuse('missing account route', pair => { delete pair.pinned; });
            refuse('account control', pair => { pair.gotavern.control.setting = pair.gotavern.control.value.trim(); });
            refuse('model discovery', pair => { pair.gotavern.control.selected = 'peer-model-id'; });
            refuse('model query and one completion', pair => { pair.pinned.requests.shift(); });
            refuse('wrong model query', pair => {
                for (const leg of Object.values(pair)) leg.requests[0].path = leg.requests[0].path.replace('%2F', '/');
            });
            refuse('wrong generation request', pair => { pair.gotavern.requests[1].path = '/v1/chat/completions'; });
            refuse('generation bytes', pair => {
                for (const leg of Object.values(pair)) leg.requests[1].bodySha256 = '0'.repeat(64);
            });
            refuse('HTTP fields', pair => { pair.gotavern.requests[0].fields.push(['x-extra', 'unobserved']); });
            refuse('HTTP fields', pair => { pair.pinned.requests[1].fields[2][1] = 'sha256:' + '0'.repeat(64); });
            refuse('different account route observations', pair => { pair.pinned.requests[0].status = 400; });
            assert.deepEqual(check(original), []);
        }
    }
});
