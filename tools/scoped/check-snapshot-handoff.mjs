// Linux only: stock -> packaged Go -> stock, one freshly copied installation and profile.
// Usage: node tools/scoped/check-snapshot-handoff.mjs STOCK BINARY CANDIDATE NEW_REPORT [external]
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {selectNewManualSnapshot, waitForFreshSnapshotSecond} from '../oracle/settings-snapshot-selection.mjs';
import {pathToFileURL} from 'node:url';
import {offlineStockConfig} from './prepare-windows-stock-copy.mjs';
import {awaitStockCsrf} from '../lib/stock-csrf-readiness.mjs';
const pin='82b64a45c34facbc98ff4b9f33c067d3ccab6a17',sha=b=>createHash('sha256').update(b).digest('hex');
export function newManual(before,after,bytes){
    const added = selectNewManualSnapshot(before, after);
    for (const row of before) assert.equal(after.find(x => x.name === row.name).size, row.size, 'prior snapshot size changed');
    assert.equal(added.size, bytes.length, 'manual snapshot size differs');
    return {name:added.name, sha256:sha(bytes), bytes:bytes.length};
}
export async function run(stockArg,exeArg,candidate,out,layout="default"){
    assert.ok(["default","external"].includes(layout),"unknown snapshot layout");
    assert.equal(process.platform,'linux');assert.match(candidate,/^[a-f0-9]{40}$/);assert.ok(!fs.existsSync(out));
    const stock=fs.realpathSync(stockArg),exe=fs.realpathSync(exeArg),git=(...args)=>execFileSync('git',['-C',stock,...args],{encoding:'utf8'}).trim();
    assert.equal(git('rev-parse','HEAD'),pin);assert.equal(git('status','--porcelain','--untracked-files=no'),'');assert.equal(JSON.parse(fs.readFileSync(path.join(stock,'package.json'))).version,'1.19.1');
    assert.equal(sha(fs.readFileSync(path.join(stock,'package-lock.json'))),'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
    assert.equal(fs.realpathSync(path.join(stock,'node_modules')),path.join(stock,'node_modules'));
    const meta=execFileSync('go',['version','-m',exe],{encoding:'utf8'});assert.ok(meta.includes('vcs.revision='+candidate+'\n')&&meta.includes('vcs.modified=false'));
    const ident=JSON.parse(execFileSync(exe,['version','--json']));assert.equal(ident.sillytavern_commit,pin);assert.equal(ident.sillytavern_version,'1.19.1');
    const temp=fs.mkdtempSync(path.join(os.tmpdir(),'gotavern-snapshot-handoff-'));
    const external=layout==='external', install=external?path.join(temp,'SillyTavern 原版'):temp;
    const data=external?path.join(temp,'User data 茶室'):path.join(install,'data');
    const config=external?path.join(temp,'Config copies 月','stock profile.yaml'):path.join(install,'config.yaml');
    const user=path.join(data,'default-user'),settings=path.join(user,'settings.json'),backups=path.join(user,'backups');
    const stockData=path.join(install,'data'),stockConfig=path.join(install,'config.yaml');
    const originals=['start.sh','Start.bat','server.js'];
    const yamlDefault=path.join(temp,'Decoy YAML root'), goEnvironment=path.join(temp,'Decoy environment root');
    const decoys=[yamlDefault,goEnvironment];
    const report={candidate,stock:pin,binarySHA256:sha(fs.readFileSync(exe)),legs:[],manual:[]};
    const stockHashes=()=>Object.fromEntries(originals.map(name=>[name,sha(fs.readFileSync(path.join(install,name)))]));
    function verifyExternal(hashes){
        assert.deepEqual(fs.readdirSync(stockData),['.gitkeep'],'local data shadowed the configured external path');
        assert.ok(!fs.existsSync(stockConfig),'a local config shadowed the named external YAML');
        assert.deepEqual(stockHashes(),hashes,'original stock entry points changed');
        for(const d of decoys){
            assert.deepEqual(fs.readdirSync(d),['sentinel.txt'],'an inactive data root was modified');
            assert.equal(fs.readFileSync(path.join(d,'sentinel.txt'),'utf8'),path.basename(d));
        }
    }
    async function leg(subject,visit){
        const s=net.createServer().listen(0,'127.0.0.1');await once(s,'listening');const port=s.address().port;await new Promise(r=>s.close(r));
        const origin='http://127.0.0.1:'+port,isNode=subject==='stock';
        const args=['--port',String(port),'--configPath',config,'--listen','false','--listenAddressIPv4','127.0.0.1','--enableIPv4','true','--enableIPv6','false','--heartbeatInterval','0','--browserLaunchEnabled','false'];
        if(!external||!isNode)args.push('--dataRoot',data);
        const env={...process.env};
        if(external)env.SILLYTAVERN_DATAROOT=isNode?data:goEnvironment;
        const proc=spawn(isNode?process.execPath:exe,[isNode?'server.js':'start',...args],{cwd:install,env,stdio:['ignore','pipe','pipe']});
        let tail='';for(const pipe of [proc.stdout,proc.stderr])pipe.on('data',b=>tail=(tail+b).slice(-3000));const exit=once(proc,'exit'),calls=[];
        try{
            const csrf=await awaitStockCsrf({child:proc,origin,tail:()=>tail});const cookie=csrf.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),token=(await csrf.json()).token;assert.ok(cookie&&token);
            async function post(action,body={},status=200){assert.ok(['get','save','get-snapshots','load-snapshot','make-snapshot','restore-snapshot'].includes(action));const r=await fetch(origin+'/api/settings/'+action,{method:'POST',redirect:'error',headers:{Cookie:cookie,'X-CSRF-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});calls.push([action,r.status]);assert.equal(r.status,status,action);return Buffer.from(await r.arrayBuffer());}
            const disk=()=>fs.readFileSync(settings), get=async()=>Buffer.from(JSON.parse(await post('get')).settings);
            async function set(marker){const next={...JSON.parse(await get()),goTavernSnapshotHandoff:marker};assert.equal(JSON.parse(await post('save',next)).result,'ok');assert.deepEqual(JSON.parse(disk()),next);assert.deepEqual(await get(),disk());}
            const list=async()=>JSON.parse(await post('get-snapshots'));
            async function make(marker){await set(marker);const bytes=disk(),before=await list(),prior=new Map(before.map(x=>[x.name,sha(fs.readFileSync(path.join(backups,x.name)))]));
                // Both stock and Go timestamp filenames to seconds. Cross a full tick AFTER the save/list so we measure a new file, not an overwritten autosave.
                await waitForFreshSnapshotSecond(before);
                assert.equal((await post('make-snapshot',{},204)).length,0);
                const after=await list(),manual=newManual(before,after,bytes);
                for(const [n,h] of prior)assert.equal(sha(fs.readFileSync(path.join(backups,n))),h);
                assert.deepEqual(fs.readFileSync(path.join(backups,manual.name)),bytes);
                report.manual.push({subject,marker,...manual});
                // Startup and later saves share the filename clock too.
                await waitForFreshSnapshotSecond(after);
                return {name:manual.name,bytes};}
            async function restore(record){const entry=(await list()).find(x=>x.name===record.name);assert.equal(entry?.size,record.bytes.length);
                assert.deepEqual(await post('load-snapshot',{name:record.name}),record.bytes);assert.notDeepEqual(disk(),record.bytes,'no observable change on restore');
                assert.equal((await post('restore-snapshot',{name:record.name},204)).length,0);assert.deepEqual(disk(),record.bytes);assert.deepEqual(await get(),record.bytes);}
            await visit({set,make,restore});
        }finally{if(proc.exitCode===null&&proc.signalCode===null)proc.kill('SIGTERM');const t=setTimeout(()=>proc.kill('SIGKILL'),12000);try{const ended=await exit;assert.deepEqual(ended,[0,null],subject+' failed clean shutdown: '+tail);report.legs.push({subject,calls,exit:ended});}finally{clearTimeout(t);}}
    }
    try{
        fs.mkdirSync(install,{recursive:true});
        execFileSync('tar',['-xf','-','-C',install],{input:execFileSync('git',['-C',stock,'archive',pin],{maxBuffer:128*1024*1024})});execFileSync('cp',['-a','--reflink=auto',path.join(stock,'node_modules'),path.join(install,'node_modules')]);
        const hashes=external?stockHashes():null;
        if(external){
            fs.mkdirSync(data);fs.mkdirSync(path.dirname(config));
            for(const d of decoys){
                fs.mkdirSync(d);fs.writeFileSync(path.join(d,'sentinel.txt'),path.basename(d));
            }
            verifyExternal(hashes);
        }else assert.deepEqual(fs.readdirSync(data),['.gitkeep']);
        let yaml=offlineStockConfig(fs.readFileSync(path.join(install,'default/config.yaml'),'utf8'));
        if(external){
            assert.match(yaml,/^dataRoot:.*$/m);
            yaml=yaml.replace(/^dataRoot:.*$/m,()=> 'dataRoot: '+JSON.stringify(yamlDefault));
        }
        const bytes=Buffer.from(yaml);
        fs.writeFileSync(config,bytes,{flag:'wx'});
        const checkPaths=()=>{if(external){verifyExternal(hashes);assert.deepEqual(fs.readFileSync(config),bytes);}};
        let A,B;await leg('stock',async x=>{await x.set('stock autosave control'); A=await x.make('Matin · 春茶');await x.set('stock live after manual');});
        checkPaths();
        await leg('go',async x=>{await x.restore(A);await x.set('go autosave control'); B=await x.make('Soir · 秋茶');assert.notEqual(A.name,B.name);assert.notDeepEqual(A.bytes,B.bytes);await x.set('go live after manual');});
        checkPaths();
        await leg('stock',async x=>{await x.restore(B);});
        checkPaths();
        if(external)report.externalLayout={configOutsideInstall:true,dataOutsideInstall:true,layoutSelectors:['stock env over YAML','Go CLI over env and YAML','stock env over YAML'],decoysUntouched:true,stockDefaultDataUntouched:true,stockEntryPointSHA256:hashes,verifiedAfterBoots:report.legs.length};
        for(const m of [A,B])assert.deepEqual(fs.readFileSync(path.join(backups,m.name)),m.bytes);assert.deepEqual(fs.readFileSync(config),bytes);report.configSHA256=sha(bytes);report.apiCalls=report.legs.reduce((n,l)=>n+l.calls.length,0);fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
    }finally{fs.rmSync(temp,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){assert.ok([6,7].includes(process.argv.length));await run(...process.argv.slice(2));}
