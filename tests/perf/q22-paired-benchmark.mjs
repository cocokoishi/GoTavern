// Q22 — A PAIRED BENCHMARK: the same work, on the same machine, in one run, for BOTH backends.
//
// WHY PAIRED. `smoke-metrics.yml` already records GoTavern's own cold/warm start, latency and RSS, and its header
// explains why it asserts only the cold-start ceiling: a shared runner's noise, the page cache, and a product that
// publishes no memory budget. Those reasons are sound, and they are exactly why a SINGLE-SIDED number cannot answer
// GOAL §11 ("prove CPU/RSS/startup/long-run advantage"): an isolated 41 ms says nothing without the same measurement
// for pinned Node on the same box, minutes apart.
//
// So this script measures both subjects in ALTERNATING rounds inside one process, records every sample, and reports
// medians side by side. What it ASSERTS is structural, never a threshold:
//   * both subjects answered GET /version with 200 in every round;
//   * both booted over a data root seeded the same way;
//   * the sampling counts match across subjects;
//   * every sample carries the runner image identity, so a comparison can never silently span two machines.
// A difference it reports is a difference it measured; an unmeasured side is reported as unmeasured, not as equal.
//
// WHAT IT DOES NOT DO, stated here so the artefact can repeat it: it does not assert "faster"/"smaller" -- a paired
// median on a shared runner is evidence for a report, not a release gate, and turning it into a gate would encode the
// runner into the product's contract (the mistake smoke-metrics.yml's header refuses to make).

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readUpstreamPin } from '../../tools/lib/upstream-pin.mjs';

import { readSoakPlan, assessEvidence, evidenceFailures, timeRequests } from './q22-evidence.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');
const pin = readUpstreamPin(repoRoot);

function argumentValue(name, fallback = null) {
    const index = process.argv.indexOf(name);
    if (index < 0) return fallback;
    const value = process.argv[index + 1];
    return value === undefined ? fallback : value;
}

const rounds = Number(argumentValue('--rounds', '3'));
const requestsPerRound = Number(argumentValue('--requests', '30'));
const reportPath = path.resolve(argumentValue('--report', path.join(here, 'q22-paired-benchmark.json')));
const binarySetting = process.env.GOTAVERN_BINARY;
if (!binarySetting) throw new Error('GOTAVERN_BINARY is required: this benchmark measures the product, not a mock');
if (![rounds, requestsPerRound].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw Error('rounds and requests must both be positive integers');
}
// These are measurements of a fresh data root seeded with the same explicit
// offline-safe settings, not measurements of an unconfigured default install.
const seedConfig = `listen: false
skipContentCheck: true
enableUserAccounts: false
autoConnect: false
browserLaunch:
  enabled: false
extensions:
  enabled: false
  autoUpdate: false
  models:
    autoDownload: false
`;

async function resolveReference() {
    const choices = process.env.GOTAVERN_REFERENCE ? [process.env.GOTAVERN_REFERENCE] : [path.join(repoRoot, '.reference', 'SillyTavern'), path.resolve(repoRoot, '..', 'SillyTavern')];
    for (const candidate of choices) {
        try {
            await fs.access(path.join(candidate, 'server.js'));
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            continue;
        }
        const ref = await fs.realpath(candidate);
        const git = (...args) => execFileSync('git', args, { cwd: ref, encoding: 'utf8' }).trim();
        if (git('rev-parse', 'HEAD') !== pin.commit) throw Error('pinned reference checkout does not match the active SHA');
        if (git('status', '--porcelain', '--untracked-files=no')) throw Error('pinned reference checkout has tracked modifications');
        if (await fs.realpath(path.join(ref, 'node_modules')) !== path.join(ref, 'node_modules')) {
            throw Error('pinned reference needs physical locked dependencies');
        }
        return ref;
    }
    throw new Error('the pinned SillyTavern checkout must be at .reference/SillyTavern or ../SillyTavern');
}

