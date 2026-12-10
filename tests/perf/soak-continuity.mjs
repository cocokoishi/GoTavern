// Versioned Beta 2 workload policy. A developer smoke is never release evidence.
export const qualificationPolicy = 'beta2-mixed-work-v2';
export const qualificationMinimumWaves = 450; // ten complete 45-wave load cycles
export const meetsQualificationWork = waves =>
    Number.isSafeInteger(waves) && waves >= qualificationMinimumWaves;

// All timestamps and durations here are milliseconds. Only a fully checked
// workload wave, not a sleep or a report write, can complete the requested run.
export function observeSoakProgress({ start, startWall, last, now, wall, durationMs, label }) {
    const gap = now - last;
    const monotonicMs = now - start;
    const wallMs = wall - startWall;
    if (![gap, monotonicMs, wallMs].every(Number.isFinite) ||
        gap < 0 || gap > 20_000 || monotonicMs < 0 || wallMs < 0 ||
        Math.abs(wallMs - monotonicMs) > 20_000) {
        throw Error(`workload continuity lost at ${label} (gap ${(gap / 1000).toFixed(2)}s)`);
    }
    return { gap, monotonicMs, wallMs, complete: monotonicMs >= durationMs && wallMs >= durationMs };
}
