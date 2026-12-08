// Stock settings/get reads each normal profile from its own on-disk files; no server.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, version, output] = process.argv.slice(2);
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
assert.ok(Object.hasOwn(pins, version));
const dest=fs.realpathSync(output);
assert.deepEqual(fs.readdirSync(dest),[]);
process.chdir(fs.realpathSync(source));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version]);
assert.equal(git('status','--porcelain','--untracked-files=no','--','src','package.json','package-lock.json'),'');
assert.equal(JSON.parse(fs.readFileSync('package.json')).version,version);
assert.equal(fs.realpathSync('node_modules'),path.resolve('node_modules'));
let networkAttempts=0;
net.Server.prototype.listen=net.Socket.prototype.connect=globalThis.fetch=()=>{networkAttempts++;throw Error('offline');};
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'profile-catalog-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);
const alpha='alpha-user',beta='beta-user';
const themeName='Evening 夜';
const revisions=[
    {handle:alpha,settings:'{ "theme": "Evening 夜", "extension_settings": {"captions":{"enabled":true}} }\n',theme:{name:themeName,main_text_color:'#ffeedd'}},
    {handle:beta,settings:'{\n  "theme": "Evening 夜", "extension_settings": {"captions":{"enabled":false}}\n}\n',theme:{name:themeName,main_text_color:'#778899'}},
    {handle:alpha,settings:'{ "theme": "Evening 夜", "extension_settings": {"captions":{"enabled":false,"language":"中文"}} }\n',theme:{name:themeName,main_text_color:'#998877'}},
];
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml');fs.writeFileSync(cfg,'enableUserAccounts: true\n');setConfigFilePath(cfg);
    const {getUserDirectories}=await importStock('src/users.js');
    const {router}=await importStock('src/endpoints/settings.js');
    const matches=router.stack.filter(l=>l.route?.methods.post&&l.route.path==='/get');assert.equal(matches.length,1);assert.equal(matches[0].route.stack.length,1);
    const files=h=>{const d=getUserDirectories(h);return [path.join(d.root,'settings.json'),path.join(d.themes,themeName+'.json')];};
    for(const h of [alpha,beta])for(const dir of Object.values(getUserDirectories(h)))fs.mkdirSync(dir,{recursive:true});
    const plant=({handle,settings,theme})=>{const [s,t]=files(handle);fs.writeFileSync(s,settings);fs.writeFileSync(t,JSON.stringify(theme,null,2)+'\n');};
    plant(revisions[0]);plant(revisions[1]);
    const snapshot=()=>[alpha,beta].flatMap(h=>files(h).map(f=>fs.readFileSync(f,'utf8')));
    const cases=[];
    for(const [i,handle] of [alpha,beta,alpha,beta,alpha].entries()){
        if(i===2)plant(revisions[2]);
        const before=snapshot();let calls=0,result;
        await matches[0].route.stack[0].handle({user:{directories:getUserDirectories(handle)},body:{}},{send(v){calls++;result={settings:v.settings,themes:v.themes};}});
        assert.equal(calls,1);assert.equal(result.themes.length,1);assert.deepEqual(snapshot(),before);
        const r=handle===beta?revisions[1]:(i>=2?revisions[2]:revisions[0]);
        assert.equal(result.settings,r.settings);assert.deepEqual(result.themes,[r.theme]);
        cases.push({handle,result});
    }
    assert.equal(networkAttempts,0);
    fs.writeFileSync(path.join(dest,'profile-settings-catalog.json'),JSON.stringify({baseline:{version,commit:pins[version]},revisions,cases},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
