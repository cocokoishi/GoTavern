// Replays the original tag editor callback against a small DOM, then the stock settings
// HTTP routes against synthetic data. Does not drive a complete browser or load a provider.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {awaitStockCsrf} from '../lib/stock-csrf-readiness.mjs';

const [sourceArg, destination, expected] = process.argv.slice(2);
const version = '1.19.1', commit = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
assert.equal(expected, version);
assert.ok(!fs.existsSync(destination));
const source = fs.realpathSync(sourceArg);
const git = (...args) => execFileSync('git', args, {cwd: source, encoding: 'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'), commit);
assert.equal(git('status','--porcelain','--untracked-files=no'), '');
assert.equal(JSON.parse(fs.readFileSync(path.join(source,'package.json'))).version,version);
assert.equal(createHash('sha256').update(fs.readFileSync(path.join(source,'package-lock.json'))).digest('hex'),
    'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
assert.equal(fs.realpathSync(path.join(source,'node_modules')), path.join(source,'node_modules'));
const require = createRequire(path.join(source,'package.json'));
const code = fs.readFileSync(path.join(source,'public/scripts/tags.js'), 'utf8');
const ast = require('acorn').parse(code, {sourceType:'module', ecmaVersion:'latest'});
const fn = ast.body.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'onTagRenameInput');
assert.ok(fn);
const input = {
    tags: [
        {id:'1051',name:'Tea',folder_type:'CLOSED',sort_order:2,color:'rgba(31, 64, 92, 1)'},
        {id:'1052',name:'Field Notes',folder_type:'OPEN',sort_order:3,color:'rgba(77, 64, 31, 1)'},
    ],
    tag_map:{'Aya.png':['1052','1051'],'Ren.png':['1051'],'Mina.png':[]},
    extension_settings:{sample:{accent:'青'}},
};
function renamed(settings, id, name) {
    const next = structuredClone(settings);
    const $ = require('cheerio').load('<div class="tag_view_item"><span class="tag_view_name"></span></div><div class="tag"><span class="tag_name"></span></div>');
    $('.tag_view_item,.tag').attr('id',id);
    const field = $('.tag_view_name').text(name)[0];
    let saves = 0, refreshes = 0;
    // The event handler and tag object mutation are upstream code. The two callbacks
    // schedule the save/redraw in the full UI; the real HTTP save is performed below.
    vm.runInNewContext('('+code.slice(fn.start,fn.end)+')', {
        $, tags:next.tags, saveSettingsDebounced(){saves++;}, applyCharacterTagsToMessageDivs(){refreshes++;},
    }).call(field);
    assert.equal(saves,1); assert.equal(refreshes,1);
    assert.equal($('.tag_name').text(),name); assert.equal($('.tag_view_name').attr('dirty'),'');
    const old = settings.tags.find(x=>x.id===id);
    const wanted = structuredClone(settings);
    wanted.tags.find(x=>x.id===id).name = name;
    assert.notEqual(old.name,name); assert.deepEqual(next,wanted);
    return next;
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'tag-editor-')), data=path.join(tmp,'data'), config=path.join(tmp,'config.yaml');
fs.writeFileSync(config,'enableUserAccounts: false\nskipContentCheck: true\nextensions:\n  enabled: false\n');
let child, exit;
async function stop() {
    if (!child) return;
    const p=child;try {
        if (p.exitCode===null && p.signalCode===null) p.kill('SIGTERM');
        const signal=AbortSignal.timeout(12000);
        await Promise.race([exit,new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('shutdown timeout')),{once:true}))]);
        assert.equal(p.exitCode,0);
    } finally {if (p.exitCode===null && p.signalCode===null){p.kill('SIGKILL');await exit;} child=null;}
}
async function start(){
    const socket=net.createServer();socket.listen(0,'127.0.0.1');await once(socket,'listening');
    const port=socket.address().port;await new Promise(r=>socket.close(r));
    const origin='http://127.0.0.1:'+port;
    child=spawn(process.execPath,['server.js','--configPath',config,'--dataRoot',data,'--listen','false','--listenAddressIPv4','127.0.0.1','--enableIPv4','true','--enableIPv6','false','--port',String(port),'--browserLaunchEnabled','false','--heartbeatInterval','0'],{cwd:source,stdio:['ignore','pipe','pipe']});
    exit=once(child,'exit');
    let log=''; for(const stream of [child.stdout,child.stderr])stream.on('data',b=>{log=(log+b).slice(-5000);});
    const csrf=await awaitStockCsrf({child,origin,tail:()=>log});
    const cookie=csrf.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
    const {token}=await csrf.json(); const actual=await (await fetch(origin+'/version')).json(); assert.equal(actual.pkgVersion,version);
    return (route,body)=>fetch(origin+'/api/settings/'+route,{method:'POST',redirect:'error',headers:{Cookie:cookie,'X-CSRF-Token':token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
}
try {
    let post=await start();
    const file=path.join(data,'default-user','settings.json');
    const steps=[];
    // A label collision must not reassign either group of character IDs.
    const collision=renamed(input,'1051','Field Notes');
    const renamedOther=renamed(collision,'1052','旅のノート & 茶');
    for (const [label,expectedSettings] of [['initial',input],['same label',collision],['other id renamed',renamedOther]]) {
        const save=await post('save',expectedSettings);assert.equal(save.status,200);const reply=await save.text();
        const get=await post('get',{}); assert.equal(get.status,200);
        const raw=(await get.json()).settings;assert.equal(raw,fs.readFileSync(file,'utf8'));assert.deepEqual(JSON.parse(raw),expectedSettings);
        steps.push({label,body:expectedSettings,reply,stored:raw});
    }
    await stop();post=await start();
    const get=await post('get',{});assert.equal(get.status,200);const reopened=(await get.json()).settings;
    assert.equal(reopened,steps.at(-1).stored);assert.equal(reopened,fs.readFileSync(file,'utf8'));
    await stop();
    fs.writeFileSync(destination,JSON.stringify({baseline:{version,commit},steps,reopened},null,2)+'\n',{flag:'wx'});
} finally {await stop();fs.rmSync(tmp,{recursive:true,force:true});}
