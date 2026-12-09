// Read-only pre-tag check. No tag, release, remote mutation or workflow dispatch.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { requireSoakAttestation } from './release-governance/beta2-soak-attestation.mjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verify } from '../tests/perf/verify-beta2-soak.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

export function validateBeforeGate({ sha, binarySha, readReport, attestation, checkGit = git }) {
    if (!/^[0-9a-f]{40}$/.test(sha) || !/^[0-9a-f]{64}$/.test(binarySha)) {
        throw Error('expected independent full release candidate SHA and binary SHA-256');
    }
    if (checkGit('rev-parse', 'HEAD') !== sha) throw Error('requested release candidate does not match the checkout');
    if (checkGit('status', '--porcelain', '--untracked-files=no')) throw Error('release candidate checkout has tracked modifications');
    const trustedReportHash = requireSoakAttestation(attestation, sha, binarySha);
    // Hash the exact same bytes that are parsed; reserializing JSON loses byte identity.
    const bytes = readReport();
    if (!Buffer.isBuffer(bytes)) throw Error('expected raw report bytes');
    if (createHash('sha256').update(bytes).digest('hex') !== trustedReportHash) {
        throw Error('report bytes differ from the protected Beta 2 soak attestation');
    }
    return verify(JSON.parse(bytes.toString('utf8')), sha, binarySha);
}

function main() {
    const [sha, binarySha, report] = process.argv.slice(2);
    if (process.argv.length !== 5 || !report) {
        throw Error('usage: node scripts/check-beta2-candidate.mjs COMMIT BINARY_SHA256 TRUSTED_SOAK_REPORT');
    }
    const result = validateBeforeGate({
        sha, binarySha,
        attestation: process.env.BETA2_SOAK_ATTESTATION,
        readReport: () => readFileSync(report),
    });
    console.log(JSON.stringify(result));
    // No offline fixture flags: this must independently query the real
    // same-commit GitHub gate evidence before a release manager considers a tag.
    execFileSync(process.execPath, ['scripts/verify-release-gates.mjs', '--sha', sha], {
        cwd: root, stdio: 'inherit',
    });
    console.log('Read-only evidence checks passed; no tag or release was created.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        main();
    } catch (error) {
        console.error('Beta 2 pre-tag check failed: ' + error.message);
        process.exitCode = 1;
    }
}
