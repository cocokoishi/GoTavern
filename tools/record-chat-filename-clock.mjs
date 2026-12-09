// Offline: call the original exported formatter, without booting a server or changing system time.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, output, version] = process.argv.slice(2);
const pins = {
    '1.19.0': ['06bde939fb1e9c4c8d8641d810f0a916b5bce127', '5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],
    '1.19.1': ['82b64a45c34facbc98ff4b9f33c067d3ccab6a17', 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'],
};
assert(Object.hasOwn(pins, version) && source && output, 'usage: node recorder STOCK EMPTY_OUTPUT VERSION');
const [commit, lock] = pins[version];
const root = realpathSync(source);
const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim();
assert.equal(git('rev-parse', 'HEAD'), commit);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.equal(JSON.parse(readFileSync(path.join(root, 'package.json'))).version, version);
assert.equal(createHash('sha256').update(readFileSync(path.join(root, 'package-lock.json'))).digest('hex'), lock);
assert.equal(realpathSync(path.join(root, 'node_modules')), path.join(root, 'node_modules'));
assert.ok(!existsSync(output), 'capture output already exists');
const instants = ['2024-02-29T23:59:59.999Z', '2024-03-01T00:00:00.000Z',
        '2024-03-10T06:59:59.999Z', '2024-03-10T07:00:00.000Z',
        '2024-11-03T05:30:00.007Z', '2024-11-03T06:30:00.007Z',
        '2024-12-31T15:59:59.099Z', '2024-12-31T16:00:00.100Z'];
const observations = [];
const moduleURL = pathToFileURL(path.join(root, 'src/util.js')).href;
for (const zone of ['UTC', 'Asia/Shanghai', 'America/New_York']) {
    const code = `
        import assert from 'node:assert/strict';
        const {humanizedDateTime} = await import(process.argv[1]);
        const zone = process.env.TZ;
        assert.equal(new Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
        const rows = JSON.parse(process.argv[2]).map(instant => ({zone, instant, suffix: humanizedDateTime(Date.parse(instant))}));
        process.stdout.write(JSON.stringify(rows));
    `;
    const bytes = execFileSync(process.execPath, ['--input-type=module', '-e', code, moduleURL, JSON.stringify(instants)],
        {env: {...process.env, TZ: zone}, encoding: 'utf8'});
    observations.push(...JSON.parse(bytes));
}
writeFileSync(output, JSON.stringify({baseline: {version, commit}, observations}, null, 2) + '\n', {flag: 'wx'});
