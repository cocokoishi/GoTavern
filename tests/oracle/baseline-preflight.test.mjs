import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configRunForPin } from '../../tools/lib/upstream-pin.mjs';
import { bindDeclaredProbe, readSelectedCapture, requireSelectedBaseline } from '../../tools/oracle/baseline-preflight.mjs';
import { plan } from '../../tools/oracle/profile-runner.mjs';

const a = { version: '1.19.0', commit: '06bde939fb1e9c4c8d8641d810f0a916b5bce127' };
const b = { version: '1.19.1', commit: '82b64a45c34facbc98ff4b9f33c067d3ccab6a17' };
const config = { script: 'probe-config-init.mjs', fixture: 'sillytavern-1.19.0-config-init.json', args: [] };
const session = { script: 'probe-account-session.mjs', fixture: 'sillytavern-1.19.0-account-session.json', args: [] };
const log = { script: 'probe-access-log-migration.mjs', fixture: 'sillytavern-1.19.0-access-log-migration.json', args: [] };

test('a newer sweep cannot overwrite or reuse the old family', () => {
    assert.doesNotThrow(() => requireSelectedBaseline(a, [config, session, log]));
    const prepared = [configRunForPin(config, b), bindDeclaredProbe(b, session)];
    assert.deepEqual(prepared.map(p => p.fixture), ['1.19.1/config-init.json', '1.19.1/account-session.json']);
    assert.doesNotThrow(() => requireSelectedBaseline(b, prepared));
    assert.throws(() => requireSelectedBaseline(b, [...prepared, log]), /probe-access-log-migration.*No historical fixture was rewritten/);
    assert.throws(() => requireSelectedBaseline(b, [session]), /probe-account-session/);
    for (const name of ['account-backup', 'horde']) {
        const probe = bindDeclaredProbe(b, { script: 'probe-' + name + '.mjs', fixture: 'sillytavern-1.19.0-' + name + '.json', args: [] });
        assert.deepEqual([probe.fixture, probe.args], ['1.19.1/' + name + '.json', ['1.19.1']]);
        assert.doesNotThrow(() => requireSelectedBaseline(b, [probe]));
    }
    assert.throws(() => requireSelectedBaseline(a, prepared), /unexpected non-historical output/);
    assert.throws(() => requireSelectedBaseline({ ...b, commit: a.commit }, prepared), /no oracle recording family/);
    assert.throws(() => requireSelectedBaseline(b, []), /selection is empty/);
    assert.throws(() => bindDeclaredProbe(b, { ...session, fixture: 'fake.json' }), /unexpected historical/);
});

test('the active output must be fresh, solitary and tied to the selected pin', t => {
    const scratch = mkdtempSync(path.join(os.tmpdir(), 'gotavern-selected-test-'));
    t.after(() => rmSync(scratch, { recursive: true, force: true }));
    const expected = '1.19.1/account-session.json';
    const dir = path.join(scratch, 'tests/oracle/1.19.1');
    mkdirSync(dir, { recursive: true });
    assert.throws(() => readSelectedCapture(scratch, expected, b), /did not produce only/);
    const file = path.join(dir, 'account-session.json');
    writeFileSync(file, JSON.stringify({ baseline: a }));
    assert.throws(() => readSelectedCapture(scratch, expected, b), /different upstream baseline/);
    writeFileSync(file, JSON.stringify({ baseline: b }));
    assert.deepEqual(JSON.parse(readSelectedCapture(scratch, expected, b)).baseline, b);
    writeFileSync(path.join(dir, 'extra.json'), '{}');
    assert.throws(() => readSelectedCapture(scratch, expected, b), /did not produce only/);
});


test('only the canonical activated command-line recorder is admissible',()=>{
    const legacy={script:'probe-commandline-paths.mjs',fixture:'sillytavern-1.19.0-commandline-paths.json',args:[]};
    const current=bindDeclaredProbe(b,legacy);
    assert.deepEqual(current,{...legacy,fixture:'1.19.1/commandline-paths.json',args:['1.19.1']});
    assert.equal(bindDeclaredProbe(a,legacy),legacy);
    assert.doesNotThrow(()=>requireSelectedBaseline(a,[legacy]));
    assert.doesNotThrow(()=>requireSelectedBaseline(b,[current]));
    assert.throws(()=>requireSelectedBaseline(b,[{...current,args:['1.19.0']}]),/probe-commandline-paths/);
    assert.throws(()=>requireSelectedBaseline(b,[{...current,args:[]}]),/probe-commandline-paths/);
    assert.throws(()=>requireSelectedBaseline(b,[{...current,fixture:'1.19.1/path-flag-aliases.json'}]),/probe-commandline-paths/);
    assert.throws(()=>requireSelectedBaseline(b,[{...current,script:'record-path-flag-aliases.mjs'}]),/record-path-flag-aliases/);
    assert.throws(()=>requireSelectedBaseline(b,[current,log]),/probe-access-log-migration.*No historical fixture was rewritten/);
    const bytes=readFileSync(new URL(current.fixture,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),'a5236b225c7e11e665abd9fea5d859d9d3eafc4a0f27821fffcaf4e0e2087dee');
    const frozen=JSON.parse(bytes);
    assert.deepEqual(frozen.baseline,b);
    assert.ok(frozen.scenarios && typeof frozen.scenarios==='object' && !Array.isArray(frozen.scenarios));
    assert.equal(Object.keys(frozen.scenarios).length,30);
    const [scoped]=plan('1.19.1',['commandline-paths']);
    assert.equal(scoped.recorder,'tools/probe-commandline-paths.mjs');
    assert.equal(scoped.file,current.fixture);
    assert.deepEqual(scoped.args,current.args);
    assert.throws(()=>plan('1.19.0',['commandline-paths']),/no verified scoped recorder/);

});


