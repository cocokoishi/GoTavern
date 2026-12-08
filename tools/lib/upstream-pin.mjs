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

// Historical declarations describe the original recorder output. Only this recorder has
// demonstrated the same operation on BOTH pins; never remap an unrelated declaration.
const configBaselines = new Map([
    ['1.19.0', { commit: '06bde939fb1e9c4c8d8641d810f0a916b5bce127', fixture: 'sillytavern-1.19.0-config-init.json' }],
    ['1.19.1', { commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17', fixture: '1.19.1/config-init.json' }],
]);

export function configInitBaseline(version) {
    const baseline = configBaselines.get(version);
    if (!baseline) throw new Error(`unknown config-init version: ${version}`);
    return { ...baseline };
}

function checkedConfigBaseline(pin) {
    const baseline = configInitBaseline(pin.version);
    if (baseline.commit !== pin.commit) throw new Error('unknown config-init upstream version/commit pair');
    return baseline;
}

export function configRunForPin(probe, pin) {
    if (probe.script !== 'probe-config-init.mjs') return probe;
    if (probe.fixture !== configInitBaseline('1.19.0').fixture || probe.args?.length) {
        throw new Error('unexpected historical config-init declaration');
    }
    const { fixture } = checkedConfigBaseline(pin);
    return { ...probe, fixture, args: [pin.version] };
}

// The selected probe owns the filename. Reading the previous version's name
// could silently leave the old default config in a new build.
export function selectedDefaultConfig(earlyRuns, serialResults, pin) {
    const declarations = earlyRuns.filter(probe => probe.script === 'probe-config-init.mjs');
    if (declarations.length === 0) return undefined;
    if (declarations.length !== 1) throw new Error('expected one selected config-init declaration');
    const { fixture } = declarations[0];
    if (fixture !== checkedConfigBaseline(pin).fixture) throw new Error('unexpected selected config-init filename');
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
