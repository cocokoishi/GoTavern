import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const bootIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const validKernelSubject = value => Number.isSafeInteger(value?.pid) && value.pid > 0 &&
    typeof value.startTicks === 'string' && /^[1-9][0-9]*$/.test(value.startTicks) &&
    typeof value.bootHash === 'string' && /^[0-9a-f]{64}$/.test(value.bootHash);

export function processStartTicks(stat, pid) {
    // /proc/PID/stat field 2 (comm) can contain space or parens. The
    // final ') ' separates it from the single-word fields; field 22
    // (starttime) is then index 19 counting state (field 3) as zero.
    const open = `${pid} (`;
    const boundary = stat.lastIndexOf(') ');
    if (!stat.startsWith(open) || boundary < open.length) throw Error('unexpected subject stat identity');
    const fields = stat.slice(boundary + 2).trim().split(/\s+/);
    if (!/^[RSDTtWXZPIKx]$/.test(fields[0]) || !/^[1-9][0-9]*$/.test(fields[19] ?? '')) {
        throw Error('missing subject kernel start ticks');
    }
    if (/^[ZXx]$/.test(fields[0])) throw Error('subject process is no longer running');
    return fields[19];
}

export async function readBootHash() {
    const id = (await readFile('/proc/sys/kernel/random/boot_id', 'utf8')).trim();
    if (!bootIdPattern.test(id) || id === '00000000-0000-0000-0000-000000000000') throw Error('invalid kernel boot ID');
    return createHash('sha256').update(id).digest('hex');
}

export async function readKernelSubject(pid) {
    if (!Number.isSafeInteger(pid) || pid <= 0) throw Error('invalid subject PID');
    const bootHash = await readBootHash();
    const startTicks = processStartTicks(await readFile(`/proc/${pid}/stat`, 'utf8'), pid);
    return { pid, startTicks, bootHash };
}

export const sameKernelSubject = (first, next) => validKernelSubject(first) && validKernelSubject(next) &&
    first.pid === next.pid && first.startTicks === next.startTicks && first.bootHash === next.bootHash;
