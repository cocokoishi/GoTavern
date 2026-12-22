import assert from 'node:assert/strict';
import test from 'node:test';
import { hasStreamContent, isStreamRefusal } from './live-canary.mjs';

test('a streamed provider refusal is different from a broken route or connection', () => {
    // GoTavern Lane CI 50997440807, anonymous Pollinations response shape.
    const refusal = { status: 400, success: false, error: { code: 'BAD_REQUEST', message: 'Invalid model or alias' } };
    assert.ok(isStreamRefusal(400, refusal));
    for (const body of [null, '<html>Bad Request</html>', { error: true }, { message: 'network error' },
        { ...refusal, success: true }, { ...refusal, status: 403 }, { ...refusal, error: {} },
        { ...refusal, error: { code: 'BAD_REQUEST', message: ' ' } }]) {
        assert.equal(isStreamRefusal(400, body), false);
    }
    assert.equal(isStreamRefusal(200, { ...refusal, status: 200 }), false);
});

test('a completion requires a real text delta even with a clean stream terminator', () => {
    const done = 'data: [DONE]';
    const role = 'data: {"choices":[{"delta":{"role":"assistant"}}]}';
    assert.equal(hasStreamContent([role, done]), false);
    assert.equal(hasStreamContent(['data: invalid', done]), false);
    assert.ok(hasStreamContent([role, 'data: {"choices":[{"delta":{"content":"pong"}}]}', done]));
});