function freePort() {
    return new Promise((resolve, reject) => {
        const server = http.createServer();
        server.unref();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

// Reads VmRSS from /proc. Off Linux there is no equivalent here, and the reason is recorded rather than a zero.
async function residentBytes(pid) {
    try {
        const status = await fs.readFile(`/proc/${pid}/status`, 'utf8');
        const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(status);
        return match ? Number(match[1]) * 1024 : null;
    } catch {
        return null;
    }
}

async function waitForVersion(port, deadlineMs) {
    const deadline = Date.now() + deadlineMs;
    while (Date.now() < deadline) {
        let response = null;
        try {
            response = await fetch(`http://127.0.0.1:${port}/version`, {
                redirect: 'error', signal: AbortSignal.timeout(1500),
            });
        } catch {
            // not listening yet
        }
        if (response?.status === 200) {
            const body = await response.json();
            if (body.pkgVersion !== pin.version || body.gitRevision !== pin.commit.slice(0, 9)) {
                throw Error(`unrelated /version identity at port ${port}`);
            }
            return Date.now();
        }
        await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error(`the server on port ${port} never answered GET /version within ${deadlineMs} ms`);
}

function median(values) {
    if (values.length === 0) return null;
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function percentile(values, fraction) {
    if (values.length === 0) return null;
    const sorted = [...values].sort((left, right) => left - right);
    return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))];
}

// One subject, one round: boot cold over a fresh root, sample, stop. The same function drives both backends so a
// difference in the numbers cannot come from a difference in how they were driven.
async function measureRound(subject, reference) {
    const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), `gotavern-q22-${subject}-`));
    await fs.writeFile(path.join(dataRoot, 'config.yaml'), seedConfig);
    const port = await freePort();
    const startedAt = Date.now();
    const child = subject === 'gotavern'
        ? spawn(path.resolve(binarySetting), ['start', '--port', String(port), '--dataRoot', dataRoot, '--configPath', path.join(dataRoot, 'config.yaml'), '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn(process.execPath, ['server.js', '--port', String(port), '--dataRoot', dataRoot, '--configPath', path.join(dataRoot, 'config.yaml'), '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: reference, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.abbrev', GIT_CONFIG_VALUE_0: '9' } });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});

    const round = { subject, dataRoot, port, bootMs: null, rssBytes: [], latencyVersion: [], latencyRoot: [], stopMs: null, failure: null };
    try {
        const readyAt = await waitForVersion(port, Number(process.env.Q22_READY_MS ?? 120000));
        round.bootMs = readyAt - startedAt;
        round.rssBytes.push(await residentBytes(child.pid));
        round.latencyVersion = await timeRequests(port, '/version', requestsPerRound, pin, indexHash);
        round.latencyRoot = await timeRequests(port, '/', requestsPerRound, pin, indexHash);
        round.rssBytes.push(await residentBytes(child.pid));
    } catch (error) {
        round.failure = String(error?.message ?? error);
    } finally {
        const stopStarted = Date.now();
        child.kill('SIGTERM');
        await new Promise(resolve => {
            const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 15000);
            child.on('exit', () => { clearTimeout(timer); resolve(); });
        });
        round.stopMs = Date.now() - stopStarted;
        await fs.rm(dataRoot, { recursive: true, force: true });
    }
    return round;
}

