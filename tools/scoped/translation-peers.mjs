// HTTP-level checks for the five translation endpoints beside DeepL. The
// stock implementation uses node-fetch and genuine one-shot response bodies.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import http from 'node:http';

const text = 'a/b?c&d=e#f%20g + ~ 雪';
const tokens = ['hello', '東京', text];
const cases = [
    ['libre', 'without-key', { text, lang: 'zh-TW' }],
    ['libre', 'key', { text, lang: 'pt-BR' }],
    ['libre', 'array-text', { text: tokens, lang: 'zh-CN' }],
    ['libre', 'typed-target', { text, lang: ['pt-PT'] }],
    ['deeplx', 'traditional', { text, lang: 'zh-TW' }],
    ['deeplx', 'array-text', { text: tokens, lang: 'pt-BR' }],
    ['deeplx', 'typed-target', { text, lang: ['zh-CN'] }],
    ['onering', 'reserved', { text, from_lang: 'auto', to_lang: 'zh-TW', lang: 'pt-BR' }],
    ['onering', 'replace-query', { text, from_lang: 'auto', to_lang: 'pt-PT' }],
    ['lingva', 'escaped', { text, lang: 'zh-TW' }],
    ['lingva', 'ok-json', { text: 'hello', lang: 'de' }],
    ['lingva', 'error-json', { text: 'hello', lang: 'de' }, 500],
    ['lingva', 'error-text', { text: 'hello', lang: 'de' }, 500],
    ['yandex', 'chunks', { chunks: tokens, lang: 'pt-PT' }],
    ['yandex', 'string', { chunks: '茶/a+🌱', lang: 'zh-CN' }],
    ['yandex', 'noniterable', { chunks: 12, lang: 'de' }],
    ['yandex', 'empty', { chunks: [], lang: 'en' }],
    ['yandex', 'typed-target', { chunks: tokens, lang: ['zh-CN'] }],
    ['yandex', 'null-join', { chunks: tokens, lang: 'it' }],
];
const endpoints = {
    libre: ['libre_url', '/translate?lang=server%2Fone'],
    deeplx: ['deeplx_url', '/translate'],
    onering: ['oneringtranslator_url', '/translate'],
    lingva: ['lingva_url', '/api/v1'],
};
const payloads = {
    libre: { translatedText: '茶 / 你好' }, deeplx: { data: '翻译 / 雪' }, onering: { result: 'Tea!' },
    lingva: { translation: 'Hallo Welt' }, yandex: { text: ['uno', 'due', 'tre'] },
};

export async function translationPeer() {
    let pending;
    const seen = new Set();
    const server = http.createServer(async (req, res) => {
        assert.ok(pending, 'unsolicited translation request');
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const raw = Buffer.concat(chunks);
        assert.ok(raw.equals(Buffer.from(raw.toString('utf8'))));
        const headers = [];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
            const name = req.rawHeaders[i];
            let value = req.rawHeaders[i + 1];
            if (name.toLowerCase() === 'host') {
                assert.equal(value, '127.0.0.1:' + server.address().port);
                value = '<translation-peer>';
            }
            assert.ok(!['cookie', 'x-csrf-token'].includes(name.toLowerCase()));
            headers.push({ name, value });
        }
        let target = req.url;
        if (pending.route === 'yandex') {
            // translate.js:128 creates a fresh undashed UUIDv4 for each request.
            const match = target.match(/^\/api\/v1\/tr\.json\/translate\?ucid=([0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15})&srv=android&format=text$/);
            assert.ok(match && !seen.has(match[1]), 'missing, malformed or reused Yandex ucid');
            seen.add(match[1]);
            target = target.replace(match[1], '<uuid>');
        }
        pending.calls.push({ method: req.method, target, headers, body: raw.toString('utf8'),
            bodyLength: raw.length, bodySha256: createHash('sha256').update(raw).digest('hex') });
        res.writeHead(pending.status, { 'Content-Type': 'application/json' });
        res.end(pending.reply);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    return {
        yandex: origin + '/api/v1/tr.json/translate',
        close: () => {
            server.closeAllConnections();
            return new Promise(resolve => server.close(resolve));
        },
        async drive(subject, post) {
            const rows = [];
            const write = async (key, value) => assert.equal((await post('secrets/write', { key, value })).status, 200);
            const configured = new Set();
            for (const [route, label, input, status = 200] of cases) {
                const id = route + '-' + label;
                if (endpoints[route] && !configured.has(route)) {
                    const [name, suffix] = endpoints[route];
                    await write(name, origin + suffix);
                    configured.add(route);
                }
                if (id === 'libre-key') await write('libre', 'synthetic-libre-key');
                if (id === 'onering-replace-query') {
                    await write('oneringtranslator_url', origin + '/translate?text=old&other=discard#fragment');
                }
                const reply = label === 'error-text' ? 'nope' :
                    JSON.stringify(label === 'null-join' ? { text: ['uno', null, 'tre'] } : payloads[route]);
                pending = { id, route, input, status, reply, calls: [] };
                pending.response = await post('translate/' + route, input, true);
                const count = pending.calls.length;
                console.log(subject, id, pending.response.status, count);
                if (subject === 'stock') {
                    assert.equal(count, id === 'yandex-noniterable' ? 0 : 1, id + ' must reach the intended peer boundary');
                    if (count === 1 && status === 200) assert.equal(pending.response.status, 200, id);
                }
                rows.push(pending);
                pending = null;
            }
            return rows;
        },
    };
}
