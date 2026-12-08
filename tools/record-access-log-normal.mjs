// Call the genuine stock router functions in-process with synthetic inputs.
// No socket is needed, and the only store is created under mkdtemp below.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,out]=process.argv.slice(2);
if (!checkout || !out || process.argv.length!==4) throw Error('usage: node tools/record-access-log-normal.mjs <stock checkout> <output JSON>');
const root=realpathSync(checkout);
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD');
const version=new Map([['06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.0'],['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','1.19.1']]).get(commit);
assert.equal(JSON.parse(readFileSync(path.join(root,'package.json'))).version,version);
assert.ok(version);
assert.equal(realpathSync(path.join(root,'node_modules')),path.join(root,'node_modules'));
git('diff','--quiet','HEAD','--');
const noNetwork=()=>{throw Error('network is disabled in the synthetic store recorder');};
Socket.prototype.connect=noNetwork;
globalThis.fetch=noNetwork;
const scratch=mkdtempSync(path.join(tmpdir(),'stock-access-normal-'));
const cwd=process.cwd(), output=path.resolve(out);
try {
    const config=path.join(scratch,'config.yaml');
    writeFileSync(config,'{}\n');
    const stock=file=>import(pathToFileURL(path.join(root,file)).href);
    (await stock('src/util.js')).setConfigFilePath(config);
    const {migrateAccessLog,getAccessLogPath}=await stock('src/middleware/accessLogWriter.js');
    const cases=[];
    for (const [name,legacy,current] of [
        ['neither',null,null], ['legacy','合成记录 A\r\nB\n',null],
        ['empty-legacy','',null], ['already-migrated',null,'kept\n'],
        ['both','before\n','after\n'],
    ]) {
        const install=path.join(scratch,name), data=path.join(install,'data');
        mkdirSync(data,{recursive:true});
        process.chdir(install);
        globalThis.DATA_ROOT=data;
        assert.equal(getAccessLogPath(),path.join(data,'access.log'));
        if(legacy!==null)writeFileSync('access.log',legacy);
        if(current!==null)writeFileSync(getAccessLogPath(),current);
        const read=file=>existsSync(file)?readFileSync(file,'utf8'):null;
        const runs=[];
        for(let i=0;i<2;i++){
            const messages=[];
            const log=console.log;
            try{
                console.log=(...args)=>messages.push(args);
                migrateAccessLog();
            }finally{console.log=log;}
            assert.ok(messages.length<=1);
            if(messages.length)assert.equal(messages[0][1],getAccessLogPath());
            runs.push({moved:messages.length===1,legacy:read('access.log'),current:read(getAccessLogPath())});
        }
        cases.push({name,legacy,current,runs});
    }
    mkdirSync(path.dirname(output),{recursive:true});
    writeFileSync(output,JSON.stringify({baseline:{version,commit},cases},null,2)+'\n');
} finally {process.chdir(cwd);rmSync(scratch,{recursive:true,force:true});}
