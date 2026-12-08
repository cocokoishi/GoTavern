// Call the genuine stock router functions in-process with synthetic inputs.
// No socket is needed, and the only store is created under mkdtemp below.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, statSync, utimesSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [checkout,out,phase,dir]=process.argv.slice(2);
const root=realpathSync(checkout);
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD');
const version=new Map([['06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.0'],['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','1.19.1']]).get(commit);
assert.ok(version);git('diff','--quiet','HEAD','--');
assert.equal(JSON.parse(readFileSync(path.join(root,'package.json'))).version,version);
const marker='{"name":"Synthetic reader","description":"Example card 雨"}';
if(phase){
    const offline=()=>{throw Error('ordinary cache requires no network');};
    globalThis.fetch=Socket.prototype.connect=offline;
    const stock=file=>import(pathToFileURL(path.join(root,file)).href);
    (await stock('src/util.js')).setConfigFilePath(path.join(dir,'config.yaml'));
    globalThis.DATA_ROOT=dir;
    const {diskCache}=await stock('src/endpoints/characters.js');
    const chars=path.join(dir,'default-user','characters'), card=path.join(chars,'Reader.png');
    const errors=[];
    const orig=console.error;
    console.error=(...args)=>errors.push(args.join(' '));
    try {
        await diskCache.verify([{characters:chars}]);
        const cacheDir=path.join(dir,'_cache','characters');
        if(phase==='disabled')assert.ok(!existsSync(cacheDir));
        let before=null,after=null,record=null;
        if(phase!=='disabled'){
            const store=await diskCache.instance(),key=card+'-'+statSync(card).mtimeMs;
            before=(await store.getItem(key))??null;
            if(phase==='populate') await store.setItem(key,marker);
            after=(await store.getItem(key))??null;
            const files=readdirSync(cacheDir); assert.equal(files.length,1);
            record=JSON.parse(readFileSync(path.join(cacheDir,files[0])));
            assert.equal(record.key,key);record.key='$CARD-MTIME';
        }
        assert.deepEqual(errors,[]);
        console.log(JSON.stringify({phase,directory:existsSync(cacheDir),before,after,record}));
    }finally{console.error=orig;diskCache.dispose();}
}else{
    const scratch=mkdtempSync(path.join(tmpdir(),'stock-character-cache-'));
    try{
        const chars=path.join(scratch,'default-user','characters');
        mkdirSync(chars,{recursive:true});
        const card=path.join(chars,'Reader.png'); writeFileSync(card,'synthetic file; only its name and mtime are inspected');
        const time=new Date(1700000000000);utimesSync(card,time,time);
        const phases=[];
        for(const name of ['disabled','populate','reopen']){
            writeFileSync(path.join(scratch,'config.yaml'),JSON.stringify({performance:{useDiskCache:name!=='disabled'}}));
            const raw=execFileSync(process.execPath,[fileURLToPath(import.meta.url),root,out,name,scratch],{encoding:'utf8',timeout:30000});
            phases.push(JSON.parse(raw.trim().split('\n').at(-1)));
        }
        assert.equal(phases[1].before,null);
        assert.equal(phases[2].before,marker);
        mkdirSync(path.dirname(out),{recursive:true});
        writeFileSync(out,JSON.stringify({baseline:{version,commit},marker,phases},null,2)+'\n');
    }finally{rmSync(scratch,{recursive:true,force:true});}
}
