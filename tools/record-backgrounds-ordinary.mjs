// Synthetic, ordinary subset only: authenticated PNG/GIF list and unchanged second read.
import {strict as assert} from 'node:assert';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {choosePort,startPinnedServer} from './node-stock-tree/lib.mjs';

const [checkout,output,version]=process.argv.slice(2);
const pins={'1.19.0':['06bde939fb1e9c4c8d8641d810f0a916b5bce127','5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],'1.19.1':['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877']};
assert(process.argv.length===5 && Object.hasOwn(pins,version),'expected physical release checkout, empty output root, exact version');
const [commit,lock]=pins[version], src=await fs.realpath(checkout), out=await fs.realpath(output);
const git=(...a)=>execFileSync('git',a,{cwd:src,encoding:'utf8'}).trim(), hash=b=>createHash('sha256').update(b).digest('hex');
assert.equal(git('rev-parse','HEAD'),commit);assert.equal(git('branch','--show-current'),'release');assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(hash(await fs.readFile(path.join(src,'package-lock.json'))),lock);assert.equal(await fs.realpath(path.join(src,'node_modules')),path.join(src,'node_modules'));
assert.deepEqual(await fs.readdir(out),[]);
const original=JSON.parse(await fs.readFile(new URL('../tests/oracle/sillytavern-1.19.0-backgrounds-all.json',import.meta.url)));
const files=Object.fromEntries(['zebra.gif','Alpha.png'].map(n=>[n,original.inputs.files[n]]));
const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'gotavern-ordinary-background-'));let server;
try {
 const dataRoot=path.join(tmp,'data'),configPath=path.join(tmp,'config.yaml'),port=await choosePort(),origin='http://127.0.0.1:'+port;
 await fs.mkdir(dataRoot);await fs.writeFile(configPath,'enableUserAccounts: true\nskipContentCheck: true\nthumbnails:\n  dimensions:\n    bg: [81, 46]\n');
 server=await startPinnedServer({sourceRoot:src,runtimeRoot:tmp,dataRoot,configPath,port});
 const dir=path.join(dataRoot,'default-user/backgrounds');await fs.mkdir(dir,{recursive:true});assert.deepEqual(await fs.readdir(dir),[]);
 for(const [name,bytes] of Object.entries(files))await fs.writeFile(path.join(dir,name),Buffer.from(bytes,'base64'),{flag:'wx'});
 const jar=new Map();let token;
 async function call(route,body){
  const headers={};if(jar.size)headers.Cookie=[...jar].map(([k,v])=>k+'='+v).join('; ');
  if(body){headers['Content-Type']='application/json';headers['X-CSRF-Token']=token;}
  const r=await fetch(origin+route,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,redirect:'manual',signal:AbortSignal.timeout(10000)});
  assert.equal(r.status,200,route);for(const c of r.headers.getSetCookie()){const p=c.split(';')[0],i=p.indexOf('=');jar.set(p.slice(0,i),p.slice(i+1));}
  const b=Buffer.from(await r.arrayBuffer());return {status:r.status,contentType:r.headers.get('content-type'),bytes:b.length,sha256:hash(b),body:JSON.parse(b)};
 }
 token=(await call('/csrf-token')).body.token;await call('/api/users/login',{handle:'default-user',password:''});
 const main=await call('/api/backgrounds/all',{}),repeat=await call('/api/backgrounds/all',{});assert.deepEqual(main,repeat);
 assert.deepEqual(main.body,{images:[{filename:'Alpha.png',isAnimated:false},{filename:'zebra.gif',isAnimated:true}],config:{width:81,height:46}});
 for(const [name,bytes] of Object.entries(files))assert.equal((await fs.readFile(path.join(dir,name))).toString('base64'),bytes);
 const file=path.join(out,'tests/oracle',version,'backgrounds-ordinary.json');await fs.mkdir(path.dirname(file),{recursive:true});
 await fs.writeFile(file,JSON.stringify({schemaVersion:1,baseline:{version,commit},files,main,repeat},null,2)+'\n',{flag:'wx'});
} finally {try{if(server)await server.stop();}finally{await fs.rm(tmp,{recursive:true,force:true});}}
