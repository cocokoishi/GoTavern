// Imported only by an isolated recorder, never by the server it measures.
// Subscribe before any probe module runs. Count successful Node launches,
// including expected startup failures, separately from readiness assertions.
import { subscribe } from 'node:diagnostics_channel';
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const receipt = new URL(import.meta.url).searchParams.get('receipt');
if (!receipt || !path.isAbsolute(receipt)) throw Error('missing absolute launch receipt');
writeFileSync(receipt, 'r', { flag: 'wx', mode: 0o600 });
subscribe('tracing:child_process.spawn:start', ({ process: child }) => {
    if (child.spawnfile !== process.execPath) return;
    // An entry point can be absolute or relative and can follow --import
    // or --require. Do not count a user argument named server.js.
    const args = child.spawnargs;
    let index = 1;
    while (args[index]?.startsWith('-')) {
        const flag = args[index++];
        if (['-e', '--eval', '-p', '--print'].includes(flag)) return;
        if (['--require', '--import', '-r', '--loader'].includes(flag)) index++;
        if (flag === '--') break;
    }
    if (path.basename(args[index] ?? '') !== 'server.js') return;
    child.once('spawn', () => appendFileSync(receipt, 's'));
});
