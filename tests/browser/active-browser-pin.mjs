// New recordings use the repository's live pin. Existing JSON fixtures carry
// their own historical provenance; never manufacture it from the current pin.
import assert from 'node:assert/strict';
import path from 'node:path';
import { readUpstreamPin } from '../../tools/lib/upstream-pin.mjs';

export const activeBrowserPin = Object.freeze(readUpstreamPin(path.resolve(import.meta.dirname, '../..')));
export const activeBrowserLabel = 'SillyTavern ' + activeBrowserPin.version + ', commit ' + activeBrowserPin.commit;

// Direct Playwright capture commands can be pointed at an arbitrary running
// server, unlike run-against-pinned. Confirm the actual version before writing.
export async function verifyCaptureHost(page, baseURL) {
    const response = await page.request.get(new URL('/version', baseURL).href, { maxRedirects: 0, timeout: 15000 });
    try {
        assert.equal(response.status(), 200, 'capture host /version unavailable');
        const { pkgVersion, gitRevision } = await response.json();
        assert.equal(pkgVersion, activeBrowserPin.version, 'wrong capture host version');
        assert.match(gitRevision, /^[0-9a-f]{7,40}$/, 'missing or malformed capture revision');
        assert.ok(activeBrowserPin.commit.startsWith(gitRevision), 'wrong capture host revision');
    } finally {
        await response.dispose();
    }
}
