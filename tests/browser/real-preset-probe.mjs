// Load a preset file through the stock UI. Observe the active order,
// generate once, append one enabled prompt with the public Helper API,
// and capture the next generation on the same chat and peer. The two
// public fixtures contain synthetic markers and disabled script stubs.
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const playwrightModule = await import('@playwright/test');
const chromium = playwrightModule.chromium ?? playwrightModule.default?.chromium;
import { connectHelperPeer, openHelperChat, waitForHelperReady } from './helper-chat.mjs';
import { selectFilePreset } from './file-preset.mjs';
import { peerFields } from './peer-fields.mjs';
import { seedLegConfig } from './seed-leg-config.mjs';
import { ensurePinnedExtensionInstalled } from './install-pinned-extension.mjs';
import { pinnedExtension } from './pinned-extensions.mjs';
import { allocatePort } from './port-lease.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

function argumentValue(name, fallback = null) {
    const index = process.argv.indexOf(name);
    if (index < 0) return fallback;
    const value = process.argv[index + 1];
    return value === undefined ? fallback : value;
}

function freePort() {
    // CONTROLLED-RANGE LEASE, NOT bind(0). tests/browser/port-lease.mjs records the measured defect:
    // a port chosen by binding 0, closed, and handed to a process spawned later can be taken in between,
    // and the probe then drives the wrong process (Browser differential 41388200223).
    return allocatePort();
}

async function waitForServer(url, deadlineMs = 120000) {
    const deadline = Date.now() + deadlineMs;
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url);
            if (response.ok) return true;
        } catch {
            // not up yet
        }
        await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error(`${url} did not answer within ${deadlineMs} ms`);
}

// One request in, one recorded exchange out; CORS answered because the browser posts to the peer directly.
function startCapturePeer() {
    const requests = [];
    const server = http.createServer((request, response) => {
        const chunks = [];
        request.on('data', chunk => chunks.push(chunk));
        request.on('end', () => {
            const body = Buffer.concat(chunks);
            if (request.method === 'OPTIONS') {
                response.writeHead(204, {
                    'access-control-allow-origin': '*',
                    'access-control-allow-headers': request.headers['access-control-request-headers'] ?? '*',
                    'access-control-allow-methods': 'GET,POST,OPTIONS',
                    'access-control-max-age': '600',
                });
                response.end();
                return;
            }
            requests.push({
                method: request.method,
                fields: peerFields(request),
                path: request.url,
                contentType: request.headers['content-type'] ?? null,
                byteLength: body.length,
                sha256: createHash('sha256').update(body).digest('hex'),
                body: body.toString('utf8'),
            });
            const headers = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };
            if (request.method === 'GET' && /models/.test(request.url ?? '')) {
                response.writeHead(200, headers);
                response.end(JSON.stringify({ object: 'list', data: [{ id: 'probe-model', object: 'model' }] }));
                return;
            }
            response.writeHead(200, headers);
            response.end(JSON.stringify({
                id: 'chatcmpl-preset-probe',
                object: 'chat.completion',
                created: 1730000000,
                model: 'probe-model',
                choices: [{ index: 0, message: { role: 'assistant', content: 'REAL-PRESET-REPLY' }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
            }));
        });
    });
    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => resolve({
            port: server.address().port,
            requests,
            close: () => new Promise(done => server.close(done)),
        }));
    });
}

const presetArgument = argumentValue('--preset');
// ABSOLUTE, BEFORE ANYTHING ELSE USES IT. The pinned leg runs this file with its CWD set to the reference
// checkout (run-against-pinned.mjs), so a repository-relative --preset resolved against the WRONG tree and the
// leg died on ENOENT opening tests/browser/fixtures/real/preset-a.json (run 40270440594). Resolving here means
// no caller has to remember which CWD the probe will run in.
// REPO-RELATIVE means relative to THIS FILE, never to the process CWD. The pinned leg runs the probe from the
// reference checkout, and the first fix (plain path.resolve) made it worse: the workflow passes
// `tests/browser/fixtures/real/preset-b.json`, which then resolved to
// `<repo>/tests/browser/tests/browser/fixtures/real/preset-b.json` (run 40271670697). Anchoring on the probe's
// own directory removes the CWD from the question entirely.
if (!presetArgument) throw Error('--preset <fixture.json> is required');
const presetPath = path.isAbsolute(presetArgument)
    ? presetArgument
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', presetArgument);
const presetName = argumentValue('--preset-name', path.basename(presetPath, '.json'));
const expected = {
    prompts: Number(argumentValue('--expect-prompts', '0')),
    rows: Number(argumentValue('--expect-rows', '0')),
    enabled: Number(argumentValue('--expect-enabled', '0')),
};
const external = Boolean(process.env.PROBE_BASE_URL);
const dataRoot = path.resolve(argumentValue('--data-root') ?? await fs.mkdtemp(path.join(process.env.TEMP ?? '/tmp', 'gotavern-real-preset-')));
const reportPath = path.resolve(argumentValue('--report', path.join(here, `real-preset-${presetName}-leg.json`)));
const fixtureBytes = await fs.readFile(presetPath);

