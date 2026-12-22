#!/usr/bin/env node
// Record the committed performance baseline from a RECORDED q22 paired-benchmark artefact.
//
// WHY THIS EXISTS. The alpha.13 tag tree carried a README RSS row (1,057 MB / 36.9 MB) that matched
// neither the run it cited (1,108,514,816 B / 38,647,808 B) nor its own figure (1,109 / 38.6 decimal MB).
// The class of defect was that the docs were hand-copied from a run nobody re-read. This script makes
// the artefact the single source of truth: it takes the downloaded q22 artefact plus the SAME RUN's
// smoke-metrics record (for host facts the q22 artefact does not carry), validates both, and writes
// tests/perf/q22-baseline.json, which `tools/check-perf-docs.mjs` then compares the README, the figure
// and the provenance against. No measured value is typed by a human anywhere in this path.
//
// WHAT IT REFUSES, and why: an artefact that is missing a summary metric, whose two subjects did not
// answer every round, whose sample counts disagree, or whose soak did not complete is NOT a baseline.
// The q22 harness itself asserts those four structural properties; this script re-reads them from the
// recorded JSON rather than trusting the run's green conclusion (the artefact is the evidence).
//
// USAGE (the one-commit update procedure; docs/perf-baseline.md records the same steps):
//   gh run download <run-id> -n q22-paired-benchmark -D /tmp/q22
//   gh run download <run-id> -n smoke-metrics      -D /tmp/smoke
//   node tools/record-perf-baseline.mjs \
//     --q22 /tmp/q22/q22-paired-benchmark.json \
//     --host /tmp/smoke/smoke-metrics.json \
//     --run-id <run-id> --commit <full 40-hex commit> \
//     --out tests/perf/q22-baseline.json
//
// `--host` is REQUIRED for a release baseline because GOAL 15.2 requires OS/CPU/RAM in the record and
// the q22 artefact records only the runner image. Omitting it is allowed only with --no-host, which
// records the absence explicitly instead of inventing facts.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import process from 'node:process';
import { assessEvidence } from '../tests/perf/q22-evidence.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

function argument(name) {
    const index = process.argv.indexOf(name);
    return index < 0 ? null : process.argv[index + 1] ?? null;
}
const q22Path = argument('--q22');
const hostPath = argument('--host');
const runId = argument('--run-id');
const commit = argument('--commit');
const outPath = argument('--out');
// Strict only when explicitly asked to qualify the published Beta 2 executable.
const beta2 = process.argv.includes('--beta2-linux-sha256') || process.argv.includes('--beta2-run-attempt');
const archiveBinarySha = argument('--beta2-linux-sha256');
const runAttempt = argument('--beta2-run-attempt');
if (beta2 && (!/^[0-9a-f]{64}$/.test(archiveBinarySha ?? '') || !/^[1-9][0-9]*$/.test(runAttempt ?? '')))
    throw Error('expected independently extracted Beta 2 archive executable SHA-256 and GitHub run attempt');
const noHost = process.argv.includes('--no-host');
const recordedAt = argument('--recorded-at') ?? new Date().toISOString();
if (!q22Path || !runId || !commit || !outPath) {
    console.error('usage: node tools/record-perf-baseline.mjs --q22 <q22-paired-benchmark.json> [--host <smoke-metrics.json> | --no-host] --run-id <id> --commit <full sha> --out <path>');
    process.exit(2);
}
if (!/^[0-9]+$/.test(runId)) throw new Error(`--run-id must be a GitHub Actions run id, got ${runId}`);
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`--commit must be a full 40-character hexadecimal commit id, got ${commit}`);
if (!hostPath && !noHost) throw new Error('--host <smoke-metrics.json> is required (GOAL 15.2 requires OS/CPU/RAM in the record); pass --no-host to record the absence explicitly');

