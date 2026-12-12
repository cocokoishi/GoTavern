import assert from 'node:assert/strict';
import test from 'node:test';
import { activeBrowserPin, verifyCaptureHost } from './active-browser-pin.mjs';

test('direct capture accepts only current release or detached checkout identities', async () => {
    const valid = { pkgVersion: activeBrowserPin.version, gitRevision: activeBrowserPin.commit.slice(0, 9) };
    for (const [status, fields, ok] of [
        [200, {}, true], [200, { gitRevision: activeBrowserPin.commit.slice(0, 7) }, true],
        [200, { gitRevision: activeBrowserPin.commit }, true], [302, {}, false], [404, {}, false],
        [200, { pkgVersion: '0.0.0' }, false], [200, { gitRevision: '' }, false],
        [200, { gitRevision: 'invalid' }, false], [200, { gitRevision: activeBrowserPin.commit + '0' }, false],
        [200, { gitRevision: activeBrowserPin.commit.slice(0, 6) }, false], [200, { gitRevision: '00000000' }, false],
    ]) {
        let calls = 0, released = 0;
        const page = { request: { get: async (url, opts) => {
            calls++;
            assert.equal(url, 'http://127.0.0.1:8601/version');
            assert.equal(opts.maxRedirects, 0);
            return { status: () => status, json: async () => ({ ...valid, ...fields }), dispose: async () => { released++; } };
        } } };
        const checked = verifyCaptureHost(page, 'http://127.0.0.1:8601/');
        if (ok) await checked;
        else await assert.rejects(checked);
        assert.equal(calls, 1);
        assert.equal(released, 1);
    }
});
