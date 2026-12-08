// Observe the two actual stock Express handlers directly. No listener, frontend, or model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, realpathSync, lstatSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [checkout,output]=process.argv.slice(2);
if(!checkout||!output||process.argv.length!==4)throw Error('usage: node record-group-membership.mjs STOCK OUTPUT');
const source=realpathSync(checkout);
const pins={'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'};
const version=JSON.parse(readFileSync(path.join(source,'package.json'))).version;
const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'}).trim();
assert.equal(pins[version],commit);execFileSync('git',['diff','--quiet','HEAD','--'],{cwd:source});
assert.ok(lstatSync(path.join(source,'node_modules')).isDirectory());
const temp=mkdtempSync(path.join(os.tmpdir(),'stock-group-members-'));
try{
    const config=path.join(temp,'config.yaml');writeFileSync(config,'{}');
    const {setConfigFilePath}=await import(pathToFileURL(path.join(source,'src/util.js')));
    setConfigFilePath(config);
    const {router}=await import(pathToFileURL(path.join(source,'src/endpoints/groups.js')));
    const groups=path.join(temp,'groups'),groupChats=path.join(temp,'group chats');
    mkdirSync(groups);mkdirSync(groupChats);
    const seed={id:'1001',name:'Tea Club',members:['Aya.png','Ren.png'],disabled_members:[],chat_id:'morning',chats:['morning'],extension_state:{accent:'mint'}};
    const neighbor={id:'1002',name:'Reading Group',members:['Ren.png'],disabled_members:[],chats:[]};
    const log=[{chat_metadata:{note:'meeting'}},{name:'Aya',mes:'Tea is ready.'}].map(v=>JSON.stringify(v)).join('\n');
    const file=id=>path.join(groups,id+'.json');const chat=path.join(groupChats,'morning.jsonl');
    writeFileSync(file(seed.id),JSON.stringify(seed));writeFileSync(file(neighbor.id),JSON.stringify(neighbor));writeFileSync(chat,log);
    const invoke=async(route,body)=>{
        const layer=router.stack.find(s=>s.route?.path===route&&s.route.methods.post);
        assert.ok(layer);const req={body,user:{directories:{groups,groupChats},profile:{handle:'default-user'}}};let value;
        const res={send(v){value=v;},sendStatus(code){throw Error('unexpected status '+code);}};
        for(const part of layer.route.stack.slice(0,-1)){let allowed=false;await part.handle(req,res,()=>{allowed=true;});assert.ok(allowed);}
        await layer.route.stack.at(-1).handle(req,res);assert.ok(value);return value;
    };
    // Only omit the two wall-clock-derived date fields + chat mtime; keep all actual persisted user fields and chat size.
    const list=async()=>(await invoke('/all',{})).map(({date_added,create_date,date_last_chat,...g})=>g).sort((x,y)=>x.id.localeCompare(y.id));
    const before=await list(),steps=[];
    for(const [members,disabled_members] of [[['Aya.png','Ren.png','Mika.png'],['Ren.png']],[['Aya.png','Mika.png'],[]]]){
        const request={...seed,members,disabled_members};
        const response=await invoke('/edit',request),listed=await list(),persisted=readFileSync(file(seed.id),'utf8');
        assert.deepEqual(JSON.parse(persisted),request);assert.deepEqual(listed.find(g=>g.id===seed.id),{...request,chat_size:Buffer.byteLength(log)});
        assert.equal(readFileSync(file(neighbor.id),'utf8'),JSON.stringify(neighbor));assert.equal(readFileSync(chat,'utf8'),log);
        steps.push({request,response,persisted,listed});
    }
    const tape={schemaVersion:1,scope:'stock route callbacks; only timestamps omitted from group list',baseline:{version,commit},seed,neighbor,log,before,steps};
    mkdirSync(path.dirname(output),{recursive:true});writeFileSync(output,JSON.stringify(tape,null,2)+'\n');
}finally{rmSync(temp,{recursive:true,force:true});}
