// Stock may return JSON with HTTP 200 after writing live settings if a later
// backup step fails. A sustained healthy-write test must not count that warning.
export function settingsSaveProblem(response) {
    if (response?.status !== 200) return `HTTP ${Number.isInteger(response?.status) ? response.status : 'unknown'}`;
    const { body } = response;
    if (body && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).length === 1 && Object.hasOwn(body, 'result') && body.result === 'ok') return '';
    const suffix = typeof body?.code === 'string' && /^[A-Z][A-Z_0-9]{0,25}$/.test(body.code) ? ` (${body.code})` : '';
    return `HTTP 200 without result: ok${suffix}`;
}
