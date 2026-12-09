// A single Chromium profile signs in and out through the real account picker.
// Usage: node browser-two-account-handoff.mjs STOCK PACKAGE EXPECTED_GO_SHA NEW_REPORT PLAYWRIGHT_CORE
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {spawn, execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {choosePort} from '../node-stock-tree/lib.mjs';
const [srcArg,pkgArg,revision,output,pw]=process.argv.slice(2);
assert.ok(srcArg && pkgArg && output && pw);assert.match(revision,/^[a-f0-9]{40}$/);
const src=await fs.realpath(srcArg), pkg=await fs.realpath(pkgArg);
const pin='82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
const sha=b=>createHash('sha256').update(b).digest('hex');
const run=(cmd,args,options={})=>execFileSync(cmd,args,{encoding:'utf8',...options});
assert.equal(run('git',['rev-parse','HEAD'],{cwd:src}).trim(),pin);
assert.equal(run('git',['status','--porcelain','--untracked-files=no'],{cwd:src}).trim(),'');
assert.equal(sha(await fs.readFile(path.join(src,'package-lock.json'))),'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
const binary=path.join(pkg,'gotavern'), meta=run('go',['version','-m',binary]);
assert.ok(meta.includes('vcs.revision='+revision+'\n') && meta.includes('vcs.modified=false'));
assert.match(run(binary,['assets','verify']),/verified installed tokenizers/);
const root=await fs.mkdtemp(path.join(os.tmpdir(),'account-browser-roundtrip-')),data=path.join(root,'data'),config=path.join(root,'config.yaml');
const origin='http://127.0.0.1:'+await choosePort(),samples=[];
const {chromium}=createRequire(import.meta.url)(path.resolve(pw));
const profiles=[['acct-luna','Luna 月','月夜 · Luna'],['acct-sole','Sole 日','日光 · Sole']];
let browser,page,service,exit,phase;
try {
    execFileSync('tar',['-xf','-','-C',root],{input:execFileSync('git',['archive',pin],{cwd:src,maxBuffer:128*1024*1024})});
    const mods=path.join(src,'node_modules');assert.equal(await fs.realpath(mods),mods);
    run('cp',['-a','--reflink=auto',mods,path.join(root,'node_modules')]);
    const go=path.join(root,'gotavern');await fs.copyFile(binary,go);
    await fs.cp(path.join(pkg,'src','tokenizers'),path.join(root,'src','tokenizers'),{recursive:true});
    await fs.writeFile(config,'enableUserAccounts: true\nlisten: false\nextensions:\n  enabled: false\n  autoUpdate: false\n');
    browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
    const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1360,height:920}});
    await ctx.route('**/*',r=>{const u=new URL(r.request().url());if(['data:','blob:'].includes(u.protocol))return r.continue();if(u.origin!==origin || /^\/api\/(backends|horde|openai|serpapi|search)\//.test(u.pathname))return r.abort();return r.continue();});
    page=await ctx.newPage();page.setDefaultTimeout(20000);
    async function boot(which){
        phase=which;const args=['--configPath',config,'--dataRoot',data,'--port',new URL(origin).port,'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0'];
        service=spawn(which==='go'?go:process.execPath,[which==='go'?'start':'server.js',...args],{cwd:root,stdio:'ignore'});exit=once(service,'exit');
        for(let i=0;i<400;i++){assert.equal(service.exitCode,null);try{if((await fetch(origin+'/login?noauto=1')).ok)break;}catch{}await delay(150);}
        await page.goto(origin+'/login?noauto=1');
    }
    async function stop(){
        await page.goto('about:blank');service.kill('SIGTERM');const timer=AbortSignal.timeout(20000);
        assert.deepEqual(await Promise.race([exit,once(timer,'abort').then(()=>{throw Error('shutdown timeout');})]),[0,null]);service=null;
    }
    async function waitForAccountReady(handle){
        // In stock 1.19.1 getSettings awaits doOnboarding before APP_READY.
        // APP_READY is sticky in the stock emitter, even when subscribed after initialization.
        await page.evaluate(async()=>{
            const {eventSource,event_types}=await import('/scripts/events.js');
            window.__accountHandoffReady=false;
            eventSource.once(event_types.APP_READY,()=>{window.__accountHandoffReady=true;});
        });
        const marker='.onboarding [data-i18n="Before you get started, you must select a persona name."]';
        let handled=false;
        for(;;){
            const result=await page.waitForFunction(marker=>{
                const open=[...document.querySelectorAll('dialog[open]')];
                if(open.length){
                    const d=open[open.length-1];
                    // Before onboarding the real initialization splash owns the modal. Never click it.
                    if(open.length===1&&d.matches('.transparent_dialogue_popup.wide_dialogue_popup.large_dialogue_popup.popup--animation-none')&&
                        (d.querySelector('#loader #load-spinner')||d.querySelector('.popup-content:empty')))return false; // hideOverlay removes #loader immediately before completing its display-only popup.
                    if(open.length===1&&d.matches('dialog.popup.wider_dialogue_popup')&&d.querySelector(marker)&&d.querySelector('textarea.popup-input'))return {state:'welcome'};
                    return {state:'unexpected',count:open.length,heading:d.querySelector('h1,h2,h3,h4')?.textContent?.trim().slice(0,100),classes:d.className};
                }
                return window.__accountHandoffReady?{state:'ready'}:false;
            },marker,{timeout:120000});
            const state=await result.jsonValue();await result.dispose();
            if(state.state==='ready')return;
            assert.equal(state.state,'welcome','Unexpected modal during '+phase+' login for '+handle+': '+JSON.stringify(state));
            assert.equal(handled,false,'Repeated onboarding during '+phase+' login for '+handle);
            const welcome=page.locator('dialog[open].popup.wider_dialogue_popup').filter({has:page.locator(marker)});
            await welcome.locator('textarea.popup-input').fill('Visitor '+handle);
            await welcome.locator('.popup-button-ok').click();await welcome.waitFor({state:'hidden'});handled=true;
        }
    }
    async function login(handle){
        const card=page.locator('#userList .userSelect').filter({has:page.getByText(handle,{exact:true})});
        if(handle!=='default-user')assert.equal(await card.locator('.userName').innerText(),profiles.find(p=>p[0]===handle)[1]);
        await card.click();await page.locator('#send_textarea').waitFor({timeout:120000});
        const account=await page.evaluate(async()=>{const r=await fetch('/version');return [r.status,(await r.json()).pkgVersion];});
        assert.deepEqual(account,[200,'1.19.1']);
        await waitForAccountReady(handle);
        if(!await page.locator('#logout_button').isVisible())await page.locator('#user-settings-button .drawer-toggle').first().click();
        await page.locator('#logout_button').waitFor();
    }
    async function logout(){await page.locator('#logout_button').click();await page.locator('#userList .userSelect').first().waitFor();}
    async function check(index,write){
        const [handle,,marker]=profiles[index],other=profiles[1-index][2];
        await login(handle);const select=page.locator('#themes');await select.waitFor();
        if(write){
            assert.equal(await select.locator('option').filter({hasText:marker}).count(),0);
            const chooser=page.waitForEvent('filechooser');await page.locator('#ui_preset_import_button').click();
            const response=page.waitForResponse(r=>r.url()===origin+'/api/themes/save'&&r.request().method()==='POST');
            await (await chooser).setFiles({name:marker+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({name:marker,blur_strength:3+index,font_scale:1.05}))});
            assert.equal((await response).status(),200);await select.selectOption({label:marker});
        }
        assert.equal(await select.inputValue(),marker);
        assert.equal(await select.locator('option').filter({hasText:other}).count(),0);
        const dir=path.join(data,handle),file=path.join(dir,'themes',marker+'.json');
        let selected;for(let i=0;i<100;i++){selected=JSON.parse(await fs.readFile(path.join(dir,'settings.json'),'utf8')).power_user.theme;if(selected===marker)break;await delay(100);}assert.equal(selected,marker);
        const body=await fs.readFile(file);assert.equal(JSON.parse(body).name,marker);
        assert.equal((await fs.readdir(path.join(dir,'themes'))).includes(other+'.json'),false);
        samples.push({phase,handle,selected,sha256:sha(body)});await logout();
    }
    await boot('stock');await login('default-user');
    for(const [handle,name] of profiles){
        const result=await page.evaluate(async({handle,name})=>{const {token}=await(await fetch('/csrf-token')).json();const r=await fetch('/api/users/create',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify({handle,name,password:'',admin:false})});return [r.status,await r.json()];},{handle,name});
        assert.deepEqual(result,[200,{handle}]);
    }
    await logout();await check(0,true);await stop();
    await boot('go');await check(1,true);await check(0,false);await stop();
    await boot('stock');await check(1,false);await check(0,false);await stop();
    assert.equal(samples[0].sha256,samples[2].sha256);assert.equal(samples[0].sha256,samples[4].sha256);assert.equal(samples[1].sha256,samples[3].sha256);assert.notEqual(samples[0].sha256,samples[1].sha256);
    await fs.writeFile(output,JSON.stringify({stock:pin,go:revision,binary:sha(await fs.readFile(binary)),browser:browser.version(),samples},null,2)+'\n',{flag:'wx'});
} finally {if(service&&service.exitCode===null){service.kill('SIGTERM');await exit;}await browser?.close();await fs.rm(root,{recursive:true,force:true});}
