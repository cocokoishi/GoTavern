// Trusted Unix preview archive produced by the ordinary native package job.
// Usage: node tools/scoped/check-packaged-stock-copy.mjs STOCK ARCHIVE FULL_GO_SHA
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {readUpstreamPin} from '../lib/upstream-pin.mjs';

const [stockArg,archiveArg,candidate,...extra]=process.argv.slice(2);
assert.ok(stockArg && archiveArg && /^[a-f0-9]{40}$/.test(candidate) && !extra.length);
const repo=path.resolve(import.meta.dirname,'../..'), pin=readUpstreamPin(repo);
const stock=await fs.realpath(stockArg), archive=await fs.realpath(archiveArg);
const git=(dir,...args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8'}).trim();
const hash=b=>createHash('sha256').update(b).digest('hex');
for(const [dir,sha] of [[repo,candidate],[stock,pin.commit]]){
    assert.equal(git(dir,'rev-parse','HEAD'),sha,'wrong checkout');
    assert.equal(git(dir,'status','--porcelain','--untracked-files=no'),'','modified tracked files');
}
const scratch=await fs.mkdtemp(path.join(os.tmpdir(),'gotavern-copy-proof-'));
let receipt;
try {
    const tree=path.join(scratch,'SillyTavern 茶室');
    // Checkout tracked Git objects only: never copy installed npm packages or user data.
    execFileSync('git',['-c','core.hooksPath=/dev/null','clone','--local','--no-checkout','--quiet',stock,tree]);
    git(tree,'-c','core.hooksPath=/dev/null','checkout','--quiet','--detach',pin.commit);
    assert.equal(JSON.parse(await fs.readFile(path.join(tree,'package.json'))).version,pin.version);
    assert.deepEqual(await fs.readdir(path.join(tree,'data')),['.gitkeep']);
    for(const file of ['node_modules','config.yaml','gotavern']) await assert.rejects(fs.lstat(path.join(tree,file)),{code:'ENOENT'});
    const immutable=['start.sh','LICENSE'];
    const digests=()=>Promise.all(immutable.map(async f=>hash(await fs.readFile(path.join(tree,f)))));
    const originals=await digests();
    const archiveHash=hash(await fs.readFile(archive));
    const member=(name)=>execFileSync('tar',['-xOzf',archive,'./'+name],{maxBuffer:256*1024*1024});
    const exe=path.join(tree,'gotavern'),binary=member('gotavern');
    await fs.writeFile(exe,binary,{mode:0o755,flag:'wx'});
    const metadata=execFileSync('go',['version','-m',exe],{encoding:'utf8'});
    const goos={linux:'linux',darwin:'darwin'}[process.platform],goarch={x64:'amd64',arm64:'arm64'}[process.arch];
    assert.ok(goos && goarch);
    for(const field of ['vcs.revision='+candidate,'vcs.modified=false','GOOS='+goos,'GOARCH='+goarch,'CGO_ENABLED=0'])
        assert.ok(metadata.split('\n').includes('\tbuild\t'+field),'wrong binary metadata: '+field);
    const version=JSON.parse(execFileSync(exe,['version','--json'],{cwd:tree,encoding:'utf8'}));
    assert.deepEqual(version,{gotavern_version:'v0.1.0-beta.2',sillytavern_version:pin.version,sillytavern_commit:pin.commit});
    let existing=0,added=0;
    const manifest=await fs.readFile(path.join(repo,'upstream/manifests/tokenizers.sha256'),'utf8');
    for(const line of manifest.trimEnd().split('\n')){
        const [,digest,rel]=line.match(/^([a-f0-9]{64})  ([\w./-]+)$/);
        assert.ok(!rel.startsWith('/')&&!rel.split('/').includes('..'));
        const name='src/tokenizers/'+rel,file=path.join(tree,name),bytes=member(name);
        assert.equal(hash(bytes),digest,'archive tokenizer mismatch: '+name);
        if(git(tree,'ls-files','--',name)){
            assert.equal(hash(await fs.readFile(file)),digest,'stock tokenizer collision: '+name);
            existing++;
        }else{
            await fs.mkdir(path.dirname(file),{recursive:true});
            await fs.writeFile(file,bytes,{flag:'wx'}); added++;
        }
    }
    assert.equal(hash(await fs.readFile(archive)),archiveHash);
    assert.equal(execFileSync(exe,['assets','verify'],{cwd:tree,encoding:'utf8'}).trim().split('\n').at(-1),
        'verified installed tokenizers ('+path.join(tree,'src/tokenizers')+')');
    // A complete original config models an existing stock install. Partial configs
    // are migrated by design and cannot establish byte-preservation of a full config.
    let template=await fs.readFile(path.join(tree,'default/config.yaml'),'utf8');
    const i=template.indexOf('\nextensions:\n'); assert.ok(i>0);
    template=template.slice(0,i)+template.slice(i).replace(/^  enabled: true$/m,'  enabled: false').replace(/^  autoUpdate: true$/m,'  autoUpdate: false').replace(/^    autoDownload: true$/m,'    autoDownload: false');
    template=template.replace(/^enableDownloadableTokenizers: true$/m,'enableDownloadableTokenizers: false').replace(/^enableServerPluginsAutoUpdate: true$/m,'enableServerPluginsAutoUpdate: false');
    for(const key of ['listen','enableServerPlugins','enableDownloadableTokenizers','enableServerPluginsAutoUpdate']) assert.match(template,new RegExp('^'+key+': false$','m'));
    // Check the resulting extension subtree too. If the stock config shape ever
    // changes, refuse rather than accidentally running extension side effects.
    const extensionBlock=template.match(/^extensions:[ \t]*\n(?:^ +[^\n]*\n)*/m)?.[0] ?? '';
    for(const item of ['enabled','autoUpdate','autoDownload'])
        assert.match(extensionBlock,new RegExp('^ +'+item+': false$','m'));
    const config=Buffer.from(template);
    await fs.writeFile(path.join(tree,'config.yaml'),config,{flag:'wx'});
    const socket=net.createServer().listen(0,'127.0.0.1');await once(socket,'listening');
    const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
    const wire=JSON.parse(await fs.readFile(path.join(repo,'tests/oracle',pin.version,'version-wire.json')));
    assert.deepEqual(wire.baseline,{version:pin.version,commit:pin.commit});
    const bundle=await fs.readFile(path.join(repo,'upstream/generated/lib.js'));
    const installedScript=await fs.readFile(path.join(tree,'public/scripts/chats.js'));
    const child=spawn(exe,['start','--configPath','config.yaml','--dataRoot','data','--port',String(port),'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0'],{cwd:tree,stdio:'ignore'});
    const exited=once(child,'exit');
    let installedETag;
    try {
        const request=(route,method='GET',headers={})=>fetch('http://127.0.0.1:'+port+route,{method,redirect:'error',headers:{'Accept-Encoding':'identity',...headers},signal:AbortSignal.timeout(2500)});
        let response;
        for(let i=0;i<100;i++){assert.equal(child.exitCode,null);try{response=await request('/version');break;}catch{await sleep(100);}}
        assert.equal(response?.status,200);assert.equal(await response.text(),wire.get.body);
        assert.equal(hash(wire.get.body),wire.get.sha256);
        response=await request('/lib.js');assert.equal(response.status,200);
        assert.equal(hash(Buffer.from(await response.arrayBuffer())),hash(bundle));
        response=await request('/lib.js','HEAD');assert.equal(response.status,200);
        const rawLib=await fs.stat(path.join(tree,'public/lib.js'));
        assert.equal(response.headers.get('content-length'),String(rawLib.size));assert.equal((await response.arrayBuffer()).byteLength,0);
        response=await request('/scripts/chats.js');assert.equal(response.status,200);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()),installedScript);
        installedETag=response.headers.get('etag');
        assert.match(installedETag ?? '',/^W\/"[a-f0-9]+-[a-f0-9]+"$/);
        assert.ok(response.headers.get('last-modified'),'the installed stock file must have a real mtime validator');
        // Undici fetch silently adds request Cache-Control: no-cache when passed
        // If-None-Match. Use raw HTTP to distinguish ordinary revalidation from
        // explicitly forced reload, since stock gives those different results.
        const conditional=(extra={})=>new Promise((resolve,reject)=>{
            const headers={'Accept-Encoding':'identity','If-None-Match':installedETag,...extra};
            const req=http.get('http://127.0.0.1:'+port+'/scripts/chats.js',
                {agent:false,headers,signal:AbortSignal.timeout(2500)},res=>{
                    const chunks=[];
                    res.on('data',chunk=>chunks.push(chunk));
                    res.on('error',reject);
                    res.on('end',()=>resolve({status:res.statusCode,bytes:Buffer.concat(chunks)}));
                });
            req.on('error',reject);
        });
        const revalidated=await conditional();
        assert.equal(revalidated.status,304);assert.equal(revalidated.bytes.length,0);
        const forced=await conditional({'Cache-Control':'no-cache'});
        assert.equal(forced.status,200);assert.deepEqual(forced.bytes,installedScript);
    }finally{
        child.kill('SIGTERM');const timer=setTimeout(()=>child.kill('SIGKILL'),8000);
        try{assert.deepEqual(await exited,[0,null]);}finally{clearTimeout(timer);}
    }
    assert.equal(git(tree,'status','--porcelain','--untracked-files=no'),'');
    assert.deepEqual(await digests(),originals);assert.deepEqual(await fs.readFile(path.join(tree,'config.yaml')),config);
    await assert.rejects(fs.lstat(path.join(tree,'node_modules')),{code:'ENOENT'});
    const files=await fs.readdir(path.join(tree,'data','default-user'));assert.ok(files.length>0);
    receipt={scope:'copied stock packaged loopback boot; not Node handback or formal archive qualification',preview:candidate,upstream:pin,os:goos,arch:goarch,archiveSha256:archiveHash,binarySha256:hash(binary),stockTree:git(tree,'rev-parse','HEAD^{tree}'),stockTokenizersPreserved:existing,tokenizersAdded:added,versionResponseSha256:wire.get.sha256,generatedBundleSha256:hash(bundle),installedScriptSha256:hash(installedScript),installedScriptConditional:true,installedScriptForcedReload:true,launcherSha256:originals[0],licenseSha256:originals[1],configSha256:hash(config),cleanExit:true};
}finally{await fs.rm(scratch,{recursive:true,force:true});}
console.log(JSON.stringify(receipt));
