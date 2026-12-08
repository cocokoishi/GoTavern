// Run two real servers sequentially on one disposable data tree (no browser or providers).
// Usage: node tools/scoped/check-moving-layout-handoff.mjs STOCK_CHECKOUT GOTAVERN_BINARY
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { awaitStockCsrf } from '../lib/stock-csrf-readiness.mjs';

assert.equal(process.argv.length, 4, 'expected stock checkout and GoTavern binary');
const [stock, binary] = process.argv.slice(2).map(x => realpathSync(x));
const version = JSON.parse(readFileSync(path.join(stock, 'package.json'))).version;
const pins = { '1.19.0': '06bde939fb1e9c4c8d8641d810f0a916b5bce127', '1.19.1': '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' };
const git = (...args) => execFileSync('git', ['-C', stock, ...args], { encoding: 'utf8' }).trim();
assert.ok(Object.hasOwn(pins, version));
assert.equal(git('rev-parse', 'HEAD'), pins[version]);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.ok(lstatSync(path.join(stock, 'node_modules')).isDirectory());

const wide = { name: '布局 Wide', movingUIState: { sheld: { left: '12.5px', width: '68vw' }, 'right-nav-panel': { top: '24px' } } };
const narrow = { name: '布局 Compact', movingUIState: { sheld: { left: '4px', width: '91vw' } } };
const revised = { name: narrow.name, movingUIState: { sheld: { left: '8px', width: '85vw' } } };
const dir = mkdtempSync(path.join(os.tmpdir(), 'gotavern-layout-handoff-'));
const config = path.join(dir, 'config.yaml'), data = path.join(dir, 'data');
const user = path.join(data, 'default-user');

async function launch(isNode, visit) {
    const server = createServer();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    const origin = 'http://127.0.0.1:' + port;
    const args = ['--configPath', config, '--dataRoot', data, '--port', String(port), '--listen', 'false', '--enableIPv4', 'true', '--enableIPv6', 'false', '--browserLaunchEnabled', 'false', '--heartbeatInterval', '0'];
    const child = spawn(isNode ? process.execPath : binary, isNode ? ['server.js', ...args] : args,
        { cwd: isNode ? stock : dir, stdio: 'ignore' });
    const done = once(child, 'exit');
    try {
        const session = await awaitStockCsrf({ child, origin, tail: () => '' });
        const cookie = session.headers.getSetCookie().map(s => s.split(';', 1)[0]).join('; ');
        const token = (await session.json()).token;
        assert.ok(token && cookie);
        const post = async (route, body) => {
            const r = await fetch(origin + route, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
                headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token, Cookie: cookie }, body: JSON.stringify(body) });
            assert.equal(r.status, 200, route);
            return r;
        };
        await visit({
            save: async document => assert.equal(await (await post('/api/moving-ui/save', document)).text(), 'OK'),
            check: async expected => {
                const { movingUIPresets } = await (await post('/api/settings/get', {})).json();
                assert.deepEqual(movingUIPresets.filter(v => [wide.name, narrow.name].includes(v.name)), expected);
                for (const v of expected) {
                    const bytes = readFileSync(path.join(user, 'movingUI', v.name + '.json'));
                    assert.deepEqual(bytes, Buffer.from(JSON.stringify(v, null, 4)));
                }
            },
        });
    } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill(isNode ? 'SIGINT' : 'SIGTERM');
        const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
        try { const [code, signal] = await done; assert.ok(code === 0 || signal === 'SIGTERM' || signal === 'SIGINT', 'unexpected child termination'); }
        finally { clearTimeout(timer); }
    }
}

try {
    mkdirSync(user, { recursive: true });
    writeFileSync(path.join(user, 'settings.json'), '{}');
    writeFileSync(config, 'enableUserAccounts: false\nskipContentCheck: true\nautoConnect: false\n');
    await launch(true, async ({ save, check }) => { await save(wide); await save(narrow); await check([narrow, wide]); });
    await launch(false, async ({ save, check }) => { await check([narrow, wide]); await save(revised); await check([revised, wide]); });
    await launch(true, async ({ check }) => { await check([revised, wide]); });
    assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
    console.log(`stock ${version} → Go → stock: both layouts and sorted catalog preserved after replacing one layout`);
} finally { rmSync(dir, { recursive: true, force: true }); }
