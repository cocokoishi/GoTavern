// Strict *scoped* byte replay, not a substitute for qualifying the complete active release.
// node tools/oracle/profile-runner.mjs VERSION PHYSICAL_RELEASE_CHECKOUT EXPECTED_FIXTURE [EXPECTED_FIXTURE...]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkEvidence } from './evidence-profiles.mjs';
import { activeSweepRecorder } from './baseline-preflight.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const profiles = {
    '1.19.0': { sha: '06bde939fb1e9c4c8d8641d810f0a916b5bce127', lock: '5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888' },
    '1.19.1': { sha: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17', lock: 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877' },
};
export function plan(version, names) {
    if (!Object.hasOwn(profiles, version) || !names.length || new Set(names).size !== names.length) throw Error('expected a supported version and explicit unique fixture names');
    return names.map(name => {
        if (version === '1.19.1' && name === 'stats-init') {
            return {name, recorder:'tools/probe-stats-init.mjs', file:version+'/stats-init.json', args:[version], useGoSource:true};
        }
        if (version === '1.19.1' && name === 'group-metadata-migration') {
            return {name, recorder:'tools/probe-group-metadata-migration.mjs', file:version+'/group-metadata-migration.json', args:[version]};
        }
        if (version === '1.19.1' && name === 'system-prompt-migration') {
            return {name, recorder:'tools/probe-system-prompt-migration.mjs', file:version+'/system-prompt-migration.json', args:[version]};
        }
        if (version === '1.19.1' && name === 'access-log-migration') {
            return {name, recorder:'tools/probe-access-log-migration.mjs', file:version+'/access-log-migration.json', args:[version]};
        }
        if (version === '1.19.1' && name === 'heartbeat') {
            return {name, recorder:'tools/probe-heartbeat.mjs', file:version+'/heartbeat.json', args:[version]};
        }
        if (version === '1.19.1' && name === 'commandline-paths') {
            return {name, recorder:'tools/probe-commandline-paths.mjs', file:version+'/commandline-paths.json', args:[version]};
        }
        if (version === '1.19.1' && ['fresh-config-notice', 'path-flag-aliases'].includes(name)) {
            return { name, recorder: 'tools/record-' + name + '.mjs', file: '1.19.1/' + name + '.json',
                outputFile: true, args: [version] };
        }
        if (version === '1.19.1' && /^localized-settings-(en_US|sv_SE|zh_CN|zh_CN-mixed)$/.test(name)) {
            return { name, recorder: 'tools/record-localized-settings-catalog.mjs', file: version + '/' + name + '.json',
                outputFile: true, args: [version, name.slice('localized-settings-'.length)] };
        }
        if (name === 'version-wire' || name === 'app-basic-auth' || name === 'group-lifecycle') return {
            name, recorder: 'tools/record-' + name + '.mjs', file: version + '/' + name + '.json', outputFile: true, args: [],
        };
        if (['chats-ordinary','chat-branch-parent','chat-branch-snapshot'].includes(name)) return {
            name, recorder: 'tools/scoped/record-chats-ordinary.mjs', file: version + '/' + name + '.json', outputFile: true,
            args: name === 'chats-ordinary' ? [] : [name.slice('chat-'.length)],
        };
        if (name === 'proxy-compression' && version === '1.19.1') return {
            name, recorder: 'tools/scoped/record-proxy-compression.mjs', file: version + '/' + name + '.json',
            outputFile: true, args: [],
        };
        if (name === 'compression-brotli' && version === '1.19.1') return {
            name, recorder: 'tools/scoped/record-compression-preferences.mjs', file: version + '/' + name + '.json',
            outputFile: true, args: [version, 'brotli'],
        };
        if (name === 'compression-preferences') return {
            name, recorder: 'tools/scoped/record-compression-preferences.mjs', file: version + '/' + name + '.json', outputFile: true, args: [version],
        };
        if (name === 'chat-filename-clock') return {
            name, recorder: 'tools/record-chat-filename-clock.mjs', file: version + '/' + name + '.json', outputFile: true, args: [version],
        };
        if (version === '1.19.1' && name === 'chat-backup-boot') return {
            name, recorder: 'tools/scoped/check-chat-backup-boot.mjs', file: version + '/' + name + '.json', outputFile: true, args: [version],
        };
        if (version === '1.19.1' && name === 'repeat-chat-upload') return {
            name, recorder: 'tools/scoped/record-repeat-chat-upload.mjs', file: version + '/' + name + '.json', outputFile: true, args: [version],
        };
        if (version === '1.19.1' && name === 'extension-config-restart') return {
            name, recorder: 'tools/scoped/check-extension-config-restart.mjs', file: version + '/' + name + '.json', outputFile: true, args: [version],
        };
        if (version === '1.19.1' && name === 'character-tag-rename') return {
            name, recorder: 'tools/scoped/record-character-tag-rename.mjs', file: version + '/' + name + '.json', outputFile: true, args: [version],
        };
        if (name === 'chats-static-validators') return {
            name, recorder: 'tools/record-chats-static-validators.mjs', file: version + '/chats-static-validators.json', outputFile: true, args: [version],
        };
        if (name === 'stats-disabled-extensions') return {
            name, recorder: 'tools/scoped/record-stats-disabled-extensions.mjs', file: version + '/' + name + '.json', outputFile: true, args: [version],
        };
        if (name === 'group-membership') return {
            name, recorder: 'tools/scoped/record-group-membership.mjs', file: version + '/group-membership.json', outputFile: true, args: [],
        };
        if (version === '1.19.1' && name === 'custom-404') return {
            name, recorder: 'tools/probe-node-reference.mjs', file: '1.19.1/custom-404.json', args: ['custom-404-1.19.1'],
        };
        if (version === '1.19.1' && name === 'basic-auth-scope') return {
            name, recorder: 'tools/record-app-basic-auth.mjs', file: version + '/' + name + '.json',
            outputFile: true, args: ['--scope'],
        };
        if (version === '1.19.1' && name === 'charx-repeat') return {
            name, recorder: 'tools/probe-characters-import.mjs', file: version + '/' + name + '.json',
            args: ['--charx-repeat-1.19.1'],
        };
        if (name === 'backgrounds-ordinary') return {
            name, recorder: 'tools/record-backgrounds-ordinary.mjs', file: version + '/' + name + '.json', args: [version],
        };
        if (['sprites-list-ordinary', 'preset-category-isolation', 'background-folder-edit', 'background-folder-picker',
            'owned-attachments', 'parsed-theme-export', 'preset-save-slash', 'profile-settings-catalog',
            'sentencepiece-ordinary', 'stats-replacement'].includes(name)) return {
            name, recorder: 'tools/record-' + name + '.mjs', file: version + '/' + name + '.json', versionBeforeOutputDirectory: true, args: [version],
        };
        if (name === 'settings-snapshots-ordinary') return {
            name, recorder: 'tools/record-settings-snapshots-ordinary.mjs', file: version + '/' + name + '.json', args: [version],
        };
        const portable = {
            'background-rename-roundtrip': 'tools/scoped/record-background-rename-roundtrip.mjs',
            'character-cache-reopen': 'tools/record-character-cache-reopen.mjs',
            'context-restore': 'tools/scoped/record-context-restore.mjs',
            'css-overlay': 'tools/record-css-overlay.mjs',
            'flat-secret-restart': 'tools/record-flat-secret-restart.mjs',
            'icon-cache': 'tools/record-icon-cache.mjs',
            'quick-replies-ordinary': 'tools/scoped/record-quick-replies-ordinary.mjs',
            'quick-reply-v2': 'tools/scoped/record-quick-reply-v2.mjs',
            'theme-edit': 'tools/record-theme-edit.mjs',
            'ui-read-aliases': 'tools/record-ui-read-aliases.mjs',
            'compression-ordinary': 'tools/scoped/record-compression-ordinary.mjs',
            'chat-backup-retrieval': 'tools/record-chat-backup-retrieval.mjs',
            'moving-ui-ordinary': 'tools/scoped/record-moving-ui-ordinary.mjs',
            'chat-rename-reopen': 'tools/scoped/record-chat-rename-reopen.mjs',
            'access-log-normal': 'tools/record-access-log-normal.mjs',
            'heartbeat-block': 'tools/record-heartbeat-block.mjs',
            'loopback-json-completion': 'tools/record-loopback-json-completion.mjs',
            'loopback-sse': 'tools/record-loopback-sse.mjs',
            'vector-maintenance': 'tools/record-vector-maintenance.mjs',
            'extension-metadata': 'tools/scoped/record-extension-metadata.mjs',
            'secret-lifecycle': 'tools/record-secret-lifecycle.mjs',
            'gallery-ordinary': 'tools/scoped/record-gallery-ordinary.mjs',
            'settings-roundtrip': 'tools/record-settings-roundtrip.mjs',
            'local-tiktoken': 'tools/record-local-tiktoken.mjs',
            'presets-ordinary': 'tools/scoped/record-presets-ordinary.mjs',
        };
        if (Object.hasOwn(portable, name)) return {
            name, recorder: portable[name], file: version + '/' + name + '.json', outputFile: true, args: [],
        };
        if (['sprites-delete-ordinary', 'character-duplicate-ordinary', 'reasoning-recreate', 'background-rename-conflict', 'theme-selection', 'admin-delete-lifecycle', 'lib-method-validators', 'chat-backup-retention', 'css-edit-validators', 'background-folder-membership', 'gallery-import-order', 'avatar-image-reopen', 'gallery-gif-reopen', 'chat-transcript-export', 'quick-reply-context-link'].includes(name)) return {
            name, recorder: 'tools/' + (['reasoning-recreate', 'background-rename-conflict', 'admin-delete-lifecycle', 'chat-backup-retention', 'background-folder-membership', 'avatar-image-reopen', 'gallery-gif-reopen', 'chat-transcript-export'].includes(name) ? 'scoped/' : '') + 'record-' + name + '.mjs', file: version + '/' + name + '.json', outputFile: true, args: [version],
        };
        if (name === 'byaf-icons') return {
            name, recorder: 'tools/probe-characters-import.mjs', file: version + '/byaf-icons.json', args: ['--byaf-icons-' + version],
        };
        if ((name === 'account-backup' || name === 'horde') && version === '1.19.1') return {
            name, recorder: 'tools/probe-' + name + '.mjs', file: version + '/' + name + '.json', args: [version],
        };
        if (name === 'fresh-start' && version === '1.19.1') return {
            name, recorder: 'tools/probe-node-reference.mjs', file: version + '/fresh-start.json', args: ['fresh-start-1.19.1'], seedLibrary: true,
        };
        if (['image-metadata-folder-update', 'image-metadata-folder-delete', 'image-metadata-folder-create', 'image-metadata-set-thumbnails'].includes(name)) return {
            name, recorder: 'tools/probe-' + name + '.mjs',
            file: version === '1.19.1' ? '1.19.1/' + name + '.json' : 'sillytavern-1.19.0-' + name + '.json',
            args: [version], useGoSource: true,
        };
        if (['character-disk-cache', 'settings-get', 'settings-save', 'backgrounds-all', 'backgrounds-upload'].includes(name)) return {
            name, recorder: 'tools/probe-' + name + '.mjs',
            file: version === '1.19.1' ? '1.19.1/' + name + '.json' : 'sillytavern-1.19.0-' + name + '.json',
            args: [version], ...((name.startsWith('backgrounds-') || name === 'settings-save') ? { useGoSource: true } : {}),
        };
        if (name === 'config-init') return { name, recorder: 'tools/probe-config-init.mjs', file: version === '1.19.0' ? 'sillytavern-1.19.0-config-init.json' : '1.19.1/config-init.json', args: [version] };
        if (name === 'account-session-ordinary' && version === '1.19.1') return { name, recorder: 'tools/account-session-191/record.mjs', file: '1.19.1/account-session-ordinary.json', args: [] };
        if (version === '1.19.1' && name === 'group-chat-export') return {
            name, recorder: 'tools/scoped/check-group-chat-export.mjs', file: version + '/group-chat-export.json', outputFile: true, args: [version],
        };
        if (name === 'world-import-edit') return {
            name, recorder: 'tools/scoped/record-world-import-edit.mjs', file: version + '/world-import-edit.json', outputFile: true, args: [],
        };
        if (name === 'worldinfo-ordinary' && version === '1.19.1') return { name, recorder: 'tools/probe-worldinfo-routes.mjs', file: '1.19.1/worldinfo-ordinary.json', args: ['--ordinary', version] };
        const recording = activeSweepRecorder(version, name);
        if (recording) return recording;
        throw Error('no verified scoped recorder for ' + version + '/' + name);
    });
}
export function verifyOwner(evidence, version, row) {
    if (!row.file.includes('/')) return; // top-level historical declarations use the immutable rollup
    const scoped = evidence.scopedProfiles.find(p => p.version === version && p.upstream === profiles[version].sha);
    if (!scoped?.captures.some(x => version + '/' + x.name === row.file && x.recorder === row.recorder)) throw Error('scoped recorder not registered: ' + row.name);
}
export function captureArguments(row, out, repositoryRoot) {
    if (row.versionBeforeOutputDirectory) {
        const directory = path.dirname(path.join(out, 'tests/oracle', row.file));
        return { mkdir: directory, args: [...row.args, directory] };
    }
    const destination = row.outputFile ? path.join(out, 'tests/oracle', row.file) : out;
    return { mkdir: row.outputFile ? path.dirname(destination) : null,
        args: [destination, ...row.args, ...(row.useGoSource ? [repositoryRoot] : [])] };
}

