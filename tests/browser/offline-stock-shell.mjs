// Static browser check only. It never executes frontend JavaScript, sends an API
// request, or reaches any host other than the local server used to gather bytes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { readUpstreamPin } from '../../tools/lib/upstream-pin.mjs';

const [loopback, stock, generatedLib] = process.argv.slice(2);
if (!loopback || !stock || !generatedLib || process.argv.length !== 5) {
    throw Error('usage: node offline-stock-shell.mjs http://127.0.0.1:PORT STOCK_ROOT ABSOLUTE_STOCK_LIB_PATH');
}
const inspect = new URL(loopback);
if (inspect.protocol !== 'http:' || inspect.hostname !== '127.0.0.1' || !inspect.port ||
    inspect.pathname !== '/' || inspect.search || inspect.hash || inspect.username || inspect.password) {
    throw Error('a dedicated localhost HTTP origin is required');
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const root = fileURLToPath(new URL('../..', import.meta.url));
const pin = readUpstreamPin(root);
const checkoutHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: stock, encoding: 'utf8' }).trim();
assert.equal(checkoutHead, pin.commit, 'stock checkout must match the active release');
execFileSync('git', ['diff', '--quiet', 'HEAD', '--'], { cwd: stock });
const identity = JSON.parse(await readFile(path.join(root, 'upstream/generated/build-info.json')));
assert.equal(identity.commit, pin.commit);
assert.equal(identity.packageVersion, pin.version);
const builtStockLibrary = await readFile(generatedLib);
assert.equal(sha(builtStockLibrary), identity.sha256, 'stock library must be physically generated, not the placeholder');
const files = new Map([
    ['/', ['public/index.html', 'text/html']],
    ['/style.css', ['public/style.css', 'text/css']],
    ['/script.js', ['public/script.js', 'application/javascript']],
    ['/scripts/chats.js', ['public/scripts/chats.js', 'application/javascript']],
    ['/lib.js', [null, 'application/javascript']],
]);
const stockBytes = new Map();
const goBytes = new Map();
for (const [route, [relative, type]] of files) {
    const stockBody = relative ? await readFile(path.join(stock, relative)) : builtStockLibrary;
    const r = await fetch(new URL(route, inspect), {
        headers: { 'Accept-Encoding': 'identity' }, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    assert.equal(r.status, 200, route);
    assert.match(r.headers.get('content-type') ?? '',
        type === 'application/javascript' ? /^(?:text|application)\/javascript\b/ : new RegExp('^' + type + '\\b'), route);
    const servedBody = Buffer.from(await r.arrayBuffer());
    assert.equal(sha(servedBody), sha(stockBody), route);
    stockBytes.set(route, stockBody);
    goBytes.set(route, servedBody);
}

const origin = 'http://127.0.0.1:9'; // no real server at this synthetic origin is used
const browser = await chromium.launch({
    headless: true,
    proxy: { server: origin },
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync'],
});
async function render(bytes, viewport) {
    const context = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: 'block', viewport });
    try {
        await context.route('**/*', async route => {
            const url = new URL(route.request().url());
            if (url.origin !== origin || url.search || !['/', '/style.css'].includes(url.pathname)
                || route.request().method() !== 'GET') return route.abort();
            const type = files.get(url.pathname)[1];
            await route.fulfill({
                status: 200,
                headers: {
                    'Content-Type': type + '; charset=utf-8',
                    'Content-Security-Policy': "default-src 'none'; style-src 'self' 'unsafe-inline'",
                },
                body: bytes.get(url.pathname),
            });
        });
        const page = await context.newPage();
        const response = await page.goto(origin + '/', { waitUntil: 'load', timeout: 10000 });
        assert.equal(response.status(), 200);
        const selectors = ['#sheld', '#chat', '#send_textarea', '#rm_button_create', '#rm_button_group_chats'];
        const snapshot = await page.evaluate(names => ({
            title: document.title,
            styles: Array.from(document.styleSheets, sheet => sheet.href
                ? new URL(sheet.href).pathname : '(inline)'),
            nodes: names.map(selector => {
                const node = document.querySelector(selector);
                if (!node) return null;
                const style = getComputedStyle(node);
                return [node.tagName, node.getAttribute('title'), style.display, style.position,
                    Math.round(node.getBoundingClientRect().width)];
            }),
        }), selectors);
        assert.equal(snapshot.title, 'SillyTavern');
        assert.ok(snapshot.styles.includes('/style.css'), 'primary stylesheet was not parsed');
        assert.ok(snapshot.nodes.every(Boolean), 'missing static chat, card, or group control');
        return snapshot;
    } finally {
        await context.close();
    }
}
try {
    for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
        assert.deepEqual(await render(goBytes, viewport), await render(stockBytes, viewport));
    }
    console.log(JSON.stringify({
        kind: 'offline-static-browser-shell',
        stock: pin,
        assets: [...goBytes].map(([route, value]) => ({ route, sha256: sha(value) })),
        viewports: [1280, 390],
        interactive: false,
    }));
} finally {
    await browser.close();
}
