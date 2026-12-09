// Prepare a disposable copy for the native Windows probe. This helper never
// executes the packaged binary or installs dependencies. The Windows probe
// validates the PE and version, launches it, and emits the final receipt.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {readUpstreamPin} from '../lib/upstream-pin.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8', env: {...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'false'},
}).trim();

export function offlineStockConfig(template) {
    const lineEnding = template.includes('\r\n') ? '\r\n' : '\n';
    const normalized = template.replaceAll('\r\n','\n');
    const start = normalized.indexOf('\nextensions:\n');
    assert.ok(start > 0, 'stock extension configuration shape changed');
    const section = normalized.slice(start).match(/^\nextensions:\n(?:^ +[^\n]*\n)*/m)?.[0];
    assert.ok(section, 'stock extension configuration missing');
    let blocked = section;
    for (const [indent,key] of [['  ','enabled'],['  ','autoUpdate'],['    ','autoDownload']]) {
        const pattern=new RegExp('^'+indent+key+': (true|false)$','m');
        assert.match(blocked,pattern,'missing extension setting '+key);
        blocked=blocked.replace(pattern,indent+key+': false');
    }
    let result=normalized.slice(0,start)+blocked+normalized.slice(start+section.length);
    for (const key of ['enableDownloadableTokenizers','enableServerPluginsAutoUpdate']) {
        const pattern=new RegExp('^'+key+': (true|false)$','m');
        assert.match(result,pattern,'missing local-only setting '+key);
        result=result.replace(pattern,key+': false');
    }
    for (const key of ['listen','enableUserAccounts','enableServerPlugins','enableDownloadableTokenizers','enableServerPluginsAutoUpdate'])
        assert.match(result,new RegExp('^'+key+': false$','m'),'unsafe stock fixture setting '+key);
    return result.replaceAll('\n',lineEnding);
}

async function regularBytes(name) {
    const stat=await fs.lstat(name);
    assert.ok(stat.isFile()&&!stat.isSymbolicLink(),'expected a plain package file: '+name);
    return fs.readFile(name);
}

export async function prepareWindowsStockCopy(stockArg, packageArg, targetArg) {
    assert.ok(stockArg && packageArg && targetArg,'expected stock checkout, extracted package, absent target');
    const pin=readUpstreamPin(root);
    const stock=await fs.realpath(stockArg), pkg=await fs.realpath(packageArg);
    const parent=await fs.realpath(path.dirname(path.resolve(targetArg)));
    const target=path.join(parent,path.basename(targetArg));
    for (const source of [stock,pkg]) {
        const relative=path.relative(source,target);
        const outside = path.isAbsolute(relative) || relative === '..' || relative.startsWith('..'+path.sep);
        assert.ok(outside, 'target must not be inside either source tree');
    }
    assert.equal(git(stock,'rev-parse','HEAD'),pin.commit,'wrong stock checkout');
    assert.equal(git(stock,'status','--porcelain','--untracked-files=no'),'','changed stock checkout');
    await assert.rejects(fs.lstat(target),{code:'ENOENT'});
    const disableHooks=process.platform==='win32'?'core.hooksPath=NUL':'core.hooksPath=/dev/null';
    execFileSync('git',['-c',disableHooks,'-c','core.autocrlf=false','clone','--no-hardlinks','--no-checkout','--quiet','--',stock,target]);
    git(target,'-c',disableHooks,'checkout','--quiet','--detach',pin.commit);
    // Persist the non-translating option for the PowerShell git-diff check too.
    git(target,'config','core.autocrlf','false');
    assert.equal(git(target,'rev-parse','HEAD'),pin.commit);
    assert.equal(JSON.parse(await fs.readFile(path.join(target,'package.json'))).version,pin.version);
    assert.deepEqual(await fs.readdir(path.join(target,'data')),['.gitkeep']);
    for (const name of ['gotavern.exe','config.yaml','node_modules']) await assert.rejects(fs.lstat(path.join(target,name)),{code:'ENOENT'});
    const launcher=await regularBytes(path.join(target,'Start.bat')), license=await regularBytes(path.join(target,'LICENSE'));
    const exe=await regularBytes(path.join(pkg,'gotavern.exe'));
    const manifest=await fs.readFile(path.join(root,'upstream/manifests/tokenizers.sha256'),'utf8');
    let existing=0, added=0;
    // Complete digest/ownership enforcement before copying the executable.
    for (const line of manifest.trimEnd().split(/\r?\n/)) {
        const m=line.match(/^([a-f0-9]{64})  ([\w./-]+)$/);
        assert.ok(m,'invalid tokenizer manifest row');
        const [,expected,rel]=m;
        assert.ok(!rel.startsWith('/') && !rel.split('/').some(x=>x==='..'||x==='.'||x===''));
        const name='src/tokenizers/'+rel;
        const bytes=await regularBytes(path.join(pkg,name));
        assert.equal(sha(bytes),expected,'package tokenizer SHA mismatch: '+name);
        const dst=path.join(target,name);
        if (git(target,'ls-files','--',name)) {
            assert.equal(sha(await regularBytes(dst)),expected,'stock tokenizer collision: '+name);
            existing++;
        } else {
            await fs.mkdir(path.dirname(dst),{recursive:true});
            await fs.writeFile(dst,bytes,{flag:'wx'});
            added++;
        }
    }
    await fs.writeFile(path.join(target,'gotavern.exe'),exe,{flag:'wx'});
    const template=await fs.readFile(path.join(target,'default/config.yaml'),'utf8');
    const config=Buffer.from(offlineStockConfig(template));
    await fs.writeFile(path.join(target,'config.yaml'),config,{flag:'wx'});
    assert.equal(git(target,'status','--porcelain','--untracked-files=no'),'','tracked stock file changed during prepare');
    return {stock:pin,tree:git(target,'rev-parse','HEAD^{tree}'),configSHA256:sha(config),binarySHA256:sha(exe),
        stockLauncherSHA256:sha(launcher),stockLicenseSHA256:sha(license),stockTokenizersPreserved:existing,tokenizersAdded:added};
}

if (process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) {
    const [stock,pkg,target,...extra]=process.argv.slice(2);
    assert.ok(extra.length===0);
    console.log(JSON.stringify(await prepareWindowsStockCopy(stock,pkg,target)));
}
