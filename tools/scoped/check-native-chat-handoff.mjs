// Run in a native POSIX job with the pinned stock npm ci and an extracted native package.
// node tools/scoped/check-native-chat-handoff.mjs STOCK PACKAGE CANDIDATE NEW_REPORT
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {readUpstreamPin} from '../lib/upstream-pin.mjs';
import {awaitStockCsrf} from '../lib/stock-csrf-readiness.mjs';
import {offlineStockConfig} from './prepare-windows-stock-copy.mjs';

const [source,pkgArg,candidate,output,...extra]=process.argv.slice(2);
assert.ok(source&&pkgArg&&output&&/^[0-9a-f]{40}$/.test(candidate)&&extra.length===0);
const repo=path.resolve(import.meta.dirname,'../..'),pin=readUpstreamPin(repo);
const stock=await fs.realpath(source),pkg=await fs.realpath(pkgArg);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(root,...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
assert.equal(git(stock,'rev-parse','HEAD'),pin.commit);
assert.equal(git(stock,'status','--porcelain','--untracked-files=no'),'');
assert.equal(git(repo,'rev-parse','HEAD'),candidate);
assert.equal(sha(await fs.readFile(path.join(stock,'package-lock.json'))),'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
const deps=path.join(stock,'node_modules');assert.equal(await fs.realpath(deps),deps);
const goarch={arm64:'arm64',x64:'amd64'}[process.arch];
assert.ok(['darwin','linux'].includes(process.platform)&&goarch);
const binary=path.join(pkg,'gotavern');
const version=JSON.parse(execFileSync(binary,['version','--json'],{encoding:'utf8'}));
assert.equal(version.sillytavern_version,pin.version);assert.equal(version.sillytavern_commit,pin.commit);
const build=execFileSync('go',['version','-m',binary],{encoding:'utf8'}).split('\n');
for(const value of ['GOOS='+process.platform,'GOARCH='+goarch,'vcs.revision='+candidate,'vcs.modified=false','CGO_ENABLED=0'])assert.ok(build.includes('\tbuild\t'+value),value);
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'gotavern-native-chat-'));
const tree=path.join(dir,'Original 茶室'),p=(...s)=>path.join(tree,...s);
let stockTokens,configPort;
const launches=[],ref=name=>({avatar_url:'Alice.png',file_name:name});
const active='Afternoon 茶',other='Morning 雪';
const record=(mes,is_user)=>({name:is_user?'User':'Alice',is_user,mes,extra:{nativeChatMarker:mes}});
const initial=[{user_name:'User',character_name:'Alice',chat_metadata:{note:'春'}},record('Tea? ☕',false)];
const sibling=[{user_name:'User',character_name:'Alice',chat_metadata:{note:'冬'}},record('Sibling remains unchanged.',false)];
const interim=[...initial,record('Yes, please.\n谢谢',true)];
const viaLauncher=[...interim,record('Saved from the bare executable. 茶',false)];
const appended=[...viaLauncher,record('再来一杯? 🍵',true)];
const chatPath=name=>p('data','default-user','chats','Alice',name+'.jsonl');
const readDisk=async name=>(await fs.readFile(chatPath(name),'utf8')).trimEnd().split('\n').map(x=>JSON.parse(x));
const readFileSet=async names=>Object.fromEntries(await Promise.all(names.map(async n=>[n,sha(await fs.readFile(p(n)))])));
async function freePort(){
    const server=net.createServer();
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const port=server.address().port;
    await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
    return port;
}
async function leg(kind,visit){
    const launchDirectly=kind==='zero-args'||kind==='stock-rollback';
    const port=launchDirectly?configPort:await freePort();
    const origin='http://127.0.0.1:'+port,isNode=kind==='stock'||kind==='stock-rollback';
    // Test both a foreign-CWD CLI start and the literal stock-directory
    // launch. The latter must find the configured port without any switches.
    const foreign=kind==='bare';
    let args=isNode?['server.js']:[];
    if(!launchDirectly){
        if(!isNode)args.push('start');
        if(!foreign)args.push('--configPath','config.yaml','--dataRoot','data');
        args.push('--port',String(port),'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0');
    }
    const child=spawn(isNode?process.execPath:p('gotavern'),args,{cwd:foreign?dir:tree,stdio:['ignore','pipe','pipe']});
    const ended=once(child,'exit');let tail='';for(const pipe of [child.stdout,child.stderr])pipe.on('data',b=>tail=(tail+b).slice(-2000));
    const calls=[];
    try{
        const ready=await awaitStockCsrf({child,origin,tail:()=>tail});
        const cookie=ready.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),token=(await ready.json()).token;assert.ok(cookie&&token);
        const request=async(route,body)=>{
            const r=await fetch(origin+'/api/'+route,{method:'POST',redirect:'error',body:JSON.stringify(body),headers:{'Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':token},signal:AbortSignal.timeout(30000)});
            assert.equal(r.status,200,kind+': '+route);calls.push(route);
            return r.json();
        };
        const post=(action,name,chat)=>request('chats/'+action,chat?{...ref(name),chat}:ref(name));
        // A guessed count can happen to match. Require actual ids, per-token chunks,
        // Unicode round trips and the pinned chat arithmetic on every handback.
        const text='茶室 🐈 café e\u0301\nWelcome!',observed={};
        for(const model of ['gpt2','gpt-4','gpt-4o']){
            const route=action=>model==='gpt2'?'tokenizers/gpt2/'+action:'tokenizers/openai/'+action+'?model='+model;
            const encoded=await request(route('encode'),{text});
            assert.ok(encoded.ids?.length>0,kind+' '+route('encode')+' returned no ids');
            assert.equal(encoded.ids.length,encoded.count);
            assert.equal(encoded.chunks?.length,encoded.count);
            const decoded=await request(route('decode'),{ids:encoded.ids});
            assert.equal(decoded.text,text);
            const count=model==='gpt2'?null:await request(route('count'),[{role:'user',content:text}]);
            if(count!==null)assert.ok(count.token_count>0,kind+' '+route('count'));
            observed[model]={encoded,decoded,count};
        }
        if(!stockTokens){assert.equal(kind,'stock');stockTokens=observed;}
        else assert.deepEqual(observed,stockTokens,kind+' did not match initial stock tokenization');
        await visit({read:name=>post('get',name),write:(name,chat)=>post('save',name,chat)});
    }finally{
        if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');
        const timer=setTimeout(()=>child.kill('SIGKILL'),10000);
        try{assert.deepEqual(await ended,[0,null]);}finally{clearTimeout(timer);}
    }
    launches.push({kind,args,cwd:foreign?'outside':'stock',calls,cleanExit:true});
}
try{
    await fs.mkdir(tree);
    execFileSync('tar',['-xf','-','-C',tree],{input:execFileSync('git',['-C',stock,'archive',pin.commit],{maxBuffer:128*1024*1024})});
    execFileSync('cp',['-R',deps,p('node_modules')]);
    configPort=await freePort();
    const template=offlineStockConfig(await fs.readFile(p('default','config.yaml'),'utf8'));
    const browser=/^(browserLaunch:\r?\n(?: +#[^\n]*\n)*  enabled:) true$/m;
    assert.match(template,browser);
    assert.match(template,/^port: 8000$/m);
    assert.notEqual(configPort,8000);
    const configured=template.replace(browser,'$1 false').replace(/^port: 8000$/m,'port: '+configPort);
    await fs.writeFile(p('config.yaml'),configured,{flag:'wx'});
    const names=['config.yaml','start.sh','Start.bat','server.js'],immutable=await readFileSet(names);
    assert.deepEqual(await fs.readdir(p('data')),['.gitkeep']);
    await leg('stock',async({write,read})=>{
        // Stock's normal chat save expects an existing per-character directory.
        await fs.mkdir(path.dirname(chatPath(active)),{recursive:true});
        await write(active,initial);await write(other,sibling);
        assert.deepEqual(await read(active),initial);assert.deepEqual(await read(other),sibling);
    });
    assert.deepEqual(await readDisk(active),initial);assert.deepEqual(await readDisk(other),sibling);
    const control=await fs.readFile(chatPath(other));
    assert.deepEqual(await readFileSet(names),immutable);
    await fs.copyFile(binary,p('gotavern'),fs.constants.COPYFILE_EXCL);await fs.chmod(p('gotavern'),0o755);
    const stockDir=p('src','tokenizers');
    const stockFiles=(await fs.readdir(stockDir)).sort();
    assert.ok(!stockFiles.includes('tiktoken'));
    const stockTokenPaths=stockFiles.map(n=>path.join('src','tokenizers',n));
    const before=await readFileSet(stockTokenPaths);
    await leg('bare',async({read,write})=>{
        assert.deepEqual(await read(active),initial);assert.deepEqual(await read(other),sibling);
        await write(active,interim);assert.deepEqual(await read(active),interim);
    });
    assert.deepEqual(await readDisk(active),interim);
    assert.deepEqual((await fs.readdir(stockDir)).sort(),stockFiles);
    assert.deepEqual(await readFileSet(stockTokenPaths),before);
    assert.deepEqual(await fs.readFile(chatPath(other)),control);
    assert.deepEqual(await readFileSet(names),immutable);
    await leg('zero-args',async({read,write})=>{
        assert.deepEqual(await read(active),interim);assert.deepEqual(await read(other),sibling);
        await write(active,viaLauncher);assert.deepEqual(await read(active),viaLauncher);
    });
    assert.deepEqual(await readDisk(active),viaLauncher);
    assert.deepEqual(await readFileSet(names),immutable);
    assert.deepEqual((await fs.readdir(stockDir)).sort(),stockFiles);
    assert.deepEqual(await readFileSet(stockTokenPaths),before);
    const afterLauncher=await fs.readFile(chatPath(active));
    await leg('stock-rollback',async({read})=>{assert.deepEqual(await read(active),viaLauncher);assert.deepEqual(await read(other),sibling);});
    assert.deepEqual(await fs.readFile(chatPath(active)),afterLauncher);
    assert.deepEqual(await fs.readFile(chatPath(other)),control);
    assert.deepEqual(await readFileSet(names),immutable);
    const manifest=await fs.readFile(path.join(repo,'upstream/manifests/tokenizers.sha256'),'utf8');
    for(const line of manifest.trimEnd().split('\n')){
        const [,digest,rel]=line.match(/^([a-f0-9]{64})  ([\w./-]+)$/);assert.ok(!rel.startsWith('/')&&!rel.split('/').includes('..'));
        const key=path.join('src','tokenizers',rel),bytes=await fs.readFile(path.join(pkg,key));assert.equal(sha(bytes),digest);
        const dest=p(key);await fs.mkdir(path.dirname(dest),{recursive:true});
        try{await fs.writeFile(dest,bytes,{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;assert.equal(sha(await fs.readFile(dest)),digest);}
    }
    await leg('go',async({read,write})=>{
        assert.deepEqual(await read(active),viaLauncher);assert.deepEqual(await read(other),sibling);
        await write(active,appended);assert.deepEqual(await read(active),appended);
    });
    assert.deepEqual(await readDisk(active),appended);
    const finalActive=await fs.readFile(chatPath(active));assert.deepEqual(await fs.readFile(chatPath(other)),control);
    assert.deepEqual(await readFileSet(names),immutable);
    await leg('stock',async({read})=>{assert.deepEqual(await read(active),appended);assert.deepEqual(await read(other),sibling);});
    assert.deepEqual(await fs.readFile(chatPath(active)),finalActive);assert.deepEqual(await fs.readFile(chatPath(other)),control);
    assert.deepEqual(await readFileSet(names),immutable);
    assert.deepEqual(launches.find(row=>row.kind==='zero-args')?.args,[]);
    assert.deepEqual(launches.find(row=>row.kind==='stock-rollback')?.args,['server.js']);
    const proof={scope:'bare CLI, zero-argument launch, stock rollback and package: ordinary chat and tiktoken in one stock installation; not installer or release qualification',candidate,upstream:pin,platform:process.platform,arch:process.arch,launches,immutable,stockTokenFiles:stockFiles,stockTokens,activeSha256:sha(finalActive),siblingSha256:sha(control),binarySha256:sha(await fs.readFile(p('gotavern')))};
    await fs.writeFile(output,JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
}finally{await fs.rm(dir,{recursive:true,force:true});}
