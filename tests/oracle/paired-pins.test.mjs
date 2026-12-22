// A cross-version check of the stock captures only. The separate Go and
// browser replays must still test each observation against the candidate.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = name => readFileSync(new URL(name, import.meta.url));
const flat = 'sillytavern-1.19.0-';
const pins = ['1.19.0', '1.19.1'].map(version => {
    const { baseline } = JSON.parse(read(version + '/version-wire.json'));
    assert.equal(baseline.version, version);
    return Buffer.from('"baseline": {\n    "version": "' + version + '",\n    "commit": "' + baseline.commit + '"\n  }');
});

// Both files, including every field on these rows, are independently sealed
// by evidence-profiles.mjs. None of these rows counts as byte-identical.
const changed = new Map([
    ['account-admin.json', 'unknown delete and repeated retained-user deletion'],
    ['account-backup.json', 'new retained-user cases in three configurations'],
    ['account-session.json', 'authenticated version'],
    ['basic-auth.json', 'successful version after rate limiting'],
    ['fresh-start.json', 'version, validator and webpack cache paths'],
    ['frontend-static.json', 'outside-public package.json input'],
    ['horde.json', 'outbound client-agent header'],
    ['host-whitelist.json', 'allowed version response bytes and validator'],
    ['per-user-basic-auth.json', 'version response after auto-login'],
    ['runtime-roundtrip.json', 'binary identity and webpack cache paths'],
    ['stats-init.json', 'independent restart observation'],
]);

function compare(old, current) {
    function split(bytes, pin) {
        const index = bytes.indexOf(pin);
        assert.ok(index >= 0 && index === bytes.lastIndexOf(pin), 'expected one exact baseline block');
        return [bytes.subarray(0, index), bytes.subarray(index + pin.length)];
    }
    const [before, after] = split(old, pins[0]);
    const [prefix, suffix] = split(current, pins[1]);
    return before.equals(prefix) && after.equals(suffix);
}

test('each sealed full recorder has a reviewed active counterpart', t => {
    const files = readdirSync(new URL('./', import.meta.url))
        .filter(name => name.startsWith(flat) && name.endsWith('.json')).sort();
    assert.equal(files.length, 123);
    const different = [];
    for (const file of files) {
        const name = file.slice(flat.length);
        if (!compare(read(file), read('1.19.1/' + name))) different.push(name);
    }
    assert.deepEqual(different, [...changed.keys()].sort(), 'review the exact changed recordings before moving a pin');
    t.diagnostic((files.length - different.length) + '/' + files.length + ' identical outside the exact baseline. Reviewed differences:');
    for (const file of different) t.diagnostic(file + ' - ' + changed.get(file));
});

test('changing a raw target, digest, header member order or formatting breaks provider-wire equivalence', () => {
    const old = read(flat + 'provider-wire.json');
    const current = read('1.19.1/provider-wire.json');
    assert.equal(compare(old, current), true);
    for (const [from, to] of [
        ['"rawTarget": "/chat/completions"', '"rawTarget": "/chat%2Fcompletions"'],
        ['"bodySha256": "ffee', '"bodySha256": "efee'],
        ['"name": "accept",\n                "value": "application/json"', '"value": "application/json",\n                "name": "accept"'],
        ['"method": "POST"', '"method":"POST"'],
    ]) {
        const index = current.indexOf(from);
        assert.notEqual(index, -1, 'missing mutation input ' + from);
        const altered = Buffer.concat([current.subarray(0, index), Buffer.from(to), current.subarray(index + Buffer.byteLength(from))]);
        assert.equal(compare(old, altered), false, 'surviving change to ' + from);
    }
    assert.throws(() => compare(old, old), /exact baseline/);
    assert.throws(() => compare(old, Buffer.concat([current, pins[1]])), /exact baseline/);
    assert.equal(compare(old, read('1.19.1/provider-wire.json')), true);
});
