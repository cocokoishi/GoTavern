// Linux CI probes run in a transient loopback namespace. A private sidecar
// for each invocation records only a start marker and one byte per launch.
import { readFileSync } from 'node:fs';

export async function observeLaunches(run, invocation, receipt) {
    const url = new URL('./count-launches.mjs', import.meta.url);
    url.searchParams.set('receipt', receipt);
    const result = await run({ ...invocation, argv: ['--import', url.href, ...invocation.argv] });
    const bytes = readFileSync(receipt, 'utf8');
    if (!/^rs*$/.test(bytes)) throw Error('missing or malformed recorder launch markers');
    return { result, launches: bytes.length - 1 };
}
