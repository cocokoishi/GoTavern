// Observe stock's exported chat saver in a fresh Node process for each save.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs, {readFileSync,realpathSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const sha256=b=>createHash('sha256').update(b).digest('hex');
const chat=(card,message)=>[{user_name:'User',character_name:card,chat_metadata:{}},{name:card,mes:message}];
if(process.argv[2]==='--save'){
    const [, , ,stock,dir,card,message]=process.argv;
    process.chdir(stock);
    const stockImport=p=>import(pathToFileURL(path.resolve(p)).href);
    const {setConfigFilePath}=await stockImport('src/util.js');
    setConfigFilePath(path.join(dir,'config.yaml'));
    const {trySaveChat}=await stockImport('src/endpoints/chats.js');
    await trySaveChat(chat(card,message),path.join(dir,card+'.jsonl'),false,'sample-user',card,path.join(dir,'backups'));
    process.exit(0);
}
const [sourceArg,output,version]=process.argv.slice(2);
const sourceRoot=realpathSync(sourceArg),destination=path.resolve(output);
const pins={'1.19.0':['06bde939fb1e9c4c8d8641d810f0a916b5bce127','5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],'1.19.1':['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877']};
assert.ok(Object.hasOwn(pins,version));assert.ok(!fs.existsSync(destination), 'capture output already exists');
const git=(...args)=>execFileSync('git',args,{cwd:sourceRoot,encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version][0]);assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(readFileSync(path.join(sourceRoot,'package.json'))).version,version);
assert.equal(sha256(readFileSync(path.join(sourceRoot,'package-lock.json'))),pins[version][1]);
assert.equal(realpathSync(path.join(sourceRoot,'node_modules')),path.join(sourceRoot,'node_modules'));
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ordinary-retention-'));
try{
    const config={backups:{common:{numberOfBackups:2},chat:{enabled:true,maxTotalBackups:3,throttleInterval:0}}};
    fs.writeFileSync(path.join(temp,'config.yaml'),JSON.stringify(config));
    const dir=path.join(temp,'backups');fs.mkdirSync(dir);
    const seeds={};
    for(const [i,[card,id]] of [['Birch',0],['Alice',0],['Alice',1],['Birch',1]].entries()){
        const filename='chat_'+card.toLowerCase()+'_20200101-00000'+id+'.jsonl';
        seeds[filename]={body:chat(card,'Archived '+id).map(m=>JSON.stringify(m)).join('\n'),mtime:1600000000+i};
    }
    seeds['manual-note.txt']={body:'Synthetic note.\n',mtime:1600000000};
    for(const [name,{body,mtime}] of Object.entries(seeds)){const p=path.join(dir,name);fs.writeFileSync(p,body);fs.utimesSync(p,mtime,mtime);}
    const inventory=()=>{ const entries=fs.readdirSync(dir);const result=Object.fromEntries(entries.map(name=>{
        const digest=sha256(fs.readFileSync(path.join(dir,name)));
        if(Object.hasOwn(seeds,name))return [name,digest];
        assert.match(name,/^chat_(alice|birch)_\d{8}-\d{6}\.jsonl$/);
        return [name.split('_').slice(0,2).join('_')+'_NEW.jsonl',digest];
    }).sort(([a],[b])=>a<b?-1:a>b?1:0));assert.equal(Object.keys(result).length,entries.length);return result;};
    const before=inventory(),steps=[];
    for(const card of ['Alice','Birch']){
        const message='Hello from '+card;
        execFileSync(process.execPath,[fileURLToPath(import.meta.url),'--save',sourceRoot,temp,card,message],{cwd:sourceRoot,stdio:'pipe'});
        const backups=inventory(),saved=sha256(fs.readFileSync(path.join(temp,card+'.jsonl')));
        assert.equal(backups['chat_'+card.toLowerCase()+'_NEW.jsonl'],saved);
        steps.push({card,message,backups,saved});
    }
    assert.deepEqual(Object.keys(steps[0].backups),['chat_alice_20200101-000001.jsonl','chat_alice_NEW.jsonl','chat_birch_20200101-000001.jsonl','manual-note.txt']);
    assert.deepEqual(Object.keys(steps[1].backups),['chat_alice_NEW.jsonl','chat_birch_20200101-000001.jsonl','chat_birch_NEW.jsonl','manual-note.txt']);
    fs.writeFileSync(destination,JSON.stringify({baseline:{version,commit:pins[version][0]},seeds,before,steps},null,2)+'\n',{flag:'wx'});
}finally{fs.rmSync(temp,{recursive:true,force:true});}
