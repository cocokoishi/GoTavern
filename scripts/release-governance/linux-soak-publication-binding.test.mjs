// The tested step consumes a protected *digest*. These synthetic values never prove elapsed time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const workflow = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');
const title = '      - name: Match the Beta 2 Linux binary to the independently approved continuous soak\n';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('production tag step binds HEAD and the extracted amd64 executable, not the archive or report digest', {skip: process.platform !== 'linux'}, t => {
    const blocks = workflow.split(title);
    assert.equal(blocks.length, 2);
    const step = blocks[1].split('\n      - name:',1)[0];
    assert.match(step, /if: github\.event_name == 'push' && github\.ref_type == 'tag' && github\.ref_name == 'v0\.1\.0-beta\.2'/);
    assert.ok(step.includes('BETA2_SOAK_ATTESTATION: ${{ secrets.GOTAVERN_BETA2_SOAK_ATTESTATION }}'));
    const lines = step.split('        run: |\n')[1].trimEnd().split('\n');
    assert.ok(lines.every(line => line.startsWith('          ')));
    const command = lines.map(line => line.slice(10)).join('\n');
    const root = mkdtempSync(path.join(tmpdir(), 'synthetic-soak-publish-'));
    t.after(() => rmSync(root,{recursive:true,force:true}));
    const env = { PATH:process.env.PATH, HOME:root, RUNNER_TEMP:root, GITHUB_STEP_SUMMARY:path.join(root,'summary') };
    const run = (bin,args) => execFileSync(bin,args,{cwd:root,env,encoding:'utf8'});
    run('git',['init','-q']);
    for (const dir of ['scripts/release-governance','dist','stage']) mkdirSync(path.join(root,dir),{recursive:true});
    copyFileSync(new URL('./beta2-soak-attestation.mjs',import.meta.url),path.join(root,'scripts/release-governance/beta2-soak-attestation.mjs'));
    const cli = 'scripts/release-governance/beta2-soak-attestation.mjs';
    run('git',['add',cli]);
    run('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgsign=false','commit','-qm','synthetic subject']);
    const head = run('git',['rev-parse','HEAD']).trim();
    const product = Buffer.from('ordinary bytes, not executable');
    const report = digest('synthetic pointer, not a report'); const binary = digest(product);
    const archive = 'dist/gotavern-linux-amd64.tar.gz';
    writeFileSync(path.join(root,'stage/gotavern'),product);
    const pack = () => run('tar',['-czf',archive,'-C','stage','./gotavern']);
    pack();
    const exercise = (revision,subject,ok) => {
        rmSync(env.GITHUB_STEP_SUMMARY,{force:true});
        const res = spawnSync('bash',['-c',command],{cwd:root,env:{...env,BETA2_SOAK_ATTESTATION:['beta2-mixed-work-v2',revision,subject,report].join(':')},encoding:'utf8'});
        if (ok) {
            assert.equal(res.status,0,res.stderr);
            assert.ok(readFileSync(env.GITHUB_STEP_SUMMARY,'utf8').includes(report));
        } else {
            assert.notEqual(res.status,0);
            assert.equal(existsSync(env.GITHUB_STEP_SUMMARY),false);
        }
    };
    exercise(head,binary,true);
    exercise('f'.repeat(40),binary,false);
    exercise(head,digest(readFileSync(path.join(root,archive))),false);
    exercise(head,report,false);
    writeFileSync(path.join(root,'stage/gotavern'),'different packaged executable'); pack();
    exercise(head,binary,false);
    rmSync(path.join(root,archive)); exercise(head,binary,false);
});
