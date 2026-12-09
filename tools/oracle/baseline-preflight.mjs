// A declared historical fixture is not an active fixture just because its
// probe was invoked with a newer repository. Check the complete selection
// before any probe can write a capture or reuse an older file.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const historical = { version: '1.19.0', commit: '06bde939fb1e9c4c8d8641d810f0a916b5bce127' };
const active = { version: '1.19.1', commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' };
const prepared = new Map([
    // Scratch output and the Go source directory are separate for the write/readback.
    ['probe-image-metadata-set-thumbnails.mjs', ['sillytavern-1.19.0-image-metadata-set-thumbnails.json',
        '1.19.1/image-metadata-set-thumbnails.json', ['1.19.1', fileURLToPath(new URL('../..', import.meta.url))]]],
    ['probe-heartbeat.mjs', ['sillytavern-1.19.0-heartbeat.json', '1.19.1/heartbeat.json', ['1.19.1']]],
    ['probe-access-log-migration.mjs', ['sillytavern-1.19.0-access-log-migration.json', '1.19.1/access-log-migration.json', ['1.19.1']]],
    ['probe-group-metadata-migration.mjs', ['sillytavern-1.19.0-group-metadata-migration.json', '1.19.1/group-metadata-migration.json', ['1.19.1']]],
    ['probe-system-prompt-migration.mjs', ['sillytavern-1.19.0-system-prompt-migration.json', '1.19.1/system-prompt-migration.json', ['1.19.1']]],
    ['probe-config-init.mjs', ['sillytavern-1.19.0-config-init.json', '1.19.1/config-init.json', ['1.19.1']]],
    ['probe-account-session.mjs', ['sillytavern-1.19.0-account-session.json', '1.19.1/account-session.json']],
    ['probe-account-backup.mjs', ['sillytavern-1.19.0-account-backup.json', '1.19.1/account-backup.json', ['1.19.1']]],
    ['probe-horde.mjs', ['sillytavern-1.19.0-horde.json', '1.19.1/horde.json', ['1.19.1']]],
    ['probe-commandline-paths.mjs', ['sillytavern-1.19.0-commandline-paths.json', '1.19.1/commandline-paths.json', ['1.19.1']]],
    ['probe-stats-init.mjs', ['sillytavern-1.19.0-stats-init.json', '1.19.1/stats-init.json',
        ['1.19.1', fileURLToPath(new URL('../..', import.meta.url))]]],
    ['probe-settings-save.mjs', ['sillytavern-1.19.0-settings-save.json', '1.19.1/settings-save.json',
        ['1.19.1', fileURLToPath(new URL('../..', import.meta.url))]]],
    ['probe-settings-get.mjs', ['sillytavern-1.19.0-settings-get.json', '1.19.1/settings-get.json', ['1.19.1']]],
]);
const samePin = (a, b) => a.version === b.version && a.commit === b.commit;

export function bindDeclaredProbe(pin, probe) {
    if (samePin(pin, active) && probe.script !== 'probe-config-init.mjs' && prepared.has(probe.script)) {
        const [before, after, args = []] = prepared.get(probe.script);
        if (probe.fixture !== before || probe.args?.length) throw Error('unexpected historical declaration for ' + probe.script);
        return { ...probe, fixture: after, args };
    }
    return probe;
}

export function requireSelectedBaseline(pin, selected) {
    if (!samePin(pin, historical) && !samePin(pin, active)) throw Error('no oracle recording family for this upstream pin');
    if (!selected.length) throw Error('oracle selection is empty');
    if (samePin(pin, historical)) {
        const wrong = selected.filter(probe => !probe.fixture.startsWith('sillytavern-1.19.0-'));
        if (wrong.length) throw Error(`unexpected non-historical output in the 1.19.0 sweep: ${wrong.map(p => p.fixture).join(', ')}`);
        return;
    }
    const blocked = selected.filter(probe => {
        const entry = prepared.get(probe.script);
        if (!entry || entry[1] !== probe.fixture) return true;
        const expected = entry[2] ?? [];
        const args = probe.args ?? [];
        return !Array.isArray(args) || args.length !== expected.length || expected.some((arg,i) => arg !== args[i]);
    });
    if (blocked.length) {
        const names = [...new Set(blocked.map(p => p.script))].sort();
        throw Error(`1.19.1 sweep is incomplete: ${names.length} selected recorder(s) have no independently validated active 1.19.1 output: ${names.join(', ')}. No historical fixture was rewritten. For scoped replays use tools/oracle/profile-runner.mjs.`);
    }
}

// Call only on a scratch output directory. No committed fixture is available
// here to be mistaken for a new observation, and no alternate output is valid.
export function readSelectedCapture(directory, name, pin) {
    const expected = 'tests/oracle/' + name;
    const files = [];
    function walk(relative) {
        for (const entry of readdirSync(path.join(directory, relative), { withFileTypes: true })) {
            const nested = path.posix.join(relative, entry.name);
            if (entry.isDirectory()) walk(nested);
            else if (entry.isFile()) files.push(nested);
            else throw Error('non-regular oracle output: ' + nested);
        }
    }
    walk('');
    if (files.length !== 1 || files[0] !== expected) throw Error('recorder did not produce only ' + expected);
    const bytes = readFileSync(path.join(directory, files[0]));
    if (!samePin(JSON.parse(bytes)?.baseline ?? {}, pin)) throw Error('recorder output names a different upstream baseline');
    return bytes;
}
