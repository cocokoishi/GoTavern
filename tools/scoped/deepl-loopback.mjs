// Test-only preload for stock node-fetch 3.3.2 (src/index.js:65,94). Its
// request body and headers have already been constructed. Replace just the
// allowlisted absolute destinations, retaining separate local listeners and targets.
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';

assert.deepEqual(Object.keys(os.networkInterfaces()), ['lo']);
const peers = new Map([
    ['https://api-free.deepl.com/v2/translate', process.env.GOTAVERN_DEEPL_FREE_URL],
    ['https://api.deepl.com/v2/translate', process.env.GOTAVERN_DEEPL_PRO_URL],
]);
https.request = (input, options, callback) => {
    const url = new URL(input);
    if (url.origin === 'https://translate.yandex.net' && url.pathname === '/api/v1/tr.json/translate') {
        const local = process.env.GOTAVERN_YANDEX_TRANSLATE_URL;
        assert.match(local, /^http:\/\/127\.0\.0\.1:\d+\/api\/v1\/tr\.json\/translate$/);
        assert.equal(options.path, url.pathname + url.search);
        assert.equal(options.agent, undefined);
        return http.request(local + url.search, options, callback);
    }
    const peer = peers.get(String(input));
    assert.match(peer, /^http:\/\/127\.0\.0\.1:\d+\/v2\/translate$/, 'unexpected provider destination');
    assert.equal(options.path, '/v2/translate');
    assert.equal(options.agent, undefined);
    return http.request(peer, options, callback);
};
syncBuiltinESMExports();
