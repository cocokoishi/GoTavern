// Isolated stock CLI parser only. No HTTP server, migration of user files or listeners.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

if(process.argv[2]==='--child'){
    const [source,...args]=process.argv.slice(3);
    globalThis.FORCE_GLOBAL_MODE=false;
    const {CommandLineParser}=await import(pathToFileURL(path.join(source,'src/command-line.js')).href);
    const r=new CommandLineParser().parse([process.execPath,path.join(source,'server.js'),...args]);
    console.log('CASE='+JSON.stringify({config:r.configPath,data:r.dataRoot,port:r.port}));process.exit(0);
}
const [input,out,expected]=process.argv.slice(2),root=fs.realpathSync(input);
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD'),version=JSON.parse(fs.readFileSync(path.join(root,'package.json'))).version;
assert.equal(expected,'1.19.1');assert.equal(version,expected);assert.equal(commit,'82b64a45c34facbc98ff4b9f33c067d3ccab6a17');
assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(fs.realpathSync(path.join(root,'node_modules')),path.join(root,'node_modules'));
const sha=buf=>createHash('sha256').update(buf).digest('hex');
assert.equal(sha(fs.readFileSync(path.join(root,'package-lock.json'))),'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
const yaml=createRequire(path.join(root,'package.json'))('yaml');
const defaults=yaml.stringify(yaml.parse(fs.readFileSync(path.join(root,'default/config.yaml'),'utf8')));
const cases=[];
for(const form of ['camel','separate','equals','mixed','config-only']){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stock alias '));
    try{
        const config=path.join(dir,'我的酒馆 配置.yaml'),selected=path.join(dir,'已有 数据'),configured=path.join(dir,'配置 数据');
        const body=defaults.replace('dataRoot: ./data','dataRoot: '+JSON.stringify(configured)).replace('port: 8000','port: 8123');
        fs.writeFileSync(config,body);
        for(const d of [selected,configured]){fs.mkdirSync(d);fs.writeFileSync(path.join(d,'说明.txt'),'keep me\n');}
        const args=form==='camel'?['--configPath',config,'--dataRoot',selected]:form==='equals'?['--config-path='+config,'--data-root='+selected]:form==='mixed'?['--configPath',config,'--data-root',selected]:form==='config-only'?['--config-path',config]:['--config-path',config,'--data-root',selected];
        const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('SILLYTAVERN_')));
        let result;
        for(let run=0;run<2;run++){
            const log=execFileSync(process.execPath,[fileURLToPath(import.meta.url),'--child',root,...args],{cwd:dir,env,encoding:'utf8'});
            const row=JSON.parse(log.split('\n').find(l=>l.startsWith('CASE=')).slice(5));
            assert.deepEqual(row,{config,data:form==='config-only'?configured:selected,port:8123});
            assert.equal(fs.readFileSync(config,'utf8'),body);
            for(const d of [selected,configured])assert.equal(fs.readFileSync(path.join(d,'说明.txt'),'utf8'),'keep me\n');
            assert.equal(fs.existsSync(path.join(dir,'config.yaml')),false);assert.equal(fs.existsSync(path.join(dir,'data')),false);
            result={config:path.basename(row.config),data:path.basename(row.data),port:row.port};
        }
        cases.push({form,args:args.map(s=>s.replaceAll(dir,'<root>')),result});
    } finally {fs.rmSync(dir,{recursive:true,force:true});}
}
fs.writeFileSync(out,JSON.stringify({baseline:{version,commit},cases},null,2)+'\n',{flag:'wx'});