test('settings aggregation binds only to its observed exact active bytes',()=>{
    const legacy={script:'probe-settings-get.mjs',fixture:'sillytavern-1.19.0-settings-get.json',args:[]};
    const current=bindDeclaredProbe(b,legacy);
    assert.deepEqual(current,{...legacy,fixture:'1.19.1/settings-get.json',args:['1.19.1']});
    assert.equal(bindDeclaredProbe(a,legacy),legacy);
    assert.doesNotThrow(()=>requireSelectedBaseline(b,[current]));
    assert.throws(()=>requireSelectedBaseline(b,[{...current,args:['1.19.0']}]),/probe-settings-get/);
    assert.throws(()=>requireSelectedBaseline(b,[{...current,fixture:legacy.fixture}]),/probe-settings-get/);
    const raw=readFileSync(new URL(current.fixture,import.meta.url));
    assert.equal(createHash('sha256').update(raw).digest('hex'),'6b7cf5136020d7e6ea093349d119839dc3fb8c43f8aa5dda98a8232e4c07fbd5');
    const recorded=JSON.parse(raw);
    assert.deepEqual(recorded.baseline,b);
    assert.deepEqual(recorded.state,{filesystemUnchanged:true,accountRecordUnchanged:true,malformedFilesUnchanged:true});
    assert.deepEqual(Object.fromEntries(Object.entries(recorded.responses).map(([k,v])=>[k,v.status])),
        {unauthorized:403,settings:200,malformedUtf8:200,missingSettings:500});
});

test('two modes of a single recorder must bind to distinct active outputs', () => {
    const fresh = { script: 'probe-node-reference.mjs', fixture: 'sillytavern-1.19.0-fresh-start.json', args: [] };
    const custom = { ...fresh, fixture: 'sillytavern-1.19.0-custom-404.json', args: ['custom-404'] };
    const rows = [fresh, custom].map(p => bindDeclaredProbe(b, p));
    assert.deepEqual(rows.map(p => [p.fixture, p.args]), [
        ['1.19.1/fresh-start.json', ['fresh-start-1.19.1']],
        ['1.19.1/custom-404.json', ['custom-404-1.19.1']],
    ]);
    assert.doesNotThrow(() => requireSelectedBaseline(b, rows));
    assert.throws(() => bindDeclaredProbe(b, { ...fresh, args: custom.args }), /unexpected historical/);
    assert.throws(() => requireSelectedBaseline(b, [{ ...rows[0], args: rows[1].args }]), /incomplete/);
    assert.throws(() => requireSelectedBaseline(b, [rows[0], rows[0]]), /incomplete/);
    assert.throws(() => requireSelectedBaseline(b, [{ ...rows[0], script: session.script }]), /incomplete/);
});

test('every declared recorder has a distinct, pin-specific full-sweep destination', async () => {
    const { parseDeclarations } = await import('../../tools/oracle/manifest.mjs');
    const { readdirSync } = await import('node:fs');
    const tools = new URL('../../tools/', import.meta.url);
    const declarations = readdirSync(tools).filter(file => /^probe-.*\.mjs$/.test(file)).flatMap(script => {
        const source = readFileSync(new URL(script, tools), 'utf8');
        const { entries } = parseDeclarations({ script, source });
        assert.ok(entries.length, script);
        return entries;
    });
    assert.ok(declarations.length > 0);
    const bound = declarations.map(p => bindDeclaredProbe(b, configRunForPin(p, b)));
    requireSelectedBaseline(b, bound);
    for (const [index, row] of bound.entries()) {
        assert.equal(row.fixture, declarations[index].fixture.replace(/^sillytavern-1\.19\.0-/, '1.19.1/'));
        assert.throws(() => requireSelectedBaseline(b, [{ ...row, args: [...row.args, 'wrong-mode'] }]), /incomplete/);
        assert.throws(() => requireSelectedBaseline(b, [{ ...row, fixture: declarations[index].fixture }]), /incomplete/);
    }
    assert.throws(() => requireSelectedBaseline(b, [{ ...bound[0], script: 'probe-unregistered.mjs' }]), /incomplete/);
});
