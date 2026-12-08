import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkEvidence } from '../../tools/oracle/evidence-profiles.mjs';
import { repositoryRootDefault } from '../../tools/oracle/manifest.mjs';

test('evidence registry rejects historical rewrites, scoped drift, orphans and missing recorders', t => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'oracle-profile-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const fixture = rel => path.join(root, 'tests/oracle', rel);
    cpSync(path.join(repositoryRootDefault, 'tests/oracle'), fixture(''), { recursive: true });
    const profile = checkEvidence(repositoryRootDefault);
    assert.deepEqual(profile.errors, []);
    assert.equal(profile.historicalFiles, 123);
    for (const { recorder } of profile.scopedProfiles.flatMap(p => p.captures)) if (recorder) {
        const file = path.join(root, recorder);
        mkdirSync(path.dirname(file), { recursive: true });
        cpSync(path.join(repositoryRootDefault, recorder), file);
    }
    assert.deepEqual(checkEvidence(root).errors, []);
    const changed = (file, expected) => {
        const old = readFileSync(file);
        try {
            writeFileSync(file, Buffer.concat([old, Buffer.from('\n')]));
            assert.ok(checkEvidence(root).errors.some(e => e.subject === expected));
        } finally { writeFileSync(file, old); }
    };
    changed(fixture('sillytavern-1.19.0-account-session.json'), '1.19.0');
    changed(fixture('1.19.1/account-session-ordinary.json'), 'account-session-ordinary.json');
    changed(fixture('1.19.0/app-basic-auth.json'), 'app-basic-auth.json');
    mkdirSync(fixture('1.19.0/extra'));
    writeFileSync(fixture('1.19.0/extra/unowned.json'), '{}');
    writeFileSync(fixture('1.19.0/unowned.json'), '{}');
    writeFileSync(fixture('1.19.1/unowned.json'), '{}');
    mkdirSync(fixture('1.19.2'));
    rmSync(path.join(root, 'tools/account-session-191/record.mjs'));
    rmSync(fixture('1.19.1/fresh-start.json'));
    const errors = checkEvidence(root).errors;
    for (const subject of ['1.19.0/extra', '1.19.0/unowned.json', '1.19.1/unowned.json', '1.19.2', 'fresh-start.json']) assert.ok(errors.some(e => e.subject === subject));
    assert.ok(errors.some(e => e.subject === 'account-session-ordinary.json' && e.message.startsWith('missing recorder')));
});
