// The formal sweep supplies the version and a separate read-only input root.
// Standalone historical invocations retain their original argv. Every recorder
// still checks out-of-process Git HEAD before it observes the server.
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const PINNED_VERSION = process.env.GOTAVERN_RECORDING_VERSION ?? '1.19.0';
export const PINNED_COMMIT = new Map([
    ['1.19.0', '06bde939fb1e9c4c8d8641d810f0a916b5bce127'],
    ['1.19.1', '82b64a45c34facbc98ff4b9f33c067d3ccab6a17'],
]).get(PINNED_VERSION);
if (!PINNED_COMMIT) throw Error('unknown recording baseline ' + PINNED_VERSION);

export function recordingSource(outputRoot) {
    const source = process.env.GOTAVERN_RECORDING_SOURCE;
    if (PINNED_VERSION !== '1.19.0' && (!source || path.resolve(source) === path.resolve(outputRoot))) {
        throw Error('active recording requires separate input and output roots');
    }
    return source ?? outputRoot;
}

export function recordingPath(oracleDir, historicalName) {
    const match = /^sillytavern-1\.19\.0-([a-z0-9-]+\.json)$/.exec(historicalName);
    if (!match) throw Error('unexpected historical fixture name ' + historicalName);
    if (PINNED_VERSION === '1.19.0') return path.join(oracleDir, historicalName);
    const directory = path.join(oracleDir, PINNED_VERSION);
    mkdirSync(directory, { recursive: true });
    return path.join(directory, match[1]);
}
