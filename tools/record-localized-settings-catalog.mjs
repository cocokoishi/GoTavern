// Ordering of pre-existing stock preset and world filenames under a localized host.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { awaitStockCsrf } from './lib/stock-csrf-readiness.mjs';
const [source, outFile, expected, scenario] = process.argv.slice(2);
const mixed = scenario === 'zh_CN-mixed';
const locale = mixed ? 'zh_CN' : scenario;
const pin = execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const version = ({'06bde939fb1e9c4c8d8641d810f0a916b5bce127':'1.19.0','82b64a45c34facbc98ff4b9f33c067d3ccab6a17':'1.19.1'})[pin];
assert.ok(['en_US','sv_SE','zh_CN'].includes(locale));assert.ok(version); assert.equal(version,expected);
if (mixed) assert.equal(version, '1.19.1');
const output=path.resolve(outFile);
assert.equal(JSON.parse(await fs.readFile(path.join(source,'package.json'))).version,version);
assert.equal(await fs.realpath(path.join(source,'node_modules')),path.join(await fs.realpath(source),'node_modules'));
execFileSync('git',['-C',source,'diff','--quiet','HEAD','--']);
const locks={'1.19.0':'5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888','1.19.1':'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'};
assert.equal(createHash('sha256').update(await fs.readFile(path.join(source,'package-lock.json'))).digest('hex'),locks[version]);
const temp = await fs.mkdtemp(path.join(os.tmpdir(),'locale-catalog-'));
let child;
try {
    const listener=net.createServer();
    listener.listen(0,'127.0.0.1'); await once(listener,'listening');
    const port=listener.address().port;
    await new Promise(resolve=>listener.close(resolve));
    const data=path.join(temp,'data'), config=path.join(temp,'config.yaml');
    await fs.writeFile(config,'enableUserAccounts: false\nskipContentCheck: true\n');
    // Exercise ICU POSIX host locale precedence with conflicting lower levels.
    const localeEnv={LANG:'en_US.UTF-8'};
    if(locale==='sv_SE'||locale==='zh_CN')localeEnv.LC_MESSAGES='sv_SE.UTF-8';
    if(locale==='zh_CN')localeEnv.LC_ALL='zh_CN.UTF-8';
    const env={...process.env}; for(const key of ['LC_ALL','LC_MESSAGES','LC_COLLATE','LANG'])delete env[key];Object.assign(env,localeEnv);
    child=spawn(process.execPath,['server.js','--configPath',config,'--dataRoot',data,'--listen','false','--listenAddressIPv4','127.0.0.1','--enableIPv4','true','--enableIPv6','false','--port',String(port),'--browserLaunchEnabled','false','--heartbeatInterval','0'],{cwd:source,env,stdio:['ignore','pipe','pipe']});
    let log=''; for (const stream of [child.stdout,child.stderr]) stream.on('data',b=>{log=(log+b).slice(-5000);});
    const origin='http://127.0.0.1:'+port;
    const csrf=await awaitStockCsrf({child,origin,tail:()=>log});
    const cookie=csrf.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
    const {token}=await csrf.json();
    const post=(route,body)=>fetch(origin+route,{method:'POST',redirect:'error',headers:{Cookie:cookie,'X-CSRF-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
    const actualVersion=await (await fetch(origin+'/version')).json();assert.equal(actualVersion.pkgVersion,version);
    const record={name:'imported-user-profile',power_user:{theme:'Default (Dark) 1.7.1'},extension_settings:{}};
    const raw=JSON.stringify(record,null,4)+'\n',root=path.join(data,'default-user');
    await fs.writeFile(path.join(root,'settings.json'),raw);
    // Mixed prefixes matter: order is by full filename (including the extension)
    // on the server host, not by UI language or the stem displayed by the client.
    const world = mixed ? [
        '波浪','阿尔法','上海','程序','中原','北京','世界书','多人','猫','Aster','Alpha',
        'Zebra','tea','Åbo','2号','10号','1a','1猫','新年','新年2','新年A','新年猫',
        '新年 记','新年-记','A猫','a茶','a2','A1','A.记录','A-测试','🍵','_存档','【测试】',
        'preset #1','预设 α','星星✨','快乐','default','✨ 卡片','你好世界','龙','苹果','你我','上海-01',
    ] : ['波浪','阿尔法','上海','程序','中原','北京'];
    const presets = mixed ? [...world].reverse() : ['Åbo','Zebra','Älv','Öland','Aster','Alpha'];
    for(const name of world)await fs.writeFile(path.join(root,'worlds',name+'.json'),JSON.stringify({entries:{}}));
    for(const name of presets)await fs.writeFile(path.join(root,'OpenAI Settings',name+'.json'),JSON.stringify({label:name}));
    const immutable = new Map();
    if (mixed) {
        for (const directory of ['worlds', 'OpenAI Settings']) {
            for (const name of world) {
                const file = path.join(root,directory,name+'.json');
                immutable.set(file, await fs.readFile(file));
            }
        }
    }
    let observed;
    for(let i=0;i<2;i++){
        const res=await post('/api/settings/get',{});assert.equal(res.status,200);
        const cat=await res.json();assert.equal(cat.settings,raw);
        const names=cat.openai_setting_names, bodies=cat.openai_settings;assert.equal(names.length,bodies.length);
        const entries=names.map((name,j)=>({name,value:JSON.parse(bodies[j])})).filter(item=>presets.includes(item.name));
        const worlds=cat.world_names.filter(name=>world.includes(name));
        assert.equal(entries.length,presets.length);assert.equal(worlds.length,world.length);
        for(const entry of entries)assert.deepEqual(entry.value,{label:entry.name});
        const worldList=await post('/api/worldinfo/list',{});assert.equal(worldList.status,200);
        const fileIDs=(await worldList.json()).map(w=>w.file_id).filter(name=>world.includes(name));assert.deepEqual(fileIDs,worlds);
        const read={worlds,entries,fileIDs};if(i)assert.deepEqual(read,observed);observed=read;
    }
    for (const [file,bytes] of immutable) assert.deepEqual(await fs.readFile(file),bytes);
    await fs.writeFile(output,JSON.stringify({baseline:{version,commit:pin},locale,localeEnv,raw,world,presets,observed},null,2)+'\n',{flag:'wx'});
} finally {
    if(child?.pid && child.exitCode===null && child.signalCode===null){const done=once(child,'exit');child.kill('SIGINT');const t=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(t);}}
    await fs.rm(temp,{recursive:true,force:true});
}
