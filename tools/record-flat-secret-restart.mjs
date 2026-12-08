// Call the genuine stock router functions in-process with synthetic inputs.
// No socket is needed, and the only store is created under mkdtemp below.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,out]=process.argv.slice(2);
if (!checkout || !out || process.argv.length!==4) throw Error('usage: node tools/record-flat-secret-restart.mjs <stock checkout> <output JSON>');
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
const scratch=mkdtempSync(path.join(tmpdir(),'stock-dummy-migration-'));
try{
    const source='{\n  "api_key_generic": "NOT-A-CREDENTIAL",\n  "empty": "  ",\n  "unknownNumber": 5\n}\n';
    const backups=path.join(scratch,'backups'), file=path.join(scratch,'secrets.json');
    mkdirSync(backups);writeFileSync(file,source);
    const cfg=path.join(scratch,'config.yaml');writeFileSync(cfg,'allowKeysExposure: false\n');
    const stock=file=>import(pathToFileURL(path.join(root,file)).href);
    (await stock('src/util.js')).setConfigFilePath(cfg);
    const {migrateFlatSecrets}=await stock('src/endpoints/secrets.js');
    const phases=[];
    let firstBytes;
    for(const phase of ['migrate','restart']){
        migrateFlatSecrets([{root:scratch,backups}]);
        const bytes=readFileSync(file,'utf8'), records=JSON.parse(bytes);
        const {id}=records.api_key_generic[0];
        assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
        assert.equal(records.api_key_generic[0].value,'NOT-A-CREDENTIAL');
        if(firstBytes===undefined)firstBytes=bytes;
        else assert.equal(bytes,firstBytes);
        const names=readdirSync(backups);
        assert.equal(names.length,1);assert.match(names[0],/^secrets_migration_\d+\.json$/u);
        const backupMatchesOriginal=readFileSync(path.join(backups,names[0]),'utf8')===source;
        assert.ok(backupMatchesOriginal);
        phases.push({phase,normalizedBytes:bytes.replace(id,'$ID'),backupCount:names.length,backupMatchesOriginal});
    }
    mkdirSync(path.dirname(out),{recursive:true});
    writeFileSync(out,JSON.stringify({baseline:{version,commit},source,phases},null,2)+'\n');
}finally{rmSync(scratch,{recursive:true,force:true});}
