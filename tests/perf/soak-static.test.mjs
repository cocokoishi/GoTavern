import assert from 'node:assert/strict';
import test from 'node:test';
import { makeStaticCases, assertStaticResponse } from './soak-static.mjs';

const make = (length, offset) => Buffer.from(Array.from({ length }, (_, i) => (i + offset) % 256));
const bytes = { script: make(150, 11), style: make(160, 15), generatedLib: make(300, 19), publicLib: make(125, 23) };
const cases = new Map(makeStaticCases(bytes).map(c => [c.key, c]));
const response = (status, length, range) => ({ status, headers: new Headers({
    'content-length': String(length), ...(range ? { 'content-range': range } : {}),
}) });

test('each resource has exactly one GET, HEAD and RANGE case', () => {
    assert.equal(cases.size, 9);
    for (const [endpoint, src] of [['/script.js', bytes.script], ['/style.css', bytes.style], ['/lib.js', bytes.generatedLib]]) {
        assert.equal(cases.get('GET ' + endpoint).bytes, src);
        assert.equal(cases.get('RANGE ' + endpoint).bytes, src);
        assert.equal(cases.get('HEAD ' + endpoint).bytes, endpoint === '/lib.js' ? bytes.publicLib : src);
    }
});

test('HEAD /lib.js requires the physical entry length and retains the zero body check', () => {
    const head = cases.get('HEAD /lib.js');
    assert.doesNotThrow(() => assertStaticResponse(head, response(200, 125), Buffer.alloc(0)));
    assert.throws(() => assertStaticResponse(head, response(200, 300), Buffer.alloc(0)), /content-length/);
    assert.throws(() => assertStaticResponse(head, response(200, 125), bytes.publicLib), /received 125, expected 0/);
});

test('GET and RANGE still require the compiled bundle and the exact range total', () => {
    const get = cases.get('GET /lib.js'), range = cases.get('RANGE /lib.js');
    const slice = bytes.generatedLib.subarray(4, 104);
    assert.doesNotThrow(() => assertStaticResponse(get, response(200, 300), bytes.generatedLib));
    assert.throws(() => assertStaticResponse(get, response(200, 125), bytes.publicLib), /received 125, expected 300/);
    assert.doesNotThrow(() => assertStaticResponse(range, response(206, 100, 'bytes 4-103/300'), slice));
    assert.throws(() => assertStaticResponse(range, response(206, 100, 'bytes 4-103/125'), slice), /content-range/);
    assert.throws(() => assertStaticResponse(range, response(206, 100, 'bytes 4-103/300'), bytes.publicLib.subarray(4, 104)), /static RANGE/);
});
