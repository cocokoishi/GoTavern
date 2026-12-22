// Historical declarations name a past measurement. A fresh Author's Note
// must come from the judge output for this job and the active stock pin.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';
import { PINNED_BASELINE_COMMIT, pinnedBaselineProblems } from './coverage.mjs';

const active = readUpstreamPin(path.resolve(import.meta.dirname, '../..'));
const note = 'authors-note-comparison.json';
const archived = new Map([
    [note, 'e083540860e8fc764a8caea867bd9d010b3b8604aa868d899c8603a26ccf6116'],
    ['data-domain-comparison.json', '1e98b925ae112f05032ece7bdd373a7fddc84884f9f54e8207ce52f2e7990fc3'],
]);

export function comparisonPin(file, bytes, freshNote) {
    const fresh = file === note && freshNote !== undefined;
    const historical = !fresh && archived.has(file);
    const artifact = JSON.parse(bytes);
    const expected = historical ? PINNED_BASELINE_COMMIT : active.commit;
    const result = pinnedBaselineProblems(artifact, expected);
    if (historical && createHash('sha256').update(bytes).digest('hex') !== archived.get(file)) {
        result.problems.push('historical comparison bytes changed');
    }
    if (fresh) {
        if (!bytes.equals(freshNote)) result.problems.push('comparison differs from this run’s Q17 judge output');
        if (artifact.pinnedBaseline !== 'SillyTavern ' + active.version + ', commit ' + active.commit) {
            result.problems.push('fresh Q17 requires the exact active stock version and full commit');
        }
    }
    return { ...result, historical };
}
