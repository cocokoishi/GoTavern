// These capture identities belong to the evidence, never to the active Go runtime pin.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const historicalVersion = '1.19.0';
const historicalDigest = '927ed2d53cddcb828d757171875ee8491391a8d90fa80d06c0b04c893cbf84b6';
const version = '1.19.1';
const upstream = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
// filename, observed-byte digest, recorder (null = external observation; no committed recorder).
const captures = [
    ['account-admin.json', '603454b312125faeb33eb313a09fa8c1199f9a8e2c05b4e502f36078c62e78fd', 'tools/probe-account-admin.mjs'],
    ['account-backup.json', '3fe2a73bada19808b44cfbc89191f44d3ce413d3238a5f4bfcc254b0785913aa', 'tools/probe-account-backup.mjs'],
    ['account-session-ordinary.json', '28469b95bacc43425d6635c0250cb1747b5dbd3e83ab7ed51720283175db4acd', 'tools/account-session-191/record.mjs'],
    ['account-session.json', 'd21794511ecff0244a5a20247186cf1918e2ae2aad00e5cf39e46ce9f38881c9', 'tools/probe-account-session.mjs'],
    ['basic-auth-scope.json', 'e17dcf9b66f6a0b5d80bbd097194ca29ed07898e6d784b49f08526f35515b29b', null],
    ['charx-repeat.json', '1dc987e40e6f99bad461ac98c02173b177a8a200b7917a96e1417cabd5c55c36', 'tools/probe-characters-import.mjs'],
    ['config-init.json', '7f5577c5996b704e4c5a408b406f3c499d279f074948cbd41df866f77f588be2', 'tools/probe-config-init.mjs'],
    ['fresh-start.json', 'a80f6991733e85d18bafffd7c6ea3ca30277e67d8b29608679a847201103d7f5', 'tools/probe-node-reference.mjs'],
    ['horde.json', '84bc0f1b3a73f830372098c7daabbd9e660f1445215e573158d4d278d284ef3a', 'tools/probe-horde.mjs'],
];

export function checkEvidence(root) {
    const dir = path.join(root, 'tests/oracle');
    const errors = [];
    const bad = (subject, message) => errors.push({ code: 'evidence-profile', subject, message });
    const entries = readdirSync(dir, { withFileTypes: true });
    const history = entries.filter(e => e.name.startsWith('sillytavern-' + historicalVersion + '-') && e.name.endsWith('.json')).map(e => e.name).sort();
    const hashFile = file => lstatSync(file).isFile() ? digest(readFileSync(file)) : 'not-a-regular-file';
    // Equivalent to LC_ALL=C sha256sum sillytavern-1.19.0-*.json | sha256sum in tests/oracle/.
    const rollup = history.map(name => hashFile(path.join(dir, name)) + '  ' + name + '\n').join('');
    if (digest(rollup) !== historicalDigest) bad(historicalVersion, 'historical file list or observed bytes changed; do not repoint these captures');
    for (const e of entries) if (/^\d+\.\d+\.\d+/.test(e.name) && e.name !== version) bad(e.name, 'unregistered version directory');
    const scoped = path.join(dir, version);
    const rows = captures.map(([name, sha256, recorder]) => ({ name, sha256, recorder }));
    if (!existsSync(scoped) || !lstatSync(scoped).isDirectory()) bad(version, 'missing scoped evidence directory');
    else {
        const names = new Set(rows.map(row => row.name));
        if (names.size !== rows.length) bad(version, 'duplicate scoped owner');
        for (const e of readdirSync(scoped, { withFileTypes: true })) {
            if (!e.isFile() || !names.has(e.name)) bad(version + '/' + e.name, 'unregistered scoped entry or not a regular file');
        }
        for (const { name, sha256, recorder } of rows) {
            const file = path.join(scoped, name);
            if (recorder && (!existsSync(path.join(root, recorder)) || !lstatSync(path.join(root, recorder)).isFile())) bad(name, 'missing recorder: ' + recorder);
            if (!existsSync(file) || hashFile(file) !== sha256) { bad(name, 'missing capture or observed bytes changed'); continue; }
            const value = JSON.parse(readFileSync(file, 'utf8'));
            const matches = name === 'basic-auth-scope.json' ? value.upstream === upstream : value.baseline?.version === version && value.baseline?.commit === upstream;
            if (!matches) bad(name, 'fixture upstream identity does not match evidence profile');
        }
    }
    return { historicalVersion, historicalFiles: history.length, historicalDigest, version, upstream, captures: rows, errors };
}
