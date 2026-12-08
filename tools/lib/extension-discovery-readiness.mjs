// Only this probe uses the login-page readiness contract; no raw child logs enter diagnostics.
export async function waitForExtensionLogin({origin,child,sawWebpackStart,timeoutMs=180000,pollMs=300}) {
    const started = performance.now();
    let spawnError, last = 'not attempted', lastStatus = null, attempts = 0;
    const onError = e => { spawnError = e.code ?? 'SPAWN_FAILED'; };
    child.on('error', onError);
    try {
        while (!spawnError && child.exitCode === null && child.signalCode === null) {
            const remaining = timeoutMs - (performance.now() - started);
            if (remaining <= 0) break;
            attempts++;
            try {
                const response = await fetch(origin + '/login?noauto=1', {
                    redirect: 'error',
                    signal: AbortSignal.timeout(Math.max(1,Math.ceil(Math.min(3000,remaining)))),
                });
                lastStatus = response.status;
                const ready = response.status === 200 && (response.headers.get('content-type') ?? '').includes('text/html');
                await response.body?.cancel();
                if (ready) return;
                last = 'wrong status or content type';
            } catch (error) { last = error.cause?.code ?? error.name; }
            await new Promise(resolve => setTimeout(resolve, Math.min(pollMs, Math.max(0,timeoutMs-(performance.now()-started)))));
        }
        const reason = spawnError ? 'spawn-error' : child.exitCode !== null ? 'child-exited' : child.signalCode !== null ? 'child-signalled' : 'deadline';
        const compiling = sawWebpackStart();
        throw new Error('stock login HTML not ready: ' + JSON.stringify({
            reason, exitCode:child.exitCode, signal:child.signalCode, spawnError:spawnError ?? null,
            elapsedMs:Math.round(performance.now()-started), attempts, lastStatus, last, sawWebpackStart:compiling,
        }));
    } finally { child.off('error', onError); }

}
