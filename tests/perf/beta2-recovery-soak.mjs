// A sustained qualification probe for a locally built release binary. No external API calls.
// This report is never by itself release evidence: it does not cover browser, platforms, restart or CI.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { makeStaticCases, assertStaticResponse, staticRange } from './soak-static.mjs';
import {
    bootSubject, stopSubject, provisionUsers, settingsBody, chatBody, verifyIsolation, verifyServedSettings,
} from './m5-eight-users.mjs';
import { meetsQualificationDuration, observeSoakProgress, qualificationMinimumSeconds } from './soak-continuity.mjs';
import { qualificationBuild } from './soak-release-build.mjs';
import { readBootHash, readKernelSubject, sameKernelSubject } from './soak-subject-linux.mjs';
import { appendSoakVolumeSample, sampleSoakVolumes } from './soak-resource-headroom.mjs';
import { settingsSaveProblem } from './settings-save-outcome.mjs';

const [binary, commit, output, argSeconds, profile, ...extra] = process.argv.slice(2);
const seconds = Number(argSeconds);
const qualification = profile === '--qualification';
if (!(binary && /^[0-9a-f]{40}$/.test(commit ?? '') && output && /^\d+$/.test(argSeconds ?? '') &&
      Number.isSafeInteger(seconds) && seconds >= 5 && (!profile || qualification) && !extra.length)) {
    console.error('usage: node tests/perf/beta2-recovery-soak.mjs BINARY COMMIT NEW_REPORT SECONDS [--qualification]');
    process.exit(2);
}
if (qualification && seconds < qualificationMinimumSeconds) {
    console.error(`qualification must request at least ${qualificationMinimumSeconds} seconds; short runs are smoke tests`);
    process.exit(2);
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const root = fileURLToPath(new URL('../..', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
function verifySource() {
    const head = git('rev-parse', 'HEAD');
    if (head !== commit) throw Error(`checkout revision ${head} does not match requested ${commit}`);
    if (git('status', '--porcelain', '--untracked-files=no')) throw Error('checkout has tracked modifications');
}
function verifyBuild(filename) {
    const metadata = execFileSync('go', ['version', '-m', path.resolve(filename)], { encoding: 'utf8' });
    const settings = new Map([...metadata.matchAll(/^\s*build\t([^=\r\n]+)=([^\r\n]+)$/gm)]
        .map(([, key, value]) => [key, value]));
    const revision = settings.get('vcs.revision');
    const modified = settings.get('vcs.modified');
    if (settings.get('vcs') !== 'git' || revision !== commit || modified !== 'false') {
        throw Error(`binary must be a clean Git build of ${commit}; revision=${revision ?? 'missing'}, modified=${modified ?? 'missing'}`);
    }
    const version = JSON.parse(execFileSync(path.resolve(filename), ['version', '--json'], {
        encoding: 'utf8', timeout: 5_000,
    })).gotavern_version;
    const result = { revision, modified: false, version, os: settings.get('GOOS'),
        arch: settings.get('GOARCH'), cgo: settings.get('CGO_ENABLED'), trimpath: settings.get('-trimpath') };
    if (qualification && !qualificationBuild(result)) {
        throw Error('qualification requires the stamped Linux amd64 Beta 2 release build; use scripts/build-release-binary.sh');
    }
    return result;
}
let build;
try {
    verifySource();
    build = verifyBuild(binary);
} catch (error) {
    console.error(`soak preflight: ${error.message}`);
    process.exit(2);
}
const readAsset = filename => fs.readFile(new URL('../../upstream/' + filename, import.meta.url));
const [script, style, generatedLib, publicLib] = await Promise.all(
    ['public/script.js', 'public/style.css', 'generated/lib.js', 'public/lib.js'].map(readAsset));
const staticCases = makeStaticCases({ script, style, generatedLib, publicLib });
const inputHash = sha256(await fs.readFile(binary));
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'gotavern-beta2-'));
const report = {
    schema: 4, commit, build, binaryHash: inputHash, requestedSeconds: seconds, status: 'booting',
    profile: qualification ? 'qualification' : 'smoke', qualifiedSoak: false, workSeconds: null, workWallSeconds: null,
    startedAt: null, updatedAt: null, seconds: 0, waves: 0, http: 0, static: 0, diskClosures: 0, errors: [],
    staticCoverage: Object.fromEntries(staticCases.map(({ key }) => [key, 0])),
    maxGapSeconds: 0, samples: [], subject: null, finish: null,
};
let subject, start = null;
async function checkpoint() {
    report.updatedAt = new Date().toISOString();
    const now = start === null ? 0 : (performance.now() - start) / 1e3;
    report.seconds = Number(now.toFixed(3));
    report.volumeHeadroom = appendSoakVolumeSample(report.volumeHeadroom,
        await sampleSoakVolumes(subject?.dataRoot ?? work, path.dirname(path.resolve(output))));
    await fs.writeFile(output + '.pending', JSON.stringify(report, null, 2) + '\n');
    await fs.rename(output + '.pending', output);
}
async function expect(session, endpoint, input) {
    report.http++;
    const got = await session.post(endpoint, input);
    if (got.status !== 200) throw Error(`${session.label} ${endpoint}: ${got.status}`);
    return got;
}
async function staticCheck(session, index) {
    const item = staticCases[index % staticCases.length];
    const { endpoint, mode, key } = item;
    const partial = mode === 'RANGE';
    const head = mode === 'HEAD';
    const { start, end } = staticRange;
    const range = partial ? { range: `bytes=${start}-${end}` } : {};
    report.http++;
    const got = await fetch(session.origin + endpoint, {
        headers: session.headers({ 'accept-encoding': 'identity', ...range }),
        method: head ? 'HEAD' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
    });
    assertStaticResponse(item, got, Buffer.from(await got.arrayBuffer()));
    report.static++;
    report.staticCoverage[key]++;
}
try {
    // Reserve a new report path: a refusal must never look like an earlier run passed.
    await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
} catch (error) {
    await fs.rm(work, { recursive: true, force: true });
    throw error;
}
try {
    subject = await bootSubject({ binary: path.resolve(binary), workRoot: work, loadLabel: 'beta2-sustained-recovery' });
    report.subject = await readKernelSubject(subject.child.pid);
    const handles = Array.from({ length: 8 }, (_, i) => `beta2user${i}`);
    const sessions = await provisionUsers({ origin: subject.origin, dataRoot: subject.dataRoot, handles });
    const lastMarkers = new Map();
    start = performance.now();
    let last = start;
    const startWall = Date.now();
    report.startedAt = new Date(startWall).toISOString();
    report.status = 'running';
    await checkpoint();
    const durationMs = seconds * 1000;
    const observe = label => observeSoakProgress({
        start, startWall, last, now: performance.now(), wall: Date.now(), durationMs, label,
    });
    while (true) {
        const wave = report.waves + 1;
        const ops = await Promise.allSettled([
            ...handles.map(async handle => {
                const session = sessions.get(handle);
                const settings = settingsBody(handle, wave, 24 * 1024);
                const chat = chatBody(handle, wave);
                const { avatar_url, file_name } = chat.body;
                const extra = Array.from({length: Math.min(wave, 64)}, (_, turn) =>
                    ({ name: 'User', is_user: true, mes: `Synthetic history turn ${turn} for ${handle}` }));
                chat.body.chat.splice(1, 0, ...extra);
                const settingsSave = await expect(session, '/api/settings/save', JSON.parse(settings.text));
                const saveProblem = settingsSaveProblem(settingsSave);
                if (saveProblem) throw Error(`${session.label} /api/settings/save: ${saveProblem}`);
                await expect(session, '/api/chats/save', chat.body);
                const got = await expect(session, '/api/chats/get', { avatar_url, file_name });
                if (!Array.isArray(got.body) || got.body.at(-1)?.mes !== `ack ${chat.marker}`) {
                    throw Error(`chat readback mismatch for ${handle}`);
                }
                lastMarkers.set(handle, { settings: settings.marker, chat: chat.marker });
            }),
            ...Array.from({ length: wave % 5 === 0 ? 32 : 8 }, (_, i) =>
                staticCheck(sessions.get(handles[i % handles.length]), i + wave)),
        ]);
        const faults = ops.filter(result => result.status === 'rejected');
        if (faults.length) throw Error(faults.map(result => String(result.reason)).join('; '));
        if (wave === 1 || wave % 15 === 0) {
            await verifyIsolation({ dataRoot: subject.dataRoot, handles, lastMarkers });
            await verifyServedSettings({ sessions, handles, lastMarkers });
            report.http += handles.length;
            report.diskClosures += handles.length;
        }
        const observation = observe(`wave ${wave}`);
        report.maxGapSeconds = Math.max(report.maxGapSeconds, observation.gap / 1000);
        last = start + observation.monotonicMs;
        report.waves = wave;
        if (wave === 1 || wave % 15 === 0) {
            const identity = await readKernelSubject(subject.child.pid);
            if (!sameKernelSubject(report.subject, identity)) throw Error('soak subject identity changed');
            const proc = await fs.readFile(`/proc/${subject.child.pid}/status`, 'utf8');
            const rssKiB = Number(proc.match(/^VmRSS:\s+(\d+)/m)?.[1]);
            if (!Number.isInteger(rssKiB) || rssKiB <= 0) throw Error('missing process RSS');
            const fds = (await fs.readdir(`/proc/${subject.child.pid}/fd`)).length;
            report.samples.push({ wave, ...identity, rssKiB, fds, workSeconds: observation.monotonicMs / 1000, workWallSeconds: observation.wallMs / 1000 });
            await checkpoint();
        }
        if (observation.complete) {
            report.workSeconds = observation.monotonicMs / 1000;
            report.workWallSeconds = observation.wallMs / 1000;
            break;
        }
        await sleep(600);
    }
    verifySource();
    if (qualification && !meetsQualificationDuration(report.workSeconds, report.workWallSeconds)) {
        throw Error(`qualification recorded less than ${qualificationMinimumSeconds} seconds on a workload clock`);
    }
    const missingStatic = Object.entries(report.staticCoverage).filter(([, count]) => count === 0);
    if (missingStatic.length) {
        throw Error(`static coverage incomplete: ${missingStatic.map(([key]) => key).join(', ')}`);
    }
    if (sha256(await fs.readFile(binary)) !== inputHash || sha256(await fs.readFile(subject.installPath)) !== inputHash) {
        throw Error('binary identity changed');
    }
    await verifyIsolation({ dataRoot: subject.dataRoot, handles, lastMarkers });
    await verifyServedSettings({ sessions, handles, lastMarkers });
    report.http += handles.length;
    report.diskClosures += handles.length;
    const finalObservation = observe('finish');
    report.maxGapSeconds = Math.max(report.maxGapSeconds, finalObservation.gap / 1000);
    if (subject.child.exitCode !== null) throw Error('subject exited before requested stop');
    const finalIdentity = await readKernelSubject(subject.child.pid);
    if (!sameKernelSubject(report.subject, finalIdentity)) throw Error('soak subject changed before stop');
    const stop = await stopSubject(subject);
    if (stop.stopMode !== 'sigterm' || subject.child.exitCode !== 0) throw Error(`unclean stop: ${stop.stopMode}/${subject.child.exitCode}`);
    // Re-open and parse the actual stored data after the process has exited.
    const persistence = await verifyIsolation({ dataRoot: subject.dataRoot, handles, lastMarkers });
    const installedHash = sha256(await fs.readFile(subject.installPath));
    if (installedHash !== inputHash) throw Error('installed binary changed after shutdown');
    const bootHashAfterStop = await readBootHash();
    if (bootHashAfterStop !== finalIdentity.bootHash) throw Error('kernel boot changed across shutdown');
    report.finish = { wave: report.waves, stopMode: stop.stopMode, exitCode: subject.child.exitCode,
        ...finalIdentity, bootHashAfterStop, installedHash, persistence: persistence.perUser };
    subject = null;
    report.status = 'passed';
    report.qualifiedSoak = qualification;
} catch (error) {
    report.status = 'failed';
    report.errors.push(String(error));
    // Check the workspace before stopping the child or deleting any scratch files.
    report.failureVolumes = await sampleSoakVolumes(subject?.dataRoot ?? work, path.dirname(path.resolve(output)));
    console.error(error);
    process.exitCode = 1;
} finally {
    if (subject) await stopSubject(subject);
    await checkpoint();
    await fs.rm(work, { recursive: true, force: true });
}
