// Compare stock's own config initializer to the packaged binary. Both see
// fresh copies of one synthetic input, never an existing user's config.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';
import { awaitStockCsrf } from '../lib/stock-csrf-readiness.mjs';
import { offlineStockConfig } from './prepare-windows-stock-copy.mjs';

const [source, binaryPath, ...extra] = process.argv.slice(2);
assert.ok(source && binaryPath && !extra.length, 'usage: node check-config-array-writeback.mjs STOCK BINARY');
const stock = await fs.realpath(source);
const binary = await fs.realpath(binaryPath);
const pin = readUpstreamPin(path.resolve(import.meta.dirname, '../..'));
const git = (...args) => execFileSync('git', ['-C', stock, ...args], { encoding: 'utf8' }).trim();
assert.equal(git('rev-parse', 'HEAD'), pin.commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
const version = JSON.parse(execFileSync(binary, ['version', '--json'], { encoding: 'utf8' }));
assert.equal(version.sillytavern_version, pin.version);
assert.equal(version.sillytavern_commit, pin.commit);
const { addMissingConfigValues } = await import(pathToFileURL(path.join(stock, 'src/config-init.js')).href);
const yaml = createRequire(path.join(stock, 'package.json'))('yaml');
const defaults = offlineStockConfig(await fs.readFile(path.join(stock, 'default/config.yaml'), 'utf8')).replaceAll('\r\n', '\n');
const change = (s, needle, value) => {
    assert.equal(s.split(needle).length, 2, 'expected unique stock setting: ' + needle);
    return s.replace(needle, value);
};
const short = change(defaults, "'bg': [160, 90]", "'bg': [240]");
const avatar = change(defaults, "'avatar': [96, 144]", "'avatar': [128]");
const persona = change(defaults, "'persona': [96, 144]", "'persona': []");
const cases = [
    ['short bg', short, false],
    ['short avatar', avatar, false],
    ['empty persona', persona, false],
    ['short bg and avatar', change(short, "'avatar': [96, 144]", "'avatar': [128]"), false],
    ['short whitelist CRLF', change(defaults, 'whitelist:\n  - ::1\n  - 127.0.0.1', 'whitelist:\n  - 127.0.0.1').replaceAll('\n', '\r\n'), false],
    ['missing scalar', change(avatar, 'skipContentCheck: false\n', ''), true],
    ['missing key', change(persona, "'avatar': [96, 144], ", ''), true],
    ['legacy migration', avatar + '\nautorun: false\n', true],
];

async function launch(config, data) {
    const server = net.createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    const child = spawn(binary, ['start', '--configPath', config, '--dataRoot', data, '--port', String(port),
        '--listen', 'false', '--enableIPv4', 'true', '--enableIPv6', 'false', '--listenAddressIPv4', '127.0.0.1',
        '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0'], { cwd: path.dirname(config), stdio: ['ignore', 'pipe', 'pipe'] });
    const ended = once(child, 'exit');
    let tail = '';
    for (const pipe of [child.stdout, child.stderr]) pipe.on('data', b => tail = (tail + b).slice(-1500));
    try {
        const r = await awaitStockCsrf({ child, origin: 'http://127.0.0.1:' + port, tail: () => tail });
        assert.ok((await r.json()).token);
    } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
        const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
        try { assert.deepEqual(await ended, [0, null]); } finally { clearTimeout(timer); }
    }
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'config-array-'));
const failures = [];
try {
    for (const [name, body, rewrite] of cases) {
        const dir = path.join(root, name);
        await fs.mkdir(dir);
        const original = '# 我的注释：茶室 🐈' + (body.includes('\r\n') ? '\r\n' : '\n') + body;
        const a = path.join(dir, 'stock.yaml'), b = path.join(dir, 'config.yaml');
        for (const file of [a, b]) await fs.writeFile(file, original, 'utf8');
        let prior;
        for (const pass of [1, 2]) {
            addMissingConfigValues(a);
            await launch(b, path.join(dir, 'data'));
            const want = await fs.readFile(a, 'utf8'), got = await fs.readFile(b, 'utf8');
            assert.equal(want !== original, rewrite, name + ': unexpected stock write decision');
            if (prior) assert.equal(prior.want === want, true, name + ': stock changed on restart');
            if ((got !== original) !== rewrite || (prior && got !== prior.got)) {
                failures.push({ name, pass, expectedRewrite: rewrite, actualRewrite: got !== original });
            } else {
                assert.deepEqual(yaml.parse(got), yaml.parse(want), name + ': config semantics');
            }
            prior = { want, got };
        }
    }
    console.log(JSON.stringify({ pin, cases: cases.length, launches: 2 * cases.length, failures }));
    assert.equal(failures.length, 0, 'stock config writeback differs');
} finally {
    await fs.rm(root, { recursive: true, force: true });
}