const hash = b => createHash('sha256').update(b).digest('hex');
export function verifyOutput(dir, expectedFile, expectedBytes, inputs = new Map()) {
    const files = [];
    const visit = rel => {
        for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
            const child = path.posix.join(rel, e.name);
            if (e.isDirectory()) visit(child);
            else if (e.isFile()) files.push(child);
            else throw Error('non-regular recorder output: ' + child);
        }
    };
    visit('');
    const rel = 'tests/oracle/' + expectedFile;
    const expected = [rel, ...inputs.keys()].sort();
    files.sort();
    if (files.length !== expected.length || files.some((name, i) => name !== expected[i])) {
        throw Error('unexpected or missing recorder outputs: ' + JSON.stringify(files));
    }
    for (const [input, bytes] of inputs) {
        if (!readFileSync(path.join(dir, input)).equals(bytes)) throw Error('modified a seeded oracle input: ' + input);
    }
    const actual = readFileSync(path.join(dir, rel));
    if (!actual.equals(expectedBytes)) throw Error('capture drift ' + expectedFile + ': actual ' + hash(actual) + ', expected ' + hash(expectedBytes));
    return hash(actual);
}
export function run(version, checkout, names) {
    const rows = plan(version, names);
    const profile = profiles[version];
    const src = realpathSync(checkout);
    const git = (...args) => execFileSync('git', args, { cwd: src, encoding: 'utf8' }).trim();
    if (git('rev-parse', 'HEAD') !== profile.sha || git('rev-parse', '--abbrev-ref', 'HEAD') !== 'release' || git('status', '--porcelain', '--untracked-files=no')) throw Error('wrong or modified upstream release checkout');
    if (JSON.parse(readFileSync(path.join(src, 'package.json'))).version !== version || hash(readFileSync(path.join(src, 'package-lock.json'))) !== profile.lock) throw Error('wrong upstream package identity');
    const deps = path.join(src, 'node_modules');
    if (!lstatSync(deps).isDirectory() || realpathSync(deps) !== deps) throw Error('requires dependencies physically installed in upstream checkout');
    const evidence = checkEvidence(root);
    if (evidence.errors.length) throw Error('invalid committed evidence: ' + JSON.stringify(evidence.errors));
    const captured = [];
    for (const row of rows) {
        verifyOwner(evidence, version, row);
        const expected = readFileSync(path.join(root, 'tests/oracle', row.file));
        const tmp = mkdtempSync(path.join(os.tmpdir(), 'gotavern-profile-replay-'));
        try {
            const out = path.join(tmp, 'out');
            mkdirSync(out);
            const inputs = new Map();
            if (row.seedLibrary) {
                const dir = 'upstream/generated';
                const artifact = dir + '/lib.js';
                const build = JSON.parse(readFileSync(path.join(root, dir, 'build-info.json'), 'utf8'));
                const bytes = readFileSync(path.join(root, artifact));
                if (build.commit !== profile.sha || build.version !== version || build.sha256 !== hash(bytes)) {
                    throw Error('fresh-start requires an independently verified active stock library');
                }
                mkdirSync(path.join(out, dir), { recursive: true });
                writeFileSync(path.join(out, artifact), bytes, { mode: 0o444 });
                inputs.set(artifact, bytes);
            }
            let recorder = path.join(root, row.recorder);
            if (row.name === 'config-init') {
                // Bare npm imports resolve beside this disposable script, not the caller's module tree.
                const staging = path.join(tmp, 'recorder');
                mkdirSync(path.join(staging, 'lib'), { recursive: true });
                symlinkSync(deps, path.join(staging, 'node_modules'), 'junction');
                copyFileSync(path.join(root, 'tools/lib/upstream-pin.mjs'), path.join(staging, 'lib/upstream-pin.mjs'));
                copyFileSync(recorder, path.join(staging, 'probe.mjs'));
                recorder = path.join(staging, 'probe.mjs');
            }
            const capture = captureArguments(row, out, root);
            if (capture.mkdir) mkdirSync(capture.mkdir, { recursive: true });
            const env = { ...process.env };
            delete env.GOTAVERN_RECORDING_VERSION;
            delete env.GOTAVERN_RECORDING_SOURCE;
            if (row.environment) {
                env.GOTAVERN_RECORDING_VERSION = version;
                env.GOTAVERN_RECORDING_SOURCE = root;
            }
            execFileSync(process.execPath, [recorder, src, ...capture.args], { cwd: tmp, stdio: 'inherit', env });
            const receipt = { version, upstream: profile.sha, fixture: row.file, sha256: verifyOutput(out, row.file, expected, inputs) };
            captured.push(receipt);
            console.log(JSON.stringify(receipt));
        } finally { rmSync(tmp, { recursive: true, force: true }); }
    }
    console.log('Scoped replay: ' + rows.length + ' requested, ' + rows.length + ' matched; not full release qualification.');
    return captured;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [version, checkout, ...names] = process.argv.slice(2);
    run(version, checkout, names);
}