function readJson(file, label) {
    let parsed;
    try {
        parsed = JSON.parse(readFileSync(path.resolve(file), 'utf8'));
    } catch (error) {
        throw new Error(`${label} is not readable JSON: ${error.message}`);
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${label} is not a JSON object`);
    return parsed;
}

const report = readJson(q22Path, '--q22');
// Schema 1 recorded configured windows only. Recognize the one actual archived raw report,
// not a general downgrade path to publishing new measurements without elapsed/body evidence.
const archived = report.schemaVersion === 1 && runId === '42012475880'
    && commit === 'f1396cec6a26719501801846577f26d0cca0156b'
    && createHash('sha256').update(JSON.stringify(report)).digest('hex') ===
        'd074a54644517ecbcc5872ec5bce172736d0ec2de265ff67fcbd2dd98fde590a';
if (beta2) {
    const m = report.measurement;
    if (report.schemaVersion !== 2 || m?.binaryVersion !== 'v0.1.0-beta.2' || m?.binarySha256 !== archiveBinarySha
        || m?.runAttempt !== runAttempt || m?.host?.runnerOs !== 'Linux' || m?.host?.runnerArch !== 'X64')
        throw Error('Q22 did not measure this Beta 2 Linux amd64 archive executable on this run attempt');
    if (report.rounds !== 3 || report.requestsPerRound !== 30 || !Array.isArray(report.soak) || report.soak.length !== 2
        || !report.soak.every(s => s?.windowMs === 600000 && s?.sampleEveryMs === 30000))
        throw Error('Beta 2 Q22 must contain the full 3x30 comparison and both ten-minute arms');
    // The package comparison used these exact config bytes in run
    // 51033840193. A different seed changes the startup workload even if
    // its digest is well formed and the two sets of medians coincide.
    if (report.seedConfigSha256 !== '1e62592d24062e2badd3207e419e5bff5a0b469541ec97edbb8c691ee22e2b2f')
        throw Error('Beta 2 Q22 configuration differs from the measured startup profile');
    // Check the original order before assessEvidence groups by subject.
    // Each round has one cold start per subject, with Go first in round 2.
    const order = ['pinned', 'gotavern', 'gotavern', 'pinned', 'pinned', 'gotavern'];
    if (!Array.isArray(report.samples) || report.samples.length !== order.length
        || !report.samples.every((sample, index) =>
            sample?.subject === order[index] && sample.round === Math.floor(index / 2)))
        throw Error('Beta 2 Q22 subject order differs from the alternating three-round comparison');
}
if (!archived) {
    const m = report.measurement, host = m?.host;
    if (report.schemaVersion !== 2 || m?.runId !== runId || m?.commit !== commit
        || m.binaryCommit !== commit || m.binaryClean !== true || !/^[0-9a-f]{64}$/.test(m.binarySha256 ?? '')
        || !/^\d+\.\d+\.\d+$/.test(m.goVersion ?? '') || host?.runnerImage !== report.runnerImage
        || ![host?.runnerImage,host?.runnerOs,host?.runnerArch,host?.kernel,host?.nodeVersion].every(v => typeof v === 'string' && v.length > 0)
        || ![host?.cpuCount,host?.totalMemoryBytes].every(v => Number.isSafeInteger(v) && v > 0))
        throw Error('missing or mismatched Q22 paired-job identity or measured host/toolchain');
    if (report.upstream?.version !== readFileSync(path.join(ROOT,'upstream/SILLYTAVERN_VERSION'),'utf8').trim()
        || report.upstream?.commit !== readFileSync(path.join(ROOT,'upstream/SILLYTAVERN_COMMIT'),'utf8').trim()
        || report.indexHtmlSha256 !== createHash('sha256').update(readFileSync(path.join(ROOT,'upstream/public/index.html'))).digest('hex'))
        throw Error('Q22 upstream identity or index.html differs from the pinned product');
}
for (const field of ['summary', 'rounds', 'requestsPerRound', 'runnerImage', 'asserted']) {
    if (!(field in report)) throw new Error(`the q22 artefact is missing ${field}; refusing to record a baseline that cannot be checked`);
}
// The report is a recorded artefact, not an assertion that CI produced valid data.
// Check its flags AND replay the structural checks from raw observations. A no-soak
// scout can be useful locally, but it is not a complete published baseline.
for (const key of ['rounds', 'requestsPerRound']) {
    if (!Number.isSafeInteger(report[key]) || report[key] < 1) throw Error('invalid Q22 ' + key);
}
if (!Array.isArray(report.samples) || !Array.isArray(report.soak) || report.soak.length !== 2)
    throw Error('the Q22 baseline needs the raw rounds and both measured soak arms');
const { windowMs, sampleEveryMs } = report.soak[0] ?? {};
if (![windowMs, sampleEveryMs].every(n => Number.isSafeInteger(n) && n > 0) || sampleEveryMs > windowMs)
    throw Error('invalid measured Q22 soak window/cadence');
const checked = assessEvidence(report, { windowMs, sampleEveryMs, requestsPerSample: 20 }, true);
for (const [key, valid] of Object.entries(checked)) {
    if (!valid || report.asserted?.[key] !== true) throw Error('invalid or missing recorded Q22 evidence: ' + key);
}
function median(values) {
    const ordered = [...values].sort((a,b) => a-b), i = Math.floor(ordered.length/2);
    return ordered.length % 2 ? ordered[i] : (ordered[i-1] + ordered[i])/2;
}
for (const subject of ['pinned','gotavern']) {
    const summary = report.summary?.[subject], rows = report.samples.filter(s => s.subject === subject);
    if (summary?.rounds !== rows.length || !Array.isArray(summary.failures) || summary.failures.length !== 0)
        throw Error('invalid Q22 summary rounds/failures for ' + subject);
    const version = rows.flatMap(s => s.latencyVersion);
    const checks = [
        ['boot', 'bootMsMedian', rows.map(s => s.bootMs)],
        ['rss', 'rssBytesMedian', rows.flatMap(s => s.rssBytes)],
        ['version', 'versionMedianMs', version],
        ['root', 'rootMedianMs', rows.flatMap(s => s.latencyRoot)],
    ];
    for (const [countKey, metric, raw] of checks) {
        if (summary.samples?.[countKey] !== raw.length || summary[metric] !== median(raw))
            throw Error('Q22 summary disagrees with recorded samples: ' + subject + '/' + metric);
    }
    const orderedVersion = [...version].sort((a,b) => a-b);
    if (summary.versionP95Ms !== orderedVersion[Math.min(version.length-1,Math.floor(version.length*0.95))])
        throw Error('Q22 summary disagrees with recorded samples: ' + subject + '/versionP95Ms');
}
for (const entry of report.soak) {
    const first = entry.series[0], last = entry.series.at(-1);
    if (entry.rssDriftBytes !== last.rssBytes-first.rssBytes || entry.p95DriftMs !== last.p95Ms-first.p95Ms
        || entry.series.some(t => t.p95Ms < t.medianMs))
        throw Error('Q22 soak drift or latency disagrees with recorded series for ' + entry.subject);
}
const soakDuration = windowMs % 60000 === 0 ? `${windowMs/60000}-minute` :
    windowMs % 1000 === 0 ? `${windowMs/1000}-second` : `${windowMs}-millisecond`;

let host = null;
if (hostPath) {
    const smoke = readJson(hostPath, '--host');
    if (!smoke.host || typeof smoke.host !== 'object') throw new Error('--host is not a smoke-metrics record (no host block)');
    // The two artefacts must describe the SAME run, or host facts from one run would be spliced into
    // another run's numbers -- the exact mixing GOAL 15.2 forbids.
    if (String(smoke.host.runId ?? '') !== runId) {
        throw new Error(`--host belongs to run ${smoke.host.runId ?? '<absent>'}, not ${runId}; refusing to splice two runs`);
    }
    if (String(smoke.host.sha ?? '') !== commit) {
        throw new Error(`--host measured ${smoke.host.sha ?? '<absent>'}, not ${commit}; refusing to splice two commits`);
    }
    host = {
        runnerImage: smoke.host.runnerImage ?? null,
        runnerImageVersion: smoke.host.runnerImageVersion ?? null,
        runnerOs: smoke.host.runnerOs ?? null,
        runnerArch: smoke.host.runnerArch ?? null,
        kernel: smoke.host.kernel ?? null,
        cpuCount: smoke.host.cpuCount ?? null,
        totalMemoryBytes: smoke.host.totalMemoryBytes ?? null,
        nodeVersion: smoke.host.nodeVersion ?? null,
        source: 'smoke-metrics.json host block from the SAME run id and commit',
    };
    if (host.runnerImage !== report.runnerImage) {
        throw new Error(`the q22 artefact says runnerImage ${report.runnerImage}, the smoke record says ${host.runnerImage}; refusing to splice two runners`);
    }
}

if (!archived) host = { ...report.measurement.host, source: 'Q22 paired benchmark process on the measured runner' };

const baseline = {
    schemaVersion: 1,
    provenance: {
        runId,
        commit,
        workflow: 'GoTavern smoke metrics',
        job: 'paired-linux-amd64',
        artifact: 'q22-paired-benchmark',
        recordedAt,
        measuredBy: `tests/perf/q22-paired-benchmark.mjs (--rounds ${report.rounds} --requests ${report.requestsPerRound}, ${soakDuration} soak per subject)`,
        soakEvidence: archived ? 'configured window only; no observed elapsed time was recorded' :
            'monotonic elapsed after readiness observed separately on both subjects',
        build: report.measurement?.binaryVersion === 'v0.1.0-beta.2' ? {
            version: report.measurement.binaryVersion,
            binarySha256: report.measurement.binarySha256,
            sameReleaseBinaryVerified: beta2,
            source: 'smoke-metrics.yml Beta 2 mode; release uses scripts/build-release-binary.sh',
        } : {
            cgoEnabled: '0',
            trimpath: true,
            ldflags: `-s -w -X main.version=paired-${runId}`,
            source: 'smoke-metrics.yml paired-linux-amd64 build step',
        },
        goVersion: !archived ? { value: report.measurement.goVersion, source: 'go version -m on the measured binary' } : {
            value: readGoDirective(),
            source: 'go.mod `go` directive at the measured commit; the workflow uses setup-go `go-version-file: go.mod`; the artefact itself does not record the toolchain',
        },
        gomaxprocs: {
            value: null,
            reason: 'the q22 harness sets no GOMAXPROCS, so it defaults to the runner CPU count; the environment is not recorded in the artefact, so it is named rather than invented',
        },
        host: host ?? { value: null, reason: 'recorded with --no-host: the q22 artefact carries the runner image only, not OS/CPU/RAM' },
        notes: [
            'The q22 artefact is embedded verbatim under `report`; no number is retyped.',
            archived ? 'Historical smoke host facts are from a sibling job; its machine is not proven to be the paired runner.' : 'Host and Go version come from the paired benchmark job itself.',
            'A new run replaces this file and the docs it feeds in ONE commit; see docs/perf-baseline.md.',
        ],
    },
    report,
};

writeFileSync(path.resolve(outPath), `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
const summary = baseline.report.summary;
console.log(`recorded ${outPath} from run ${runId} at ${commit}`);
console.log(`  cold start: pinned ${summary.pinned.bootMsMedian} ms / gotavern ${summary.gotavern.bootMsMedian} ms`);
console.log(`  rss:        pinned ${summary.pinned.rssBytesMedian} B / gotavern ${summary.gotavern.rssBytesMedian} B (decimal MB rule: /1e6)`);
console.log(`  host:       ${host ? `${host.runnerImage} ${host.runnerOs}/${host.runnerArch} ${host.cpuCount} vCPU ${host.totalMemoryBytes} B` : 'NOT RECORDED (--no-host)'}`);

function readGoDirective() {
    const goMod = readFileSync(path.join(ROOT, 'go.mod'), 'utf8');
    const match = /^go\s+([0-9]+\.[0-9]+\.[0-9]+)$/m.exec(goMod);
    return match ? match[1] : null;
}
