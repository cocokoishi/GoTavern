#!/usr/bin/env node
// Probe a fresh pinned SillyTavern runtime without writing to its source checkout.

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import process from 'node:process';

const requestedMode = process.argv[4] ?? 'fresh-start';
// Isolate the custom-page contract: no fresh-start callbacks, proxy headers or library seed.
if (['custom-404-1.19.0', 'custom-404-1.19.1'].includes(requestedMode)) {
    if (process.argv.length !== 5) throw Error('expected checkout, empty output root and exact custom-404 mode');
    const { recordCustom404 } = await import('./lib/custom-404.mjs');
    await recordCustom404(process.argv[2], process.argv[3], requestedMode.slice('custom-404-'.length));
    process.exit(0);
}
const scoped191 = requestedMode === 'fresh-start-1.19.1';
const PINNED_COMMIT = scoped191 ? '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' : '06bde939fb1e9c4c8d8641d810f0a916b5bce127';
const PINNED_VERSION = scoped191 ? '1.19.1' : '1.19.0';
// @gotavern-oracle: this declaration is read by tools/build-generated-lib.mjs,
// which auto-discovers probes so that adding one needs no edit there.
// @gotavern-oracle: fixture=sillytavern-1.19.0-fresh-start.json label="fresh-start"
// @gotavern-oracle: fixture=sillytavern-1.19.0-custom-404.json label="custom 404" args=custom-404
// Pinned src/util.js:149 reports /version's gitRevision with
// `git rev-parse --short HEAD`, whose abbreviation length is derived from the
// checkout's object database (git's core.abbrev=auto): a full clone yields 9
// characters while CI's fetch-depth 1 checkout yields 7. That changes the
// recorded /version body, content-length and ETag per host. Forcing the length
// makes the pinned server report the same revision everywhere, so the
// observation is host independent without rewriting any recorded value.
const PINNED_GIT_ENVIRONMENT = {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.abbrev',
    GIT_CONFIG_VALUE_0: '9',
};
const sourceRoot = path.resolve(process.argv[2] ?? '');
const outputRoot = path.resolve(process.argv[3] ?? '');
const probeMode = scoped191 ? 'fresh-start' : requestedMode;
if (!process.argv[2] || !process.argv[3] || !['fresh-start', 'custom-404'].includes(probeMode) || process.argv.length > 5) {
    console.error('usage: node tools/probe-node-reference.mjs <pinned-source-clone> <gotavern-root> [fresh-start|custom-404|fresh-start-1.19.1]');
    process.exit(2);
}

const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRoot, encoding: 'utf8' }).trim();
if (sourceCommit !== PINNED_COMMIT) throw new Error(`upstream checkout is ${sourceCommit}; expected ${PINNED_COMMIT}`);
if (scoped191) {
    const git = (...args) => execFileSync('git', args, { cwd: sourceRoot, encoding: 'utf8' }).trim();
    if (git('status', '--porcelain', '--untracked-files=no') || git('rev-parse', '--abbrev-ref', 'HEAD') !== 'release') {
        throw new Error('the 1.19.1 capture needs a clean upstream checkout on branch release');
    }
}

const sourceRequire = createRequire(path.join(sourceRoot, 'server.js'));
const ipMatching = sourceRequire('ip-matching');
const whitelistPatternCases = [
    { pattern: '192.0.2.4', ip: '192.0.2.4' },
    { pattern: '192.0.2.4', ip: '192.0.2.5' },
    { pattern: '192.000.002.004', ip: '192.0.2.4' },
    { pattern: '192.0.2.0/24', ip: '192.0.2.250' },
    { pattern: '192.0.2.0/ 24 ', ip: '192.0.2.25' },
    { pattern: '192.0.2.0/0x18', ip: '192.0.2.25' },
    { pattern: '2001:db8::/32', ip: '2001:db8:1::42' },
    { pattern: '10.1.2.0/255.255.0.255', ip: '10.1.99.0' },
    { pattern: '2001:db8:abcd::/ffff:ffff:ffff::', ip: '2001:db8:abcd:ffff::42' },
    { pattern: '198.51.100.10-198.51.100.20', ip: '198.51.100.15' },
    { pattern: '198.51.100.10-198.51.100.20', ip: '198.51.100.21' },
    { pattern: '10.2.*.4', ip: '10.2.99.4' },
    { pattern: '2001:db8:*::2', ip: '2001:db8:abcd::2' },
    { pattern: '::ffff:192.0.2.1', ip: '::ffff:192.0.2.1' },
    { pattern: '192.0.2.0/0', ip: '203.0.113.25' },
].map(item => ({ ...item, matches: ipMatching.matches(item.ip, ipMatching.getMatch(item.pattern)) }));

