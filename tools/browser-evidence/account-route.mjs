import { isDeepStrictEqual } from 'node:util';

// Pinned GET and POST observations from the peer in Actions 51035939272.
// Keep the literal target. A URL parser would discard the distinction
// between an encoded slash in an account ID and an extra path component.
const typed = '  edge/a?x=1&y=2#u%20 + 雪  ';
const prefix = '/accounts/edge%2Fa%3Fx%3D1%26y%3D2%23u%2520%20%2B%20%E9%9B%AA/ai/';
const lookup = prefix + 'models/search?task=Text+Generation&per_page=1000';
const completion = prefix + 'v1/chat/completions';
const credentialDigest = 'sha256:c5c2be4b1bdf8dd40b3844e713e8bc6c402df5864a53f0febb6181d3c85ac58d';
const emptyDigest = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

// Node's result[].name and result[].id deliberately differ. The fixture also
// starts before Connect with a third model so skipping discovery cannot pass.
function checkLeg(ctx, route, recorded, label) {
    const { control, requests } = route ?? {};
    if (control?.mode !== 'typed' || control.control !== '#workers_ai_account_id'
        || control.value !== typed || control.setting !== typed) ctx.fail(label + ': account control did not reach the settings');
    if (control?.selected !== 'probe-model' || control.model !== 'probe-model'
        || !isDeepStrictEqual(control.available, ['probe-model'])) ctx.fail(label + ': missing model discovery');
    if (!Array.isArray(requests) || requests.length !== 2) {
        ctx.fail(label + ': expected a model query and one completion');
        return;
    }
    const [get, post] = requests;
    if (get?.method !== 'GET' || get.path !== lookup || get.status !== 200 || get.bodyLength !== 0 || get.bodySha256 !== emptyDigest) {
        ctx.fail(label + ': wrong model query');
    }
    if (post?.method !== 'POST' || post.path !== completion || post.status !== 200 || !Number.isSafeInteger(post.bodyLength)
        || post.bodyLength < 1 || !/^[a-f0-9]{64}$/.test(post.bodySha256 ?? '')) {
        ctx.fail(label + ': wrong generation request');
        return;
    }
    if (!Array.isArray(recorded) || recorded.length !== 1 ||
        ['method', 'path', 'bodyLength', 'bodySha256'].some(key => recorded[0]?.[key] !== post[key])) {
        ctx.fail(label + ': generation bytes do not match the recorded POST');
    }
    for (const request of requests) {
        const headers = [
            ['accept', '*/*'], ['accept-encoding', 'gzip, deflate, br'],
            ['authorization', credentialDigest], ['connection', 'close'],
            ...(request === post ? [['content-length', String(post.bodyLength)], ['content-type', 'application/json']] : []),
            ['host', '<peer-authority>'], ['user-agent', 'node-fetch'],
        ];
        if (!isDeepStrictEqual(request?.fields, headers)) ctx.fail(label + ': different or missing HTTP fields');
    }
}

export function checkAccountRoute(ctx, artifact, source, surface) {
    const params = artifact.driveParameters ?? {};
    if (params.accountIdMode !== 'typed' || params.accountIdControl !== '#workers_ai_account_id' || params.accountIdValue !== typed) {
        ctx.fail('missing typed account observation');
    }
    const modes = surface === 'generation' ? ['generation'] : ['streaming', 'cancellation', 'nonstream'];
    for (const mode of modes) {
        const pair = artifact.providerRoutes?.[mode];
        if (!pair?.gotavern || !pair.pinned) {
            ctx.fail('missing account route for ' + mode);
            continue;
        }
        for (const subject of ['gotavern', 'pinned']) {
            const recorded = mode === 'generation' ? artifact.providerRequests?.[subject] : artifact[mode]?.[subject]?.providerRequests;
            checkLeg(ctx, pair[subject], recorded, source.id + ' ' + mode + ' ' + subject);
        }
        if (!isDeepStrictEqual(pair.gotavern, pair.pinned)) ctx.fail('different account route observations for ' + mode);
    }
}
