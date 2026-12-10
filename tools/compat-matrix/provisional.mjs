// Capture inventory only: never use its successful exit to authorize a release.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkEvidence } from '../oracle/evidence-profiles.mjs';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
export const loadProfile = () => JSON.parse(readFileSync(path.join(here, 'provisional-1.19.1.json')));
const sealedHistory = '17c17672f18c50e1aa8238e55fb2986e72f638ba4f8a88fece571a7fde8398ca';

export function sealHistoricalClaims(history) {
    const matrix = JSON.parse(history);
    // Adding new tests and CI jobs changes these measured totals without
    // touching any historical capability claim or citation. Keep every other
    // field sealed. The strict matrix gate still re-derives all counters.
    for (const [object, field] of [
        [matrix.derived?.goTestFunctions, 'inTree'], [matrix.derived?.workflows, 'jobsInTree'], [matrix.derived?.workflows, 'inTree'],
    ]) {
        if (!Number.isSafeInteger(object?.[field]) || object[field] <= 0) throw Error('invalid historical matrix counter');
        delete object[field];
    }
    return createHash('sha256').update(JSON.stringify(matrix)).digest('hex');
}

export function inspect(profile = loadProfile()) {
    const pin = readUpstreamPin(root);
    const registry = checkEvidence(root);
    if (registry.errors.length) throw new Error('invalid registered evidence: ' + JSON.stringify(registry.errors));
    if (profile.baseline.version !== pin.version || profile.baseline.commit !== pin.commit ||
        pin.version !== registry.version || pin.commit !== registry.upstream) throw new Error('active pin/capture registry mismatch');
    const history = readFileSync(path.join(root, 'docs/compatibility-matrix.json'));
    if (sealHistoricalClaims(history) !== sealedHistory ||
        profile.historicalClaimsSHA256 !== sealedHistory) throw new Error('historical compatibility matrix claims changed');
    const remaining = new Set(JSON.parse(history).rows.map(r => r.id));
    const registered = new Set(registry.captures.map(c => c.name));
    const cited = new Set();
    let scoped = 0;
    for (const { id, status, captures } of profile.rows) {
        if (!remaining.delete(id)) throw new Error('unknown or duplicate capability: ' + id);
        if (!Array.isArray(captures) || status !== (captures.length ? 'SCOPED_CAPTURE' : 'UNVERIFIED')) {
            throw new Error('only scoped capture or unverified may be claimed: ' + id);
        }
        for (const name of captures) {
            if (!registered.has(name)) throw new Error('not registered for this exact pin: ' + name);
            cited.add(name);
        }
        if (captures.length) scoped++;
    }
    if (remaining.size) throw new Error('unaccounted capabilities: ' + [...remaining].join(', '));
    if (cited.size !== registered.size) throw new Error('unmapped scoped captures: ' + [...registered].filter(name => !cited.has(name)).join(', '));
    return { pin, capabilities: profile.rows.length, scoped, unverified: profile.rows.length - scoped, captures: cited.size, releaseReady: false };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length && args[0] !== '--require-release')) throw new Error('usage: provisional.mjs [--require-release]');
    const result = inspect();
    console.log(JSON.stringify(result));
    if (args.length) { console.error('Provisional observations are not release evidence. The full active matrix, actual release-candidate tests, and formal mixed workload remain separate gates.'); process.exitCode = 1; }
}