const runtimeRoot = mkdtempSync(path.join(os.tmpdir(), 'gotavern-node-oracle-'));
const dataRoot = path.join(runtimeRoot, 'data');
const configPath = path.join(runtimeRoot, 'config.yaml');
const custom404Content = '<!doctype html><html><body>Custom 404 from pinned probe.</body></html>\n';
const expectedLibPath = path.join(process.env.GOTAVERN_RECORDING_SOURCE ?? outputRoot, 'upstream', 'generated', 'lib.js');
const expectedLibHash = createHash('sha256').update(readFileSync(expectedLibPath)).digest('hex');
const logs = [];
let child;

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

function stableHeaders(response) {
    return Object.fromEntries([...response.headers.entries()]
        .filter(([name]) => !['connection', 'date', 'keep-alive', 'x-response-time'].includes(name))
        .sort(([left], [right]) => left.localeCompare(right)));
}

function safeCleanup() {
    const resolved = path.resolve(runtimeRoot);
    const parent = path.resolve(os.tmpdir());
    if (path.dirname(resolved).toLowerCase() !== parent.toLowerCase()
        || !path.basename(resolved).startsWith('gotavern-node-oracle-')) {
        throw new Error(`refusing to remove unexpected runtime path: ${resolved}`);
    }
    rmSync(resolved, { recursive: true, force: true });
}

async function choosePort() {
    const server = net.createServer();
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    return port;
}

