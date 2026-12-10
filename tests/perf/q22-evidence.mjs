import { createHash } from 'node:crypto';

// Structural checks: timings have no pass/fail budget. Both subjects must have measured the promised work.
const subjects = ['pinned', 'gotavern'];
const finiteTime = value => Number.isFinite(value) && value >= 0;
const rssValue = (value, requireRss) => value === null ? !requireRss : Number.isSafeInteger(value) && value > 0;
const samplesMatch = (values, count, valid) => Array.isArray(values) && values.length === count && values.every(valid);

export function readSoakPlan(env) {
    function milliseconds(key, fallback, min) {
        const text = env[key] ?? String(fallback);
        const n = Number(text);
        if (!/^\d+$/.test(text) || !Number.isSafeInteger(n) || n < min) throw Error('invalid ' + key);
        return n;
    }
    const windowMs = milliseconds('Q22_SOAK_MS', 600000, 0);
    const sampleEveryMs = milliseconds('Q22_SOAK_SAMPLE_MS', 30000, 1);
    if (windowMs > 0 && sampleEveryMs > windowMs) throw Error('Q22_SOAK_SAMPLE_MS exceeds the enabled window');
    return { windowMs, sampleEveryMs, requestsPerSample: 20 };
}

export function assessEvidence(report, plan, requireRss) {
    const { samples, rounds, requestsPerRound: count } = report;
    const records = subjects.map(subject => samples.filter(s => s.subject === subject));
    const completeRounds = samples.length === 2 * rounds && records.every(rows =>
        rows.length === rounds && rows.every((s, i) => s.round === i));
    const out = {
        everyRoundAnswered: completeRounds && samples.every(s => !s.failure && finiteTime(s.bootMs)),
        sampleCountsMatch: completeRounds && samples.every(s =>
            samplesMatch(s.latencyVersion, count, finiteTime) && samplesMatch(s.latencyRoot, count, finiteTime)
            && samplesMatch(s.rssBytes, 2, v => rssValue(v, requireRss))),
    };
    if (plan.windowMs === 0) return out;
    const entries = report.soak ?? [];
    const expected = Math.ceil(plan.windowMs / plan.sampleEveryMs);
    const both = Array.isArray(entries) && entries.length === 2
        && subjects.every(s => entries.filter(e => e.subject === s).length === 1);
    out.soakSeriesMatch = both && entries.every(e => Array.isArray(e.series) && e.series.length === expected);
    out.soakCompleted = out.soakSeriesMatch && entries.every(e =>
        e.windowMs === plan.windowMs && e.sampleEveryMs === plan.sampleEveryMs
        && Array.isArray(e.failures) && e.failures.length === 0
        && e.series.every((row, i) => row.requests === plan.requestsPerSample
            && finiteTime(row.atMs) && (i === 0 || row.atMs > e.series[i - 1].atMs)
            && finiteTime(row.medianMs) && finiteTime(row.p95Ms) && rssValue(row.rssBytes, requireRss)));
    if (report.schemaVersion === 2) out.soakElapsedMatch = out.soakCompleted && entries.every(e =>
        finiteTime(e.elapsedMs) && e.elapsedMs >= plan.windowMs &&
        e.series.every((row, i) => row.atMs >= i * plan.sampleEveryMs && row.atMs <= e.elapsedMs));
    return out;
}

export function evidenceFailures(asserted) {
    return Object.entries(asserted).filter(([, value]) => value !== true).map(([name]) => name);
}

// Time receiving the entire entity. Check its identity AFTER stopping the timer, on every request.
// Only the canonical pinned document and version are valid data points, not redirects or error pages.
export async function timeRequests(port, pathname, count, pin, indexHash) {
    if (!['/', '/version'].includes(pathname)) throw Error('unknown Q22 endpoint');
    const samples = [];
    for (let i = 0; i < count; i++) {
        const start = process.hrtime.bigint();
        const r = await fetch(`http://127.0.0.1:${port}${pathname}`, {
            redirect: 'manual', signal: AbortSignal.timeout(30000),
        });
        const body = Buffer.from(await r.arrayBuffer());
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        const mime = r.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
        if (r.status !== 200) throw Error(`GET ${pathname} answered ${r.status} instead of direct 200`);
        if (pathname === '/') {
            if (mime !== 'text/html' || createHash('sha256').update(body).digest('hex') !== indexHash)
                throw Error('GET / did not serve the pinned index.html');
        } else {
            if (mime !== 'application/json') throw Error('GET /version did not serve JSON');
            const v = JSON.parse(body);
            if (v?.pkgVersion !== pin.version || v?.gitRevision !== pin.commit.slice(0, 9))
                throw Error('GET /version did not serve the pinned identity');
        }
        samples.push(ms);
    }
    return samples;
}
