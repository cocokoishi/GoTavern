// Duplicate ordinary character cards and export the persisted copies, via the pinned route middleware and callbacks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, output, version] = process.argv.slice(2);
const pins = {'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
assert.ok(Object.hasOwn(pins, version));
const destination=path.resolve(output);
assert.ok(!fs.existsSync(destination), 'capture output already exists');
process.chdir(fs.realpathSync(source));
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version]);
assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(fs.readFileSync('package.json')).version,version);
assert.equal(fs.realpathSync('node_modules'),path.resolve('node_modules'));
const locks={'1.19.0':'5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888','1.19.1':'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'};
const digest=b=>createHash('sha256').update(b).digest('hex');
assert.equal(digest(fs.readFileSync('package-lock.json')),locks[version]);
let networkAttempts=0;
net.Server.prototype.listen=net.Socket.prototype.connect=globalThis.fetch=()=>{networkAttempts++;throw Error('offline');};
const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'character-duplicate-ordinary-'));
const importStock=p=>import(pathToFileURL(path.resolve(p)).href);

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgZGIGAAAOAAfXb+R4AAAAAElFTkSuQmCC','base64');
try {
    globalThis.DATA_ROOT=scratch;
    const {setConfigFilePath}=await importStock('src/util.js');
    const cfg=path.join(scratch,'config.yaml'); fs.writeFileSync(cfg,'{}\n'); setConfigFilePath(cfg);
    const {getUserDirectories}=await importStock('src/users.js');
    const directories=getUserDirectories('sample-user');
    fs.mkdirSync(directories.characters,{recursive:true});
    const {write,read}=await importStock('src/character-card-parser.js');
    const makeCard=name=>write(png,JSON.stringify({spec:'chara_card_v2',spec_version:'2.0',data:{name,description:'A fictional guide.',personality:'Calm',scenario:'In a garden.',first_mes:'Hello!',mes_example:'',creator_notes:'',system_prompt:'',post_history_instructions:'',alternate_greetings:[],tags:[],creator:'Dot',character_version:'1',extensions:{}}}));
    const seeds={'Garden Guide.png':makeCard('Garden Guide').toString('base64'),'Garden Guide_1.png':makeCard('Other Guide').toString('base64')};
    for(const [filename,data] of Object.entries(seeds))fs.writeFileSync(path.join(directories.characters,filename),Buffer.from(data,'base64'));
    const snapshot=()=>Object.fromEntries(fs.readdirSync(directories.characters).sort().map(f=>[f,digest(fs.readFileSync(path.join(directories.characters,f)))]));
    const {router}=await importStock('src/endpoints/characters.js');
    const endpoint=async(route,body)=>{
        const matches=router.stack.filter(x=>x.route?.methods.post&&x.route.path===route);
        assert.equal(matches.length,1);const stack=matches[0].route.stack;assert.equal(stack.length,2);
        const request={user:{directories,profile:{handle:'sample-user'}},body};
        let next=0; const sent=[],headers={};
        const response={send:v=>sent.push(v),setHeader:(k,v)=>headers[k.toLowerCase()]=v};
        stack[0].handle(request,response,()=>next++);assert.equal(next,1);
        await stack[1].handle(request,response);assert.equal(sent.length,1);return {value:sent[0],headers};
    };
    const before=snapshot(),steps=[];
    for(const [source,expected] of [['Garden Guide.png','Garden Guide_2.png'],['Garden Guide_2.png','Garden Guide_3.png'],['Garden Guide_1.png','Garden Guide_4.png']]){
        const {value:reply}=await endpoint('/duplicate',{avatar_url:source});
        assert.deepEqual(reply,{path:expected});
        const {value,headers}=await endpoint('/export',{avatar_url:reply.path,format:'png'});
        const cardName=JSON.parse(read(value)).data.name;
        assert.equal(cardName,source==='Garden Guide_1.png'?'Other Guide':'Garden Guide');
        steps.push({source,reply,tree:snapshot(),exportHeaders:headers,exportSha256:digest(value),cardName});
    }
    assert.equal(networkAttempts,0);
    fs.writeFileSync(destination,JSON.stringify({baseline:{version,commit:pins[version]},seeds,before,steps},null,2)+'\n',{flag:'wx'});
} finally {fs.rmSync(scratch,{force:true,recursive:true});}