function snapshotTree(root, relativeRoot = '') {
    const result = [];
    const absolute = path.join(root, relativeRoot);
    for (const entry of readdirSync(absolute, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const relative = path.posix.join(relativeRoot.replaceAll(path.sep, '/'), entry.name);
        const normalizedRelative = relative.replace(/(settings_[^/]+_)\d{8}-\d{6}(?=\.json$)/, '$1<timestamp>');
        const full = path.join(root, relative);
        if (entry.isDirectory()) {
            result.push({ path: normalizedRelative, type: 'directory' });
            result.push(...snapshotTree(root, relative));
            continue;
        }
        if (!entry.isFile()) {
            result.push({ path: normalizedRelative, type: 'special' });
            continue;
        }
        const bytes = statSync(full).size;
        if (relative === 'cookie-secret.txt') {
            result.push({ path: normalizedRelative, type: 'file', bytes, normalized: 'generated secret value omitted' });
        } else if (relative.startsWith('_storage/')) {
            result.push({ path: normalizedRelative, type: 'file', bytes, normalized: 'account-store bytes can contain generated timestamps' });
        } else if (relative.startsWith('_webpack/') && !relative.endsWith('/output/lib.js')) {
            result.push({ path: normalizedRelative, type: 'file', normalized: 'Webpack cache is runtime-generated; size and contents vary between starts' });
        } else if (relative === 'stats.json' || relative.endsWith('/stats.json')) {
            result.push({ path: normalizedRelative, type: 'file', bytes, normalized: 'startup statistics are time-dependent' });
        } else {
            result.push({ path: normalizedRelative, type: 'file', bytes, sha256: sha256(readFileSync(full)) });
        }
    }
    return result;
}

function persistedUserRecords() {
    const directory = path.join(dataRoot, '_storage');
    return readdirSync(directory, { withFileTypes: true })
        .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
        .sort((left, right) => left.name.localeCompare(right.name))
        .map(entry => ({
            path: `_storage/${entry.name}`,
            record: JSON.parse(readFileSync(path.join(directory, entry.name), 'utf8')),
        }))
        .filter(item => typeof item.record.key === 'string' && item.record.key.startsWith('user:'))
        .map(item => {
            if (item.record.value && Number.isFinite(item.record.value.created)) {
                item.record.value.created = '<timestamp>';
            }
            return item;
        });
}

function startupDirectories(userDirectoryTemplate, publicDirectories) {
    const user = Object.entries(userDirectoryTemplate).map(([key, relative]) => {
        const absolute = path.join(dataRoot, 'default-user', relative);
        if (!statSync(absolute).isDirectory()) throw new Error(`missing pinned user directory ${absolute}`);
        return { key, path: path.relative(dataRoot, absolute).replaceAll(path.sep, '/') };
    });
    const publicPaths = Object.entries(publicDirectories).map(([key, relative]) => {
        const absolute = path.join(sourceRoot, relative);
        if (!statSync(absolute).isDirectory()) throw new Error(`missing pinned public directory ${absolute}`);
        return { key, path: path.relative(sourceRoot, absolute).replaceAll(path.sep, '/') };
    });
    return { user, public: publicPaths };
}

function seededContentEntries(entries) {
    return entries.filter(entry => {
        const relative = entry.path;
        if (relative === 'content.log' || relative === 'default-user/content.log') return true;
        if (relative === '_css' || relative.startsWith('_css/') || relative === '_errors' || relative.startsWith('_errors/')) return true;
        if (!relative.startsWith('default-user/')) return false;
        return relative !== 'default-user/stats.json'
            && relative !== 'default-user/backups'
            && !relative.startsWith('default-user/backups/')
            && !relative.endsWith('/.migrated');
    }).sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
}

async function stopServer() {
    if (!child || child.exitCode !== null) return;
    child.kill('SIGINT');
    await Promise.race([
        new Promise(resolve => child.once('exit', resolve)),
        new Promise(resolve => setTimeout(resolve, 5000)),
    ]);
    if (child.exitCode === null) child.kill();
}

async function getResponse(url, method = 'GET', headers = {}) {
    const response = await fetch(url, { method, headers, redirect: 'manual', signal: AbortSignal.timeout(10000) });
    const body = new Uint8Array(await response.arrayBuffer());
    return { response, body };
}

try {
    mkdirSync(dataRoot, { recursive: true });
    if (probeMode === 'custom-404') {
        const errorPagePath = path.join(dataRoot, '_errors', 'url-not-found.html');
        mkdirSync(path.dirname(errorPagePath), { recursive: true });
        writeFileSync(errorPagePath, custom404Content);
    }
    const port = await choosePort();
    const origin = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [
        'server.js',
        '--configPath', configPath,
        '--dataRoot', dataRoot,
        '--listenAddressIPv4', '127.0.0.1',
        '--enableIPv4', 'true',
        '--enableIPv6', 'false',
        '--listen', 'false',
        '--port', String(port),
        '--browserLaunchEnabled', 'false',
        '--heartbeatInterval', '0',
    ], { cwd: sourceRoot, env: { ...process.env, NODE_ENV: 'test', ...PINNED_GIT_ENVIRONMENT }, stdio: ['ignore', 'pipe', 'pipe'] });

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => logs.push(chunk));
    child.stderr.on('data', chunk => logs.push(chunk));

    let versionObservation;
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
        if (child.exitCode !== null) throw new Error(`pinned server exited before becoming ready:\n${logs.join('').slice(-12000)}`);
        try {
            const { response, body } = await getResponse(`${origin}/version`);
            if (response.status === 200 && response.headers.get('content-type')?.includes('application/json')) {
                const version = JSON.parse(Buffer.from(body).toString('utf8'));
                if (version.pkgVersion !== PINNED_VERSION || !String(version.agent).startsWith(`SillyTavern:${PINNED_VERSION}:`)) {
                    throw new Error(`unexpected /version payload: ${JSON.stringify(version)}`);
                }
                versionObservation = {
                    status: response.status,
                    contentType: response.headers.get('content-type'),
                    body: version,
                };
                break;
            }
        } catch (error) {
            if (error.message.startsWith('unexpected /version payload')) throw error;
        }
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    if (!versionObservation) throw new Error(`pinned server did not become ready within 180 seconds:\n${logs.join('').slice(-12000)}`);

    const rootResult = await getResponse(`${origin}/`);
    if (rootResult.response.status !== 200 || !rootResult.response.headers.get('content-type')?.includes('text/html')) {
        throw new Error(`unexpected root response: ${rootResult.response.status} ${rootResult.response.headers.get('content-type')}`);
    }
    const libraryResult = await getResponse(`${origin}/lib.js`);
    if (libraryResult.response.status !== 200) throw new Error(`unexpected /lib.js status: ${libraryResult.response.status}`);
    const libraryHash = sha256(libraryResult.body);
    if (libraryHash !== expectedLibHash) throw new Error(`/lib.js digest ${libraryHash} differs from the vendored generated library ${expectedLibHash}`);
    const notFoundURL = `${origin}/__gotavern_missing_route__`;
    const notFoundResult = await getResponse(notFoundURL);
    const notFoundHeadResult = await getResponse(notFoundURL, 'HEAD');
    const callbackPath = '/callback/openrouter?code=a%2Fb&state=probe+state';
    const callbackResult = await getResponse(`${origin}${callbackPath}`);
    const callbackHTMLResult = await getResponse(`${origin}${callbackPath}`, 'GET', { Accept: 'text/html' });
    const loginPath = '/login?noauto=1';
    const loginResult = await getResponse(`${origin}${loginPath}`);
    const loginHTMLResult = await getResponse(`${origin}${loginPath}`, 'GET', { Accept: 'text/html' });
    const whitelistBlockedResult = await getResponse(`${origin}/version`, 'GET', { 'X-Real-IP': '198.51.100.42' });
    const whitelistPriorityResult = await getResponse(`${origin}/version`, 'GET', {
        'X-Real-IP': '127.0.0.1',
        'X-Forwarded-For': '198.51.100.42',
    });

    await stopServer();
    const { USER_DIRECTORY_TEMPLATE, PUBLIC_DIRECTORIES } = await import(pathToFileURL(path.join(sourceRoot, 'src', 'constants.js')).href);
    const dataRootTree = snapshotTree(dataRoot);
    const freshStartFixture = {
        schemaVersion: 1,
        baseline: { version: PINNED_VERSION, commit: PINNED_COMMIT },
        probe: 'empty runtime HTTP and startup-tree smoke observation',
        normalization: {
            'data/cookie-secret.txt': 'generated secret value is omitted; path and size are retained',
            'data/_storage/**': 'account store paths and sizes are retained; user record values are recorded with only generated created timestamps normalized',
            'data/_webpack/** except output/lib.js': 'Webpack cache artifacts are runtime-generated; paths are retained while size and contents are omitted',
            'data/<handle>/stats.json': 'startup statistics are time-dependent; path and size are retained',
            'data/<handle>/backups/settings_<handle>_<timestamp>.json': 'the upstream startup backup name contains a local timestamp; path is normalized and content hash is retained',
        },
        security: {
            whitelistPatternMatches: whitelistPatternCases,
        },
        http: {
            observed: true,
            requests: [
                { method: 'GET', path: '/version' },
                { method: 'GET', path: '/' },
                { method: 'GET', path: '/lib.js' },
                { method: 'GET', path: '/__gotavern_missing_route__' },
                { method: 'HEAD', path: '/__gotavern_missing_route__' },
                { method: 'GET', path: callbackPath },
                { method: 'GET', path: callbackPath, headers: { Accept: 'text/html' } },
                { method: 'GET', path: loginPath },
                { method: 'GET', path: loginPath, headers: { Accept: 'text/html' } },
                { method: 'GET', path: '/version', headers: { 'X-Real-IP': '198.51.100.42' }, expectedStatus: 403 },
                { method: 'GET', path: '/version', headers: { 'X-Real-IP': '127.0.0.1', 'X-Forwarded-For': '198.51.100.42' }, expectedStatus: 200 },
            ],
            responses: {
                '/version': versionObservation,
                '/': {
                    status: rootResult.response.status,
                    contentType: rootResult.response.headers.get('content-type'),
                    bytes: rootResult.body.byteLength,
                    sha256: sha256(rootResult.body),
                },
                '/lib.js': {
                    status: libraryResult.response.status,
                    contentType: libraryResult.response.headers.get('content-type'),
                    bytes: libraryResult.body.byteLength,
                    sha256: libraryHash,
                },
                '/__gotavern_missing_route__': {
                    headers: stableHeaders(notFoundResult.response),
                    status: notFoundResult.response.status,
                    contentType: notFoundResult.response.headers.get('content-type'),
                    bytes: notFoundResult.body.byteLength,
                    sha256: sha256(notFoundResult.body),
                },
                'HEAD /__gotavern_missing_route__': {
                    headers: stableHeaders(notFoundHeadResult.response),
                    status: notFoundHeadResult.response.status,
                    contentType: notFoundHeadResult.response.headers.get('content-type'),
                    contentLength: notFoundHeadResult.response.headers.get('content-length'),
                    bytes: notFoundHeadResult.body.byteLength,
                    sha256: sha256(notFoundHeadResult.body),
                },
                [`GET ${callbackPath}`]: {
                    headers: stableHeaders(callbackResult.response),
                    status: callbackResult.response.status,
                    location: callbackResult.response.headers.get('location'),
                    contentType: callbackResult.response.headers.get('content-type'),
                    contentLength: callbackResult.response.headers.get('content-length'),
                    bytes: callbackResult.body.byteLength,
                    sha256: sha256(callbackResult.body),
                    body: Buffer.from(callbackResult.body).toString('utf8'),
                },
                [`GET ${callbackPath} (Accept: text/html)`]: {
                    headers: stableHeaders(callbackHTMLResult.response),
                    status: callbackHTMLResult.response.status,
                    location: callbackHTMLResult.response.headers.get('location'),
                    contentType: callbackHTMLResult.response.headers.get('content-type'),
                    contentLength: callbackHTMLResult.response.headers.get('content-length'),
                    bytes: callbackHTMLResult.body.byteLength,
                    sha256: sha256(callbackHTMLResult.body),
                    body: Buffer.from(callbackHTMLResult.body).toString('utf8'),
                },
                [`GET ${loginPath}`]: {
                    headers: stableHeaders(loginResult.response),
                    status: loginResult.response.status,
                    location: loginResult.response.headers.get('location'),
                    contentType: loginResult.response.headers.get('content-type'),
                    contentLength: loginResult.response.headers.get('content-length'),
                    bytes: loginResult.body.byteLength,
                    sha256: sha256(loginResult.body),
                    body: Buffer.from(loginResult.body).toString('utf8'),
                },
                [`GET ${loginPath} (Accept: text/html)`]: {
                    headers: stableHeaders(loginHTMLResult.response),
                    status: loginHTMLResult.response.status,
                    location: loginHTMLResult.response.headers.get('location'),
                    contentType: loginHTMLResult.response.headers.get('content-type'),
                    contentLength: loginHTMLResult.response.headers.get('content-length'),
                    bytes: loginHTMLResult.body.byteLength,
                    sha256: sha256(loginHTMLResult.body),
                    body: Buffer.from(loginHTMLResult.body).toString('utf8'),
                },
                'GET /version (X-Real-IP: 198.51.100.42)': {
                    headers: stableHeaders(whitelistBlockedResult.response),
                    status: whitelistBlockedResult.response.status,
                    contentType: whitelistBlockedResult.response.headers.get('content-type'),
                    bytes: whitelistBlockedResult.body.byteLength,
                    sha256: sha256(whitelistBlockedResult.body),
                    body: Buffer.from(whitelistBlockedResult.body).toString('utf8'),
                },
                'GET /version (X-Real-IP priority)': {
                    headers: stableHeaders(whitelistPriorityResult.response),
                    status: whitelistPriorityResult.response.status,
                    contentType: whitelistPriorityResult.response.headers.get('content-type'),
                    bytes: whitelistPriorityResult.body.byteLength,
                    sha256: sha256(whitelistPriorityResult.body),
                    body: Buffer.from(whitelistPriorityResult.body).toString('utf8'),
                },
            },
        },
        provider: { observed: false, reason: 'this smoke scenario sends no generation request' },
        providerResponse: { observed: false, reason: 'this smoke scenario sends no generation request' },
        browserEvents: { observed: false, reason: 'this smoke scenario does not run a browser' },
        filesystem: {
            observed: true,
            config: {
                bytes: statSync(configPath).size,
                sha256: sha256(readFileSync(configPath)),
            },
            dataRoot: dataRootTree,
            seededContent: seededContentEntries(dataRootTree),
            userStore: {
                observed: true,
                implementation: 'node-persist@4.0.4; SHA-256 key filenames; ttl disabled',
                userRecords: persistedUserRecords(),
            },
            startupDirectories: startupDirectories(USER_DIRECTORY_TEMPLATE, PUBLIC_DIRECTORIES),
        },
    };
    const outputDirectory = path.join(outputRoot, 'tests', 'oracle');
    mkdirSync(outputDirectory, { recursive: true });
    const fixture = probeMode === 'custom-404'
        ? {
            schemaVersion: 1,
            baseline: { version: PINNED_VERSION, commit: PINNED_COMMIT },
            probe: 'pinned server startup preserves and serves a data-root custom 404 page',
            source: 'src/users.js: migratePublicOverrides; src/endpoints/content-manager.js: seedContent; src/server-main.js: apply404Middleware',
            inputs: { content: custom404Content },
            response: {
                headers: stableHeaders(notFoundResult.response),
                status: notFoundResult.response.status,
                contentType: notFoundResult.response.headers.get('content-type'),
                contentLength: notFoundResult.response.headers.get('content-length'),
                bytes: notFoundResult.body.byteLength,
                sha256: sha256(notFoundResult.body),
                body: Buffer.from(notFoundResult.body).toString('utf8'),
            },
        }
        : freshStartFixture;
    const outputFile = path.join(outputDirectory, scoped191 ? '1.19.1/fresh-start.json'
        : probeMode === 'custom-404' ? 'sillytavern-1.19.0-custom-404.json'
            : 'sillytavern-1.19.0-fresh-start.json');
    mkdirSync(path.dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, `${JSON.stringify(fixture, null, 2)}\n`);
    console.log(`Wrote ${path.relative(outputRoot, outputFile)} from the pinned Node server`);
} finally {
    await stopServer();
    safeCleanup();
}