// LONG-RUN DRIFT, WHICH GOAL 11 ASKS FOR AND A SINGLE BOOT CANNOT SHOW. Same boot path as a round, then sustained
// requests for a bounded window with a sample every `sampleEveryMs`: the artefact carries the SERIES, not just a
// difference, because "stable creep" and "one GC and back" mean different things to a user and a delta cannot tell
// them apart. Nothing here asserts a drift ceiling -- that would encode the runner and the GC into the product.
async function soak(subject, reference, { windowMs, sampleEveryMs, requestsPerSample }) {
    const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), `gotavern-q22-soak-${subject}-`));
    await fs.writeFile(path.join(dataRoot, 'config.yaml'), seedConfig);
    const port = await freePort();
    let elapsedMs = null;
    const child = subject === 'gotavern'
        ? spawn(path.resolve(binarySetting), ['start', '--port', String(port), '--dataRoot', dataRoot, '--configPath', path.join(dataRoot, 'config.yaml'), '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn(process.execPath, ['server.js', '--port', String(port), '--dataRoot', dataRoot, '--configPath', path.join(dataRoot, 'config.yaml'), '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: reference, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.abbrev', GIT_CONFIG_VALUE_0: '9' } });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    const series = [];
    let failures = [];
    try {
        await waitForVersion(port, Number(process.env.Q22_READY_MS ?? 120000));
        // Monotonic offsets start after readiness: process startup cannot satisfy the soak.
        const start = performance.now();
        const waitUntil = async offset => {
            let remaining;
            while ((remaining = start + offset - performance.now()) > 0)
                await new Promise(resolve => setTimeout(resolve, Math.ceil(remaining)));
        };
        while (performance.now() - start < windowMs) {
            let latencies = [];
            try {
                latencies = await timeRequests(port, '/version', requestsPerSample, pin, indexHash);
            } catch (error) {
                failures.push(String(error?.message ?? error));
            }
            series.push({
                atMs: performance.now() - start,
                rssBytes: await residentBytes(child.pid),
                p95Ms: percentile(latencies, 0.95),
                medianMs: median(latencies),
                requests: latencies.length,
            });
            await waitUntil(Math.min(series.length * sampleEveryMs, windowMs));
        }
        elapsedMs = performance.now() - start;
    } catch (error) {
        failures.push(String(error?.message ?? error));
    } finally {
        child.kill('SIGTERM');
        await new Promise(resolve => {
            const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 15000);
            child.on('exit', () => { clearTimeout(timer); resolve(); });
        });
        await fs.rm(dataRoot, { recursive: true, force: true });
    }
    const first = series[0] ?? null;
    const last = series[series.length - 1] ?? null;
    return {
        subject,
        windowMs,
        sampleEveryMs,
        elapsedMs,
        series,
        failures,
        rssDriftBytes: first && last && typeof first.rssBytes === 'number' && typeof last.rssBytes === 'number' ? last.rssBytes - first.rssBytes : null,
        p95DriftMs: first && last && typeof first.p95Ms === 'number' && typeof last.p95Ms === 'number' ? last.p95Ms - first.p95Ms : null,
    };
}

const soakPlan = readSoakPlan(process.env);
const reference = await resolveReference();
// Pair the exact canonical bytes with the checked-out, clean, verified upstream commit.
const indexHash = createHash('sha256').update(await fs.readFile(path.join(reference, 'public/index.html'))).digest('hex');
const compiledInfo = process.env.GITHUB_ACTIONS === 'true'
    ? execFileSync('go',['version','-m',path.resolve(binarySetting)],{encoding:'utf8'}) : null;
