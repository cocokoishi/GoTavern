import { fileURLToPath } from 'node:url';
import path from 'node:path';

// The protected repository value must be set by a release maintainer only
// after verifying the actual saved run. Digests are not an attestation by
// themselves; trust comes from who can set that value, not the tag payload.
export function requireSoakAttestation(value, candidate, archiveBinary) {
    const fields = /^beta2-mixed-work-v2:([a-f0-9]{40}):([a-f0-9]{64}):([a-f0-9]{64})$/.exec(value ?? '');
    if (!fields) throw Error('missing or invalid protected Beta 2 soak attestation for beta2-mixed-work-v2');
    const [, revision, binary, report] = fields;
    if (revision !== candidate) throw Error('Beta 2 soak attestation belongs to another candidate');
    if (binary !== archiveBinary) throw Error('published Linux amd64 binary differs from the soaked binary');
    return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        if (process.argv.length !== 4) throw Error('expected the exact candidate and archive binary SHA-256');
        console.log(requireSoakAttestation(process.env.BETA2_SOAK_ATTESTATION, process.argv[2], process.argv[3]));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
