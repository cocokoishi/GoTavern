// A declared historical fixture is not an active fixture just because its
// probe was invoked with a newer repository. Check the complete selection
// before any probe can write a capture or reuse an older file.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const historical = { version: '1.19.0', commit: '06bde939fb1e9c4c8d8641d810f0a916b5bce127' };
const active = { version: '1.19.1', commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' };
const sourceRoot = fileURLToPath(new URL('../..', import.meta.url));
const prepared = new Map();

// The key includes the mode. Several scripts record more than one file.
// Record both sides of the argv contract so a narrowed variant cannot
// masquerade as its sibling just by changing a destination filename.
function register(name, { recorder = name, before = [], after = [active.version], environment = false } = {}) {
    const script = `probe-${recorder}.mjs`;
    const fixture = `sillytavern-${historical.version}-${name}.json`;
    const output = `${active.version}/${name}.json`;
    if (prepared.has(output)) throw Error('duplicate recorder for ' + output);
    prepared.set(output, { script, fixture, before, after, environment });
}

for (const name of [
    'access-log-migration', 'account-admin', 'account-backup', 'avatars-get', 'backups-chat-get',
    'character-disk-cache', 'commandline-paths', 'config-duplicate-key', 'config-init', 'cookie-secret',
    'extensions-discovery', 'group-metadata-migration', 'heartbeat', 'horde', 'public-overrides-migration',
    'redirect-aliases', 'security-settings', 'server-protocols', 'settings-backup', 'settings-get',
    'system-prompt-migration', 'upload-cleanup', 'user-avatar-data-url', 'user-data-migration',
]) register(name);
for (const name of [
    'backgrounds-all', 'backgrounds-upload', 'image-metadata-folder-create', 'image-metadata-folder-delete',
    'image-metadata-folder-update', 'image-metadata-set-thumbnails', 'settings-save', 'stats-init',
]) register(name, { after: [active.version, sourceRoot] });
register('user-storage-roundtrip', { recorder: 'user-store-roundtrip', after: [active.version, sourceRoot] });
register('account-session', { after: [] });
register('fresh-start', { recorder: 'node-reference', after: ['fresh-start-1.19.1'] });
register('custom-404', { recorder: 'node-reference', before: ['custom-404'], after: ['custom-404-1.19.1'] });


// Full recorders which take their pin from the per-attempt environment.
// Modes keep their original positional arguments on both releases.
for (const name of [
    'account-create', 'account-data-reset', 'account-mutations', 'account-private', 'account-recovery',
    'account-reset-settings', 'anthropic-caption', 'assets-download', 'assets', 'avatars-delete',
    'backends', 'backgrounds-delete', 'backgrounds-rename', 'basic-auth', 'characters-import',
    'characters-read', 'characters-write', 'chats-import', 'chats-mutations', 'chats-save-get',
    'chats-search-recent', 'compression', 'content-uuid', 'content', 'cors-middleware', 'csrf-session',
    'data-maid', 'extensions-routes', 'extensions-static', 'files-delete', 'files-sanitize-filename',
    'files-upload', 'files-verify', 'flat-secrets', 'frontend-static', 'google-media',
    'google-native-tts', 'google-video', 'google-voices', 'groups', 'host-whitelist',
    'image-metadata-cleanup', 'image-metadata-folder-assignments', 'image-metadata-get',
    'image-metadata-index-reads', 'images', 'minimax', 'moving-ui', 'nanogpt', 'novelai-generate',
    'novelai', 'openai-caption', 'openai-chutes-transcribe', 'openai-generate-video', 'openai-media',
    'openai-models', 'openai-transcribe', 'openrouter', 'per-user-basic-auth', 'presets-routes',
    'provider-wire', 'quick-replies', 'runtime-roundtrip', 'sd-comfy-generate', 'sd-generate-wave5',
    'sd-generate', 'sd-routes', 'sd-zai', 'search', 'secrets', 'settings-snapshots', 'speech',
    'sprites-delete', 'sprites-get', 'sprites', 'stream-termination', 'textgen', 'themes',
    'tokenizer-textgen-remote', 'tokenizers', 'translate', 'vector', 'worldinfo-routes',
]) register(name, { after: [], environment: true });
for (const [recorder, name, mode] of [
    ['assets', 'backups', 'backups'],
    ['backends', 'backends-deferred', 'deferred'],
    ['csrf-session', 'csrf-disabled', 'disabled'],
    ['sd-routes', 'sd-workflows', 'workflows'],
]) register(name, { recorder, before: [mode], after: [mode], environment: true });

// Scoped replay and the full sweep invoke the same recorder mode.
// verifyOwner checks the independent capture registry before execution.
export function activeSweepRecorder(version, name) {
    if (version !== active.version) return null;
    const file = version + '/' + name + '.json';
    const binding = prepared.get(file);
    if (!binding) return null;
    const args = [...binding.after];
    const row = { name, file, recorder: 'tools/' + binding.script, args };
    if (args.at(-1) === sourceRoot) {
        args.pop();
        row.useGoSource = true;
    }
    if (binding.environment) row.environment = true;
    return row;
}

const sameArgs = (args, expected) => Array.isArray(args) && args.length === expected.length
    && expected.every((arg, i) => arg === args[i]);
const samePin = (a, b) => a.version === b.version && a.commit === b.commit;

export function bindDeclaredProbe(pin, probe) {
    if (!samePin(pin, active) || probe.script === 'probe-config-init.mjs') return probe;
    const owned = [...prepared].filter(([, entry]) => entry.script === probe.script);
    if (!owned.length) return probe;
    const binding = owned.find(([, entry]) => entry.fixture === probe.fixture && sameArgs(probe.args ?? [], entry.before));
    if (!binding) throw Error('unexpected historical declaration for ' + probe.script);
    return { ...probe, fixture: binding[0], args: [...binding[1].after] };
}

export function requireSelectedBaseline(pin, selected) {
    if (!samePin(pin, historical) && !samePin(pin, active)) throw Error('no oracle recording family for this upstream pin');
    if (!selected.length) throw Error('oracle selection is empty');
    if (samePin(pin, historical)) {
        const wrong = selected.filter(probe => !probe.fixture.startsWith('sillytavern-1.19.0-'));
        if (wrong.length) throw Error(`unexpected non-historical output in the 1.19.0 sweep: ${wrong.map(p => p.fixture).join(', ')}`);
        return;
    }
    const outputs = new Set();
    const blocked = selected.filter(probe => {
        const entry = prepared.get(probe.fixture);
        if (!entry || entry.script !== probe.script || outputs.has(probe.fixture)) return true;
        outputs.add(probe.fixture);
        return !sameArgs(probe.args ?? [], entry.after);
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