// THE GENERATION ENTRY IS THE EXTENSION, NOT A CLICK. Measured in run 40269030050: a synthetic click on
// #send_but left the textarea holding the text and EMPTYED the chat (messages 2 -> 0), i.e. the frontend
// switched session instead of sending; the helper lane's generateRaw has already been proven to reach a
// peer on both subjects, so the real-preset capture uses the same entry rather than repairing a click.
const extension = pinnedExtension('tavern-helper');
const installed = await ensurePinnedExtensionInstalled(dataRoot, extension);
const fixture = JSON.parse(fixtureBytes);

// THE PRESET ENTERS THE TREE THE WAY A USER'S PRESET DOES: as a file the preset manager lists.
const presetDirectory = path.join(dataRoot, 'default-user', 'OpenAI Settings');
await fs.mkdir(presetDirectory, { recursive: true });
const presetTarget = path.join(presetDirectory, `${presetName}.json`);
await fs.writeFile(presetTarget, fixtureBytes);

const port = await freePort();
let server = null;
if (!external) {
    const binarySetting = process.env.GOTAVERN_BINARY ?? '';
    if (!binarySetting) throw new Error('GOTAVERN_BINARY is required for the GoTavern leg');
    const binary = path.join(dataRoot, process.platform === 'win32' ? 'gotavern.exe' : 'gotavern');
    if (binary !== path.resolve(binarySetting)) await fs.copyFile(binarySetting, binary);
    await fs.cp(path.join(repoRoot, 'upstream', 'tokenizers'), path.join(dataRoot, 'src', 'tokenizers'), { recursive: true });
    await seedLegConfig(dataRoot);
    server = spawn(binary, ['start', '--port', String(port), '--dataRoot', dataRoot, '--configPath', path.join(dataRoot, 'config.yaml'), '--browserLaunchEnabled', 'false'], { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', () => {});
    server.stderr.on('data', () => {});
}

const baseURL = process.env.PROBE_BASE_URL ?? `http://127.0.0.1:${port}`;

const report = {
    schemaVersion: 2,
    variant: presetName,
    extensionRevision: installed.revision,
    answers: [],
    mainNavigations: [],
    question: 'Does each loaded preset and its in-use edit produce the same request as pinned Node?',
    subject: external ? 'pinned' : 'gotavern',
    preset: {
        name: presetName,
        file: path.basename(presetPath),
        bytes: fixtureBytes.length,
        sha256: createHash('sha256').update(fixtureBytes).digest('hex'),
        plantedAt: 'default-user/OpenAI Settings/<name>.json',
    },
    expected,
    steps: [],
    structure: null,
    connection: null,
    peerRequests: [],
    console: [],
    pageErrors: [],
    failure: null,
};

function step(name, ok, detail = null) {
    report.steps.push({ name, ok, detail });
    if (!ok && !report.failure) report.failure = `${name}: ${detail ?? 'failed'}`;
    return ok;
}

const peer = await startCapturePeer();
let browser;
try {
    await waitForServer(`${baseURL}/version`);
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    page.on('framenavigated', frame => {
        if (frame === page.mainFrame()) report.mainNavigations.push({
            path: new URL(frame.url()).pathname, step: report.steps.at(-1)?.name ?? 'start',
        });
    });
    page.on('pageerror', error => report.pageErrors.push(String(error?.message ?? error).slice(0, 300)));
    page.on('console', message => report.console.push({ type: message.type(), text: String(message.text()).slice(0, 400) }));
    await page.route('**://testingcf.jsdelivr.net/**', route => route.abort());

    await page.goto(`${baseURL}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction('document.getElementById("preloader") === null', null, { timeout: 120000 });
    step('page-loaded', true);

    const ready = await page.evaluate(async () => {
        const script = await import('./script.js');
        const started = performance.now();
        while (performance.now() - started < 60000) {
            if (script.settingsReady) return true;
            const onboarding = document.querySelector('.popup .onboarding');
            if (onboarding) {
                const input = onboarding.closest('.popup')?.querySelector('.popup-input');
                if (input) {
                    input.value = 'Probe User';
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                }
                onboarding.closest('.popup')?.querySelector('.popup-button-ok')?.click();
            }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        return false;
    });
    step('settings-ready', ready === true, 'script.js settingsReady');

    // 1. LOAD THE REAL PRESET through the frontend's own control, and await its own completion promise.
    await waitForHelperReady(page);
    const loaded = await selectFilePreset(page, presetName, fixture, report.answers);
    report.structure = loaded;
    const structureOk = loaded.ok && loaded.prompts === expected.prompts
        && loaded.rows === expected.rows && loaded.enabled === expected.enabled
        && !loaded.regexAllowed && !loaded.helperAllowed;
    step('real-preset-structure', structureOk, JSON.stringify(loaded));

    Object.assign(report, await connectHelperPeer(page, baseURL, peer.port));
    step('connection-configured', report.connectionOk, JSON.stringify(report.connection));
    report.chatIdentity = await openHelperChat(page);
    step('chat-open', true, report.chatIdentity.chatId);

    report.generation = null;
    if (report.connectionOk && structureOk) {
        await page.evaluate(() => {
            window.__realPresetProbe = { marker: 'REAL_PRESET_PROBE_USER', mutation: 'Q12_PRESET_MUTATION_MARKER', done: null };
        });
        // THE PRESET ASSEMBLES THE REQUEST, OR THIS LEG PROVES NOTHING. MEASURED in run 40272833510:
        // `generateRaw({ordered_prompts})` took its own explicit prompt list, so the peer received requests that
        // carried no fixture marker at all while the preset was loaded and its structure counts were right.
        // `generate({preset_name: 'in_use'})` is the frontend's own assembly of the loaded preset, which is the
        // subject of this leg; the explicit-list call remains as a recorded fallback. Which one ran is in the
        // artefact.
        // THE SCRIPT DOES THREE THINGS, AND THE THIRD IS Q12: it generates (so the preset assembles a request),
        // then MUTATES the in-use preset through the extension's own write API, then generates again. The two
        // requests must DIFFER, and each must equal its counterpart on the other subject -- a helper that changes
        // the preset and a backend that ignores the change are both caught by the same pair of comparisons.
        //
        // `setPreset('in_use', ...)` is src/function/preset.ts:731-748: a deep merge into the LIVE preset, then
        // replacePreset -> updateOriginalPresetData, which is what the next assembly reads.
        const script = [
            "const cfg = window.parent.__realPresetProbe;",
            "const out = { first: null, mutation: null, second: null, errors: {} };",
            "try {",
            "  out.first = String(await TavernHelper.generate({ preset_name: 'in_use', user_input: cfg.marker, should_stream: false, should_silence: true })).slice(0, 80);",
            "} catch (error) { out.errors.first = String(error && error.message || error); }",
            "try {",
            // PresetPrompt takes id and position, while the on-disk shape
            // takes identifier and injection_position (preset.ts:56-88).
            "  const active = await TavernHelper.getPreset('in_use');",
            "  const before = active.prompts.map(prompt => prompt.id);",
            "  const extra = { id: 'gotavern-q12-marker', name: 'Q12', enabled: true, position: { type: 'relative' }, role: 'system', content: cfg.mutation };",
            "  await TavernHelper.setPreset('in_use', { prompts: [...active.prompts, extra] }, { render: 'immediate' });",
            "  const after = (await TavernHelper.getPreset('in_use')).prompts.map(prompt => prompt.id);",
            "  out.mutation = { before, after };",
            "} catch (error) { out.errors.mutation = String(error && error.message || error); }",
            "try {",
            "  out.second = String(await TavernHelper.generate({ preset_name: 'in_use', user_input: cfg.marker, should_stream: false, should_silence: true })).slice(0, 80);",
            "} catch (error) { out.errors.second = String(error && error.message || error); }",
            "window.parent.__realPresetProbe.done = out;",
        ].join('\n');
        await page.evaluate(content => {
            window.TavernHelper.replaceScriptTrees([{
                type: 'script',
                enabled: true,
                name: 'real-preset-probe-script',
                id: 'real-preset-probe-script',
                content,
                button: { enabled: true, buttons: [{ name: 'probe', visible: true }] },
            }], { type: 'global' });
        }, script);
        const deadline = Date.now() + 90000;
        let outcome = null;
        while (Date.now() < deadline) {
            outcome = await page.evaluate(() => window.__realPresetProbe?.done ?? null);
            if (outcome) break;
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        report.generation = { outcome, peerRequests: peer.requests.length };
        step('generation-completed', outcome !== null && Object.keys(outcome.errors).length === 0, JSON.stringify(report.generation));
    }
    step('peer-reached', peer.requests.length > 0, peer.requests.length + ' requests');
} catch (error) {
    report.failure = report.failure ?? String(error?.stack ?? error);
} finally {
    if (browser) await browser.close();
    await peer.close();
    if (server) server.kill();
    report.peerRequests = peer.requests;
    await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`${report.subject} leg: ${report.steps.map(entry => `${entry.ok ? 'ok' : 'FAIL'} ${entry.name}`).join(', ')}`);
    console.log(`report: ${reportPath}`);
    if (report.failure) console.error(`FAILURE: ${report.failure}`);
}

if (report.failure) process.exitCode = 1;
