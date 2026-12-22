import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareObservations, providerHeadersForComparison } from '../../tools/compare-observations.mjs';

test('compares observed HTTP and filesystem surfaces and skips mutually unobserved surfaces', () => {
    const result = compareObservations(
        {
            http: { observed: true, responses: [{ status: 200, body: { version: '1.19.0', agent: 'ST' } }] },
            provider: { observed: false },
            providerResponse: { observed: false },
            browserEvents: { observed: false },
            filesystem: { observed: true, paths: ['a', 'b'] },
        },
        {
            filesystem: { paths: ['a', 'b'], observed: true },
            browserEvents: { observed: false },
            providerResponse: { observed: false },
            provider: { observed: false },
            http: { responses: [{ body: { agent: 'ST', version: '1.19.0' }, status: 200 }], observed: true },
        },
    );

    assert.equal(result.matches, true);
    assert.deepEqual(result.compared, ['http', 'filesystem']);
    assert.deepEqual(result.skipped, ['provider', 'providerResponse', 'browserEvents']);
});

test('reports HTTP status, field-presence, and array-order differences', () => {
    const result = compareObservations(
        {
            http: { responses: [{ status: 200, body: { value: 1 } }] },
            provider: { observed: false },
            providerResponse: { observed: false },
            browserEvents: { observed: false },
            filesystem: { entries: ['a', 'b'] },
        },
        {
            http: { responses: [{ status: 204, body: { value: 1, extra: true } }] },
            provider: { observed: false },
            providerResponse: { observed: false },
            browserEvents: { observed: false },
            filesystem: { entries: ['b', 'a'] },
        },
    );

    assert.equal(result.matches, false);
    assert.ok(result.differences.some(item => item.path === '$.http.responses[0].status'));
    assert.ok(result.differences.some(item => item.path === '$.http.responses[0].body.extra'));
    assert.ok(result.differences.some(item => item.path === '$.filesystem.entries[0]'));
});

test('does not treat different observer availability as a passing comparison', () => {
    const result = compareObservations(
        {
            http: { observed: true },
            provider: { observed: false },
            providerResponse: { observed: false },
            browserEvents: { observed: false },
            filesystem: { observed: true },
        },
        {
            http: { observed: true },
            provider: { observed: true, requests: [] },
            providerResponse: { observed: false },
            browserEvents: { observed: false },
            filesystem: { observed: true },
        },
    );

    assert.equal(result.matches, false);
    assert.ok(result.differences.some(item => item.path === '$.provider.observed'));
});

test('provider field membership, repeated values and coding preferences survive HTTP name folding', () => {
    const stock = JSON.parse(readFileSync(new URL('./1.19.1/provider-wire.json', import.meta.url)));
    const capture = stock.scenarios['ai21-empty-placeholder'];
    const raw = capture.provider.requests[0].headers;
    const reference = providerHeadersForComparison(raw);
    assert.ok(reference.some(h => h.name === 'accept-encoding' && h.value === 'gzip, deflate, br'));
    const comparison = headers => ({
        ...capture,
        provider: { ...capture.provider, requests: [{ ...capture.provider.requests[0], headers: providerHeadersForComparison(headers) }] },
    });
    const renamed = raw.map(h => ({ ...h, name: h.name.toUpperCase() })).reverse();
    assert.equal(compareObservations(comparison(raw), comparison(renamed)).matches, true);
    for (const [field, value] of [['accept-encoding', 'gzip'], ['connection', 'keep-alive']]) {
        const candidate = structuredClone(renamed);
        const header = candidate.find(h => h.name === field.toUpperCase());
        assert.ok(header && header.value !== value, 'missing input for ' + field);
        header.value = value;
        const result = compareObservations(comparison(raw), comparison(candidate));
        assert.equal(result.matches, false);
        assert.ok(result.differences.some(d => d.path.startsWith('$.provider.requests[0].headers[') && d.candidate === value));
        const missing = candidate.filter(h => h !== header);
        assert.equal(compareObservations(comparison(raw), comparison(missing)).matches, false);
    }
    const repeated = [{ name: 'X-New', value: 'a' }, { name: 'x-new', value: 'b' }];
    assert.notDeepEqual(providerHeadersForComparison(repeated), providerHeadersForComparison([...repeated].reverse()));
    assert.throws(() => providerHeadersForComparison([]), /missing recorded/);
    assert.throws(() => providerHeadersForComparison([{ name: 'unknown' }]), /invalid recorded/);
    assert.deepEqual(providerHeadersForComparison(raw), reference);
});
