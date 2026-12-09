// Verify observations from the image under test; never synthesize its version response.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readUpstreamPin } from '../lib/upstream-pin.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pin = readUpstreamPin(root);
const fixture = JSON.parse(readFileSync(root + 'tests/oracle/' + pin.version + '/version-wire.json'));
assert.deepEqual(fixture.baseline, pin);
const get = fixture.get;
assert.equal(get.status, 200);
assert.equal(createHash('sha256').update(get.body).digest('hex'), get.sha256);
const wire = JSON.parse(get.body);
assert.equal(wire.pkgVersion, pin.version);
assert.match(wire.gitRevision, /^[0-9a-f]{7,40}$/);
assert.ok(pin.commit.startsWith(wire.gitRevision));

function verify(cli, wgetLog, bytes) {
    assert.equal(cli.sillytavern_version, pin.version, 'image CLI stock version');
    assert.equal(cli.sillytavern_commit, pin.commit, 'image CLI full stock commit');
    // wget -S prints headers on stderr, alongside normal progress; reject a redirect chain.
    const lines = wgetLog.split(/\r?\n/).map(line => line.trim());
    const statuses = lines.filter(line => /^HTTP\//i.test(line));
    assert.equal(statuses.length, 1, 'expected one direct HTTP response');
    assert.match(statuses[0], /^HTTP\/\d+(?:\.\d+)?\s+200(?:\s|$)/i);
    const media = lines.filter(line => /^content-type:/i.test(line));
    assert.equal(media.length, 1);
    assert.match(media[0], /^content-type:\s*application\/json\s*(?:;|$)/i);
    assert.deepEqual(bytes, Buffer.from(get.body), 'image HTTP body must match the exact stock capture');
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--self-test') {
    const cli = { sillytavern_version: pin.version, sillytavern_commit: pin.commit };
    const headers = '  HTTP/1.1 200 OK\r\n  Content-Type: application/json; charset=utf-8\r\n';
    const bytes = Buffer.from(get.body);
    verify(cli, headers, bytes);
    for (const altered of [{ ...cli, sillytavern_version: '0.0.0' }, { ...cli, sillytavern_commit: pin.commit.slice(0, 9) }, {}])
        assert.throws(() => verify(altered, headers, bytes));
    const old = JSON.parse(readFileSync(root + 'tests/oracle/1.19.0/version-wire.json'));
    for (const bad of ['{}', old.get.body, get.body + '\n'])
        assert.throws(() => verify(cli, headers, Buffer.from(bad)));
    for (const bad of [headers.replace('200', '204'), 'HTTP/1.1 301 Moved\n' + headers, headers.replace('application/json', 'text/html')])
        assert.throws(() => verify(cli, bad, bytes));
} else {
    assert.equal(args.length, 3, 'usage: node check-docker-runtime-pin.mjs CLI_JSON WGET_HEADERS HTTP_BODY');
    verify(JSON.parse(readFileSync(args[0])), readFileSync(args[1], 'utf8'), readFileSync(args[2]));
}
