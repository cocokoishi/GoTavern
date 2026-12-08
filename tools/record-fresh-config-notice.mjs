// Stock config initialization only, in isolated temporary data. No server or listener.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const [source,out,expected]=process.argv.slice(2),root=fs.realpathSync(source);
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD'),version=JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version;
assert.equal(expected,'1.19.1');assert.equal(version,expected);assert.equal(commit,'82b64a45c34facbc98ff4b9f33c067d3ccab6a17');
assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(fs.realpathSync(path.join(root,'node_modules')),path.join(root,'node_modules'));
const sha=buf=>createHash('sha256').update(buf).digest('hex');
assert.equal(sha(fs.readFileSync(path.join(root,'package-lock.json'))),'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stock fresh config ')),file=path.join(dir,'茶馆 设置.yaml');
const {addMissingConfigValues}=await import(pathToFileURL(path.join(root,'src/config-init.js')).href);
try {
  const runs=[];
  for(let i=0;i<2;i++){
    // Capture the real console.warn stream; normalize only the ephemeral directory.
    const warnings=[],old=console.warn;
    console.warn=(...args)=>warnings.push(args.join(' ').replaceAll(dir,'<root>').replace(/\x1b\[[0-9;]*m/g,''));
    try {addMissingConfigValues(file);} finally {console.warn=old;}
    runs.push({warnings,sha256:sha(fs.readFileSync(file))});
  }
  assert.deepEqual(runs[0].warnings,['Warning: config.yaml not found at <root>/茶馆 设置.yaml. Creating a new one with default values.']);
  assert.deepEqual(runs[1].warnings,[]);assert.equal(runs[0].sha256,runs[1].sha256);
  fs.writeFileSync(out,JSON.stringify({baseline:{version,commit},runs},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(dir,{recursive:true,force:true});}
