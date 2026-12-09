// Pair an ordinary native preview report with the exact archive retained beside it.
// The caller provides the expected candidate and platform independently. This does
// not authenticate the producer, inspect the binary, or qualify a release archive.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {readUpstreamPin} from '../lib/upstream-pin.mjs';

const unixScope = 'copied stock packaged loopback boot; not Node handback or formal archive qualification';

async function main(args) {
    assert.equal(args.length, 4, 'usage: verify-native-preview-archive.mjs REPORT ARCHIVE SHA PLATFORM');
    const [reportPath, archivePath, candidate, platform] = args;
    assert.match(candidate, /^[0-9a-f]{40}$/, 'expected a full lowercase candidate SHA');
    assert.ok(['linux-arm64', 'darwin-arm64', 'windows-arm64'].includes(platform), 'unsupported preview platform');
    const pin = readUpstreamPin(path.resolve(import.meta.dirname, '../..'));
    const reportBytes = await readFile(reportPath);
    const report = JSON.parse(reportBytes.toString('utf8'));
    assert.ok(report !== null && typeof report === 'object' && !Array.isArray(report), 'expected a JSON report object');
    if (platform === 'windows-arm64') {
        assert.equal(report.platform, 'native Windows ARM64');
        assert.equal(report.hostArchitecture, 'Arm64');
        assert.equal(report.processArchitecture, 'Arm64');
        assert.equal(report.commit, candidate);
        assert.equal(report.upstreamCommit, pin.commit);
        assert.equal(report.copiedStock?.upstream?.version, pin.version);
        assert.equal(report.copiedStock?.upstream?.commit, pin.commit);
        const handback = report.nodeSettingsHandback;
        assert.equal(handback?.candidate, candidate);
        assert.equal(handback?.upstream, pin.commit);
        for (const key of ['goMarkerReadByNode', 'nodeMarkerReopened', 'goReopenedNodeMarker']) {
            assert.equal(handback?.[key], true, 'incomplete Windows preview: ' + key);
        }
    } else {
        assert.equal(report.scope, unixScope);
        assert.equal(report.os, platform.split('-')[0]);
        assert.equal(report.arch, 'arm64');
        assert.equal(report.preview, candidate);
        assert.equal(report.upstream?.version, pin.version);
        assert.equal(report.upstream?.commit, pin.commit);
        assert.equal(report.cleanExit, true);
    }
    assert.match(report.archiveSha256, /^[a-f0-9]{64}$/, 'invalid reported archive digest');
    assert.match(report.binarySha256, /^[a-f0-9]{64}$/, 'invalid reported binary digest');
    const hash = createHash('sha256');
    let archiveBytes = 0;
    for await (const part of createReadStream(archivePath)) {
        hash.update(part);
        archiveBytes += part.length;
    }
    assert.ok(archiveBytes > 0, 'empty preview archive');
    const archiveSha256 = hash.digest('hex');
    assert.equal(archiveSha256, report.archiveSha256, 'archive digest does not match the native report');
    return {
        scope: 'ordinary native preview archive binding; not formal release qualification',
        candidate, platform, upstream: pin, archiveBytes, archiveSha256,
        reportSha256: createHash('sha256').update(reportBytes).digest('hex'),
        reportedBinarySha256: report.binarySha256,
    };
}

try {
    console.log(JSON.stringify(await main(process.argv.slice(2))));
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
