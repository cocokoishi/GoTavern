// Diagnostic only: sampled resources cannot authenticate a passed workload.
import { statfs } from 'node:fs/promises';

export async function sampleSoakVolumes(dataPath, reportDirectory, read = statfs) {
    const describe = async location => {
        try {
            const { bavail, bsize, ffree } = await read(location);
            const freeBytes = bavail * bsize;
            if (!Number.isSafeInteger(freeBytes) || freeBytes < 0 || !Number.isSafeInteger(ffree) || ffree < 0) {
                return { errorCode: 'INVALID_STATFS' };
            }
            return { freeBytes, freeInodes: ffree };
        } catch (err) {
            // Avoid persisting local paths, request contents or arbitrary error text.
            return { errorCode: typeof err?.code === 'string' && /^[A-Z][A-Z0-9_]{0,30}$/.test(err.code) ? err.code : 'STATFS_FAILED' };
        }
    };
    const [data, report] = await Promise.all([describe(dataPath), describe(reportDirectory)]);
    return { data, report };
}

export function appendSoakVolumeSample(history, sample) {
    const minimum = { ...history?.minimum };
    for (const name of ['data', 'report']) {
        const value = sample[name];
        if (value.errorCode) continue;
        minimum[name] = {
            freeBytes: Math.min(value.freeBytes, minimum[name]?.freeBytes ?? Infinity),
            freeInodes: Math.min(value.freeInodes, minimum[name]?.freeInodes ?? Infinity),
        };
    }
    return { first: history?.first ?? sample, latest: sample, minimum };
}
