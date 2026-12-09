// Keep the strict workload check, but use the representation served for each method.
// Stock SillyTavern handles GET /lib.js in webpack middleware; HEAD falls through
// to the physical public/lib.js entry. See the pinned lib-method-validators oracle.
export const staticRange = Object.freeze({ start: 4, end: 103 });

export function makeStaticCases({ script, style, generatedLib, publicLib }) {
    return [
        ['/script.js', script, script],
        ['/style.css', style, style],
        ['/lib.js', generatedLib, publicLib],
    ].flatMap(([endpoint, getBytes, headBytes]) => ['GET', 'HEAD', 'RANGE']
        .map(mode => ({
            endpoint, mode, key: `${mode} ${endpoint}`,
            bytes: mode === 'HEAD' ? headBytes : getBytes,
        })));
}

export function assertStaticResponse({ bytes, mode, key }, { status, headers }, actual) {
    const { start, end } = staticRange;
    const partial = mode === 'RANGE';
    const expected = mode === 'HEAD' ? Buffer.alloc(0) : partial ? bytes.subarray(start, end + 1) : bytes;
    if (status !== (partial ? 206 : 200) || !actual.equals(expected)) {
        throw Error(`static ${key}: HTTP ${status}, received ${actual.length}, expected ${expected.length} bytes`);
    }
    const declaredLength = headers.get('content-length');
    if (declaredLength !== String(partial ? expected.length : bytes.length)) {
        throw Error(`static ${key}: wrong content-length ${declaredLength}`);
    }
    if (partial && headers.get('content-range') !== `bytes ${start}-${end}/${bytes.length}`) {
        throw Error(`static ${key}: wrong content-range ${headers.get('content-range')}`);
    }
}
