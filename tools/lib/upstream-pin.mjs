import { readFileSync } from 'node:fs';
import path from 'node:path';

export function readUpstreamPin(repositoryRoot) {
    const upstream = path.join(repositoryRoot, 'upstream');
    const read = name => readFileSync(path.join(upstream, name), 'utf8').trim();
    const version = read('SILLYTAVERN_VERSION');
    const commit = read('SILLYTAVERN_COMMIT');
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
        throw new Error('SILLYTAVERN_VERSION must contain a stable major.minor.patch version');
    }
    if (!/^[0-9a-f]{40}$/.test(commit)) {
        throw new Error('SILLYTAVERN_COMMIT must contain one full lowercase Git commit SHA');
    }
    return { version, commit };
}

// The selected probe owns the filename. Reading the previous version's name
// could silently leave the old default config in a new build.
export function selectedDefaultConfig(earlyRuns, serialResults, pin) {
    const declarations = earlyRuns.filter(probe => probe.script === 'probe-config-init.mjs');
    if (declarations.length === 0) return undefined;
    if (declarations.length !== 1) throw new Error('expected one selected config-init declaration');
    const { fixture } = declarations[0];
    const result = serialResults.get(fixture);
    if (!result) throw new Error(`missing selected config-init fixture: ${fixture}`);
    // executeProbe has already attributed these errors; do not use its first
    // capture after a failed second run or a stability mismatch.
    if (result.errors.length) return undefined;
    if (result.fixture == null) throw new Error(`missing selected config-init fixture: ${fixture}`);
    const capture = JSON.parse(result.fixture);
    if (capture?.baseline?.version !== pin.version || capture?.baseline?.commit !== pin.commit) {
        throw new Error(`config-init fixture has the wrong upstream baseline: ${fixture}`);
    }
    const yaml = capture.scenarios?.fresh?.outputYaml;
    if (typeof yaml !== 'string' || yaml.trim() === '') {
        throw new Error(`missing fresh output YAML in config-init fixture: ${fixture}`);
    }
    return { yaml, fixture, bytes: result.fixture };
}