const runnerImage = process.env.ImageOS ?? process.env.RUNNER_IMAGE ?? `${process.platform} ${os.release()}`;
const report = {
    schemaVersion: 2,
    indexHtmlSha256: indexHash,
    measurement: process.env.GITHUB_ACTIONS === 'true' ? {
        runId: process.env.GITHUB_RUN_ID, commit: execFileSync('git',['rev-parse','HEAD'],{cwd:repoRoot,encoding:'utf8'}).trim(),
        goVersion: compiledInfo.split('\n')[0].match(/:\s+go(\d+\.\d+\.\d+)$/)?.[1] ?? null,
        binarySha256: createHash('sha256').update(await fs.readFile(binarySetting)).digest('hex'),
        runAttempt: process.env.GITHUB_RUN_ATTEMPT,
        binaryVersion: JSON.parse(execFileSync(path.resolve(binarySetting), ['version','--json'],{encoding:'utf8'})).gotavern_version,
        binaryCommit: /^\s*build\s+vcs\.revision=([0-9a-f]{40})$/m.exec(compiledInfo)?.[1] ?? null,
        binaryClean: /^\s*build\s+vcs\.modified=false$/m.test(compiledInfo),
        host: { runnerImage, runnerImageVersion: process.env.ImageVersion ?? null,
            runnerOs: process.env.RUNNER_OS, runnerArch: process.env.RUNNER_ARCH, kernel: os.release(),
            cpuCount: os.availableParallelism(), totalMemoryBytes: os.totalmem(), nodeVersion: process.version },
    } : null,
    question: 'With the same runner, the same fresh data root and the same requests, how do pinned Node SillyTavern and GoTavern compare on boot, RSS and latency?',
    runnerImage,
    upstream: pin,
    seedConfigSha256: createHash('sha256').update(seedConfig).digest('hex'),
    rounds,
    requestsPerRound,
    binary: path.resolve(binarySetting),
    samples: [],
    asserted: {
        everyRoundAnswered: false,
        sampleCountsMatch: false,
    },
    notes: [
        'A paired median on a shared runner is evidence for a report, not a release gate; asserting a threshold here would encode the runner into the product contract.',
        'Every timed response was a direct 200; after timing, verify pinned JSON identity or exact index.html SHA-256.',
        'RSS comes from /proc/<pid>/status VmRSS and is null off Linux, with that reason rather than a zero.',
        'Both subjects boot over a mkdtemp data root that each round deletes, so a warm page cache is the only carry-over.',
        'The soak window is bounded and its samples are a SERIES: a stable creep and a single collection-then-recovery are different facts and a delta alone cannot distinguish them.',
    ],
};

try {
    for (let round = 0; round < rounds; round++) {
        for (const subject of (round % 2 === 0 ? ['pinned', 'gotavern'] : ['gotavern', 'pinned'])) {
            report.samples.push({ round, ...(await measureRound(subject, reference)) });
        }
    }
    // THE LONG-RUN PHASE, BEFORE THE SUMMARY IS BUILT. Bounded window; a failure to drive is recorded in failures[]
    // rather than thrown, so one broken subject cannot destroy the whole record.
    if (soakPlan.windowMs > 0) {
        report.soak = [];
        for (const subject of ['pinned', 'gotavern']) {
            report.soak.push(await soak(subject, reference, soakPlan));
        }
    }
} finally {
    const bySubject = subject => report.samples.filter(sample => sample.subject === subject);
    const summarise = subject => {
        const samples = bySubject(subject);
        const boot = samples.map(sample => sample.bootMs).filter(value => typeof value === 'number');
        const rss = samples.flatMap(sample => sample.rssBytes).filter(value => typeof value === 'number');
        const latency = samples.flatMap(sample => sample.latencyVersion).filter(value => typeof value === 'number');
        const root = samples.flatMap(sample => sample.latencyRoot).filter(value => typeof value === 'number');
        return {
            rounds: samples.length,
            failures: samples.filter(sample => sample.failure).map(sample => sample.failure),
            bootMsMedian: median(boot),
            rssBytesMedian: median(rss),
            versionMedianMs: median(latency),
            versionP95Ms: percentile(latency, 0.95),
            rootMedianMs: median(root),
            samples: { boot: boot.length, rss: rss.length, version: latency.length, root: root.length },
        };
    };
    report.summary = { pinned: summarise('pinned'), gotavern: summarise('gotavern') };
    report.asserted = assessEvidence(report, soakPlan, process.platform === 'linux');
    await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`pinned:   boot ${report.summary.pinned.bootMsMedian} ms, rss ${report.summary.pinned.rssBytesMedian} B, /version ${report.summary.pinned.versionMedianMs} ms`);
    console.log(`gotavern: boot ${report.summary.gotavern.bootMsMedian} ms, rss ${report.summary.gotavern.rssBytesMedian} B, /version ${report.summary.gotavern.versionMedianMs} ms`);
    console.log(`report: ${reportPath}`);
    const failures = evidenceFailures(report.asserted);
    if (failures.length > 0) {
        console.error('Incomplete paired benchmark evidence: ' + failures.join(', ') + '; see samples and soak series.');
        process.exitCode = 1;
    }
}
