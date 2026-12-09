// Only the logged-in owner's ordinary snapshot lifecycle; routes run on the actual stock Node process.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {choosePort,startPinnedServer} from './node-stock-tree/lib.mjs';
import {selectNewManualSnapshot, snapshotNames, waitForFreshSnapshotSecond} from './oracle/settings-snapshot-selection.mjs';
const [checkout,out,version]=process.argv.slice(2);
const pins={'1.19.0':['06bde939fb1e9c4c8d8641d810f0a916b5bce127','5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],'1.19.1':['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877']};
assert(process.argv.length===5 && Object.hasOwn(pins,version),'usage: CHECKOUT EMPTY_OUTPUT_ROOT VERSION');
const [commit,lock]=pins[version],src=await fs.realpath(checkout),git=(...args)=>execFileSync('git',args,{cwd:src,encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),commit);assert.equal(git('branch','--show-current'),'release');assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(createHash('sha256').update(await fs.readFile(path.join(src,'package-lock.json'))).digest('hex'),lock);
assert.equal(await fs.realpath(path.join(src,'node_modules')),path.join(src,'node_modules'));assert.deepEqual(await fs.readdir(out),[]);
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'stock-snapshot-ordinary-')), a={userName:'Orchid',notes:'first'},b={userName:'Iris',notes:'second'};
let server;
try {
 const dataRoot=path.join(tmp,'data'),configPath=path.join(tmp,'config.yaml'),port=await choosePort(),origin='http://127.0.0.1:'+port;
 await fs.mkdir(dataRoot);await fs.writeFile(configPath,'enableUserAccounts: true\nskipContentCheck: true\n');
 server=await startPinnedServer({sourceRoot:src,runtimeRoot:tmp,dataRoot,configPath,port,readinessSeconds:120});
 const jar=new Map();let token;
 async function call(route,body){
   const headers={};if(jar.size)headers.Cookie=[...jar].map(([k,v])=>k+'='+v).join('; ');
   if(body){headers['Content-Type']='application/json';headers['X-CSRF-Token']=token;}
   const r=await fetch(origin+route,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,headers,redirect:'manual',signal:AbortSignal.timeout(10000)});
   for (const v of r.headers.getSetCookie()){const s=v.split(';')[0],i=s.indexOf('=');jar.set(s.slice(0,i),s.slice(i+1));}
   const raw=await r.text();assert([200,204].includes(r.status),route+': '+r.status);
   return {status:r.status,contentType:r.headers.get('content-type'),body:raw?JSON.parse(raw):null};
 }
 token=(await call('/csrf-token')).body.token;await call('/api/users/login',{handle:'default-user',password:''});
 const root=path.join(dataRoot,'default-user'),disk=()=>fs.readFile(path.join(root,'settings.json'),'utf8'),post=(route,body={})=>call('/api/settings/'+route,body);
 // Separate startup, automatic save, and manual snapshot by observed filename boundaries.
 const startup=(await post('get-snapshots')).body;
 await waitForFreshSnapshotSecond(startup);
 const saved=await post('save',a),savedBytes=await disk();assert.deepEqual(JSON.parse(savedBytes),a);
 const before=(await post('get-snapshots')).body;
 const backupBytes=name=>fs.readFile(path.join(root,'backups',name),'utf8');
 const autoBodies=await Promise.all([...snapshotNames(before)].map(backupBytes));
 assert(autoBodies.includes(savedBytes),'normal save did not make an automatic backup with the saved bytes');
 await waitForFreshSnapshotSecond(before);
 const made=await post('make-snapshot');assert.equal(made.status,204);
 const list=await post('get-snapshots'),item=selectNewManualSnapshot(before,list.body);
 assert.equal(await backupBytes(item.name),savedBytes);
 assert.equal(item.size,Buffer.byteLength(savedBytes));assert(Number.isFinite(item.date));
 const loaded=await post('load-snapshot',{name:item.name});assert.deepEqual(loaded.body,a);
 const changed=await post('save',b);assert.deepEqual(JSON.parse(await disk()),b);
 const restored=await post('restore-snapshot',{name:item.name});assert.equal(restored.status,204);assert.equal(await disk(),savedBytes);
 const reopened=await post('get');assert.equal(reopened.body.settings,savedBytes);
 const fixture={schemaVersion:1,baseline:{version,commit},scope:'ordinary owner snapshot only; list observation selects own snapshot by persisted bytes; no restart',a,b,saved,made,list:{status:list.status,contentType:list.contentType,namePattern:'settings_default-user_<timestamp>.json',size:item.size},loaded,changed,restored,read:{status:reopened.status,contentType:reopened.contentType,settings:reopened.body.settings},savedBytes};
 const file=path.join(out,'tests/oracle',version,'settings-snapshots-ordinary.json');await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify(fixture,null,2)+'\n',{flag:'wx'});
}finally{try{if(server)await server.stop();}finally{await fs.rm(tmp,{recursive:true,force:true});}}
