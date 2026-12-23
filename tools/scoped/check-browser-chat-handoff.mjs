// Offline Chromium smoke test for a real stock → Go → stock chat handoff.
// Usage: node check-browser-chat-handoff.mjs STOCK EXTRACTED_PACKAGE GO_COMMIT NEW_REPORT [PLAYWRIGHT_CORE] [chat|characters|theme|stream|stop|formatting|client-extension|worldinfo|tokenizer|group-history|background|stream-restart]
import assert from 'node:assert/strict';
import {handoffDeparture} from './browser-handoff-departure.mjs';
import {createHash} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import {createRequire} from 'node:module';
import {setTimeout as sleep} from 'node:timers/promises';
const [sourceArg, packageArg, expectedGo, reportArg, pwRoot, requestedScenario = 'chat'] = process.argv.slice(2);
const aliases = {
    'persona-lock-avatar-handoff': 'persona-chat-lock-handoff',
    'openai-preset-collision-handoff': 'openai-preset-export',
    'openai-rename-stock-control': 'openai-preset-export',
    'openai-rename-go-control': 'openai-preset-export',
    'group-mute-handoff': 'group-history',
};
const scenario = Object.hasOwn(aliases, requestedScenario) ? aliases[requestedScenario] : requestedScenario;
assert.ok(['chat', 'characters', 'theme', 'stream', 'stop', 'formatting', 'client-extension', 'worldinfo', 'tokenizer', 'group-history', 'group-append-templates', 'settings-snapshot-handoff', 'inactive-transcript-export', 'chat-text-attachment-handoff', 'background', 'stream-restart', 'character-chat-selection', 'worldinfo-prompt-order', 'background-inactive-rename', 'quickreply-list', 'connection-profile-handoff', 'persona-default-rename', 'persona-chat-lock-handoff', 'sampler-preset-sibling', 'preset-reindex', 'openai-preset-export', 'theme-export-live', 'history-active-rename', 'character-avatar-refresh', 'greeting-swipe-handoff', 'earlier-message-edit', 'long-chat-middle-edit', 'chat-authors-note', 'character-lorebook-link', 'quickreply-chat-link', 'moving-layout-preset', 'mobile-chat-handoff', 'message-display', 'message-style', 'chat-pagination', 'preset-history-wire', 'worldinfo-same-history'].includes(scenario), 'unknown scenario');
const useTrustedExtensions = ['client-extension', 'tokenizer', 'quickreply-list', 'quickreply-chat-link', 'connection-profile-handoff'].includes(scenario);
assert.ok(sourceArg && packageArg && reportArg);
assert.match(expectedGo, /^[0-9a-f]{40}$/);
const require = createRequire(new URL('../../tests/browser/package.json', import.meta.url));
const {chromium,devices} = require(pwRoot ? path.resolve(pwRoot) : 'playwright-core');
const source = await fs.realpath(sourceArg);
const packageDir = await fs.realpath(packageArg);
const binary = path.join(packageDir, 'gotavern');
const report = path.resolve(reportArg);
assert.ok(!(await fs.access(report).then(() => true).catch(() => false)), 'report already exists');
const stock = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
const git = (...args) => execFileSync('git', args, {cwd: source, encoding: 'utf8'}).trim();
const digest = b => createHash('sha256').update(b).digest('hex');
assert.equal(git('rev-parse', 'HEAD'), stock);
assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
assert.equal(JSON.parse(await fs.readFile(path.join(source, 'package.json'))).version, '1.19.1');
assert.equal(digest(await fs.readFile(path.join(source, 'package-lock.json'))), 'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877');
const modules = path.join(source, 'node_modules');
assert.equal(await fs.realpath(modules), modules);
const metadata = execFileSync('go', ['version', '-m', binary], {encoding: 'utf8'});
assert.ok(metadata.includes('vcs.revision=' + expectedGo + '\n') && metadata.includes('vcs.modified=false'));
const packageVerification = execFileSync(binary, ['assets', 'verify'], {encoding: 'utf8'});
assert.match(packageVerification, /verified installed tokenizers/);
const stockRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'browser-stock-handoff-'));
const config = path.join(stockRoot, 'config.yaml'), data = path.join(stockRoot, 'data');
const go = path.join(stockRoot, 'gotavern'), reports = [];
const statsStatuses = {}; let phase, browser;
try {
    execFileSync('tar', ['-xf', '-', '-C', stockRoot], {input: execFileSync('git', ['archive', stock], {cwd: source, maxBuffer: 128 * 1024 * 1024})});
    execFileSync('cp', ['-a', '--reflink=auto', modules, path.join(stockRoot, 'node_modules')]);
    await fs.copyFile(binary, go);
    const tokenizers = path.join(stockRoot, 'src', 'tokenizers');
    await fs.cp(path.join(packageDir, 'src', 'tokenizers'), tokenizers, {recursive: true});
    assert.match(execFileSync(go, ['assets', 'verify'], {encoding: 'utf8'}), /verified installed tokenizers/);
    await fs.writeFile(config,'enableUserAccounts: false\nlisten: false\nskipContentCheck: false\nextensions:\n  enabled: '+(useTrustedExtensions?'true':'false')+'\n  autoUpdate: false\n');
    const socket=net.createServer(); socket.listen(0,'127.0.0.1'); await once(socket,'listening'); const port=socket.address().port; await new Promise(r=>socket.close(r));
    const origin='http://127.0.0.1:'+port;
    let current, exits, latestLog='', streamEndpoint='';
    try{
        browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
        const profile=await browser.newContext({...(scenario==='mobile-chat-handoff'?{...devices['Pixel 7'],viewport:{width:390,height:844},screen:{width:390,height:844}}:{viewport:{width:1360,height:920}}),serviceWorkers:'block'});
        await profile.route('**/*',async route=>{
            const url=new URL(route.request().url());
            if(['data:','blob:'].includes(url.protocol)){await route.continue();return;}
            if(url.origin!==origin){await route.abort();return;}
            // The fresh UI polls optional external provider status. Keep this workflow self-contained.
            if (useTrustedExtensions && url.pathname.startsWith('/api/extensions/') && url.pathname!=='/api/extensions/discover') { await route.abort(); return; }
            if (['stream', 'stop', 'stream-restart', 'worldinfo-prompt-order', 'preset-history-wire', 'worldinfo-same-history'].includes(scenario) && url.pathname === '/api/ping') { await route.continue(); return; }
            if (['stream', 'stop', 'stream-restart', 'worldinfo-prompt-order', 'preset-history-wire', 'worldinfo-same-history'].includes(scenario) && ['/api/backends/chat-completions/status','/api/backends/chat-completions/generate'].includes(url.pathname)) {
                const body = route.request().postDataJSON();
                if (streamEndpoint && body?.custom_url === streamEndpoint && body?.chat_completion_source === 'custom' && !body?.reverse_proxy) await route.continue();
                else await route.abort();
                return;
            }
            if(url.pathname==='/api/horde/status'){await route.fulfill({json:{ok:false}});return;}
            if(url.pathname==='/api/horde/text-models'){await route.fulfill({json:[]});return;}
            if(url.pathname.startsWith('/api/')&&!/^\/api\/(settings|characters|chats|groups|users|user|avatars|backgrounds|worldinfo|presets|themes|moving-ui|quick-replies|extensions|prompts|secrets|tokenizers|plugins|stats|i18n|styles|fonts|image-metadata|files|chat-completions\/presets|novelai\/presets)(?:\/|$)/.test(url.pathname)){ console.error('unneeded optional API',url.pathname);await route.abort();return;}
            await route.continue();
        });
        const page=await profile.newPage();
        page.setDefaultTimeout(10000);
        page.on('console',m=>{if(['error','warning'].includes(m.type())) console.error('browser console',m.text().slice(0,380));});
        page.on('pageerror',e=>console.error('pageerror',e.message));
        page.on('response',r=>{if(r.url()===origin+'/api/stats/get') (statsStatuses[phase]??=[]).push(r.status()); if(r.status()>=400&&r.url().startsWith(origin))console.error('http',r.status(),r.url().slice(0,180));});
        page.on('framenavigated',f=>{if(f===page.mainFrame())console.error('navigation',f.url().slice(0,180));});
        const depart=handoffDeparture(page);
        async function boot(kind) {
            phase=kind;
            const args=['--configPath',config,'--dataRoot',data,'--port',String(port),'--listen','false','--enableIPv4','true','--enableIPv6','false','--listenAddressIPv4','127.0.0.1','--browserLaunchEnabled','false','--heartbeatInterval','0'];
            current=spawn(kind==='stock'?process.execPath:go,[kind==='stock'?'server.js':'start',...args],{cwd:stockRoot,stdio:['ignore','pipe','pipe']});
            exits=once(current,'exit'); latestLog='';
            for (const s of [current.stdout,current.stderr]) s.on('data',c=>latestLog=(latestLog+c).slice(-7000));
            let version;
            for(let i=0;i<200;i++){assert.equal(current.exitCode,null,latestLog);try{const r=await fetch(origin+'/version',{signal:AbortSignal.timeout(1500)});if(r.ok){version=await r.json();break}}catch{}await sleep(200);}
            assert.equal(version?.pkgVersion,'1.19.1',latestLog);
            await page.goto(origin,{waitUntil:'domcontentloaded'});
            await page.locator('#rightNavDrawerIcon').waitFor({state:'visible',timeout:120000});
            await page.locator('#send_textarea').waitFor({state:'visible',timeout:20000});
            const {waitForBrowserReady}=await import('./browser-wait-ready.mjs');
            await waitForBrowserReady(page,'Browser Visitor',kind+' '+scenario);
            return version;
        }
        async function stop(){
            if(!current)return;
            // Even if the browser cannot leave, stop the server and propagate
            // the failure rather than letting a stuck child outlive its phase.
            try { await depart(); }
            finally {
                current.kill('SIGTERM');
                let timer;
                try{const code=await Promise.race([exits,new Promise((_,no)=>timer=setTimeout(()=>no(Error(latestLog)),15000))]);assert.deepEqual(code,[0,null],latestLog);}
                finally{clearTimeout(timer);if(current.exitCode===null&&current.signalCode===null){current.kill('SIGKILL');await exits;}current=null;}
            }
        }
        async function openList(){
            if(!(await page.locator('#rm_button_characters').isVisible())) await page.locator('#rightNavDrawerIcon').click({timeout:20000});
            await page.locator('#rm_button_characters').click();
        }
        if (scenario !== 'chat') {
            try {
                let phases;
                if (scenario === 'preset-history-wire' || scenario === 'worldinfo-same-history') {
                    const {checkPresetHistoryWire}=await import('./browser-preset-history-wire.mjs');
                    phases=await checkPresetHistoryWire({page,origin,openList,boot,stop,data,
                        worldPair:scenario==='worldinfo-same-history'?{upstream:stock,candidate:expectedGo}:null,
                        setEndpoint:value=>{assert.match(value,/^http:\/\/127\.0\.0\.1:\d+\/v1$/);streamEndpoint=value;}});
                } else if (scenario === 'message-style') {
                    const {checkMessageStyle}=await import('./browser-message-style.mjs');
                    phases=await checkMessageStyle({page,origin,boot,stop});
                } else if (scenario === 'chat-pagination') {
                    const {checkChatPagination}=await import('./browser-chat-pagination.mjs');
                    phases=await checkChatPagination({page,origin,openList,boot,stop,data});
                } else if (scenario === 'message-display') {
                    const {checkMessageDisplay}=await import('./browser-message-display.mjs');
                    phases=await checkMessageDisplay({page,origin,openList,boot,stop,data});
                } else if (scenario === 'mobile-chat-handoff') {
                    const {checkMobileChatHandoff}=await import('./browser-mobile-chat-handoff.mjs');
                    phases=await checkMobileChatHandoff({page,origin,boot,stop,data});
                } else if (scenario === 'moving-layout-preset') {
                    const {checkMovingLayoutPreset}=await import('./browser-moving-layout-preset.mjs');
                    phases=await checkMovingLayoutPreset({page,origin,boot,stop,data});
                } else if (scenario === 'quickreply-chat-link') {
                    const {checkQuickReplyChatLink}=await import('./browser-quickreply-chat-link.mjs');
                    phases=await checkQuickReplyChatLink({page,origin,openList,boot,stop,data});
                } else if (scenario === 'character-lorebook-link') {
                    const {checkCharacterLorebookLink}=await import('./browser-character-lorebook-link.mjs');
                    phases=await checkCharacterLorebookLink({page,origin,openList,boot,stop,data,source});
                } else if (scenario === 'chat-authors-note') {
                    const {checkChatAuthorsNote}=await import('./browser-chat-authors-note.mjs');
                    phases=await checkChatAuthorsNote({page,origin,openList,boot,stop,data});
                } else if (scenario === 'long-chat-middle-edit') {
                    const {checkLongChatMiddleEdit}=await import('./browser-long-chat-middle-edit.mjs');
                    phases=await checkLongChatMiddleEdit({page,origin,openList,boot,stop,data});
                } else if (scenario === 'earlier-message-edit') {
                    const {checkEarlierMessageEdit}=await import('./browser-earlier-message-edit.mjs');
                    phases=await checkEarlierMessageEdit({page,origin,openList,boot,stop,data});
                } else if (scenario === 'greeting-swipe-handoff') {
                    const {checkGreetingSwipeHandoff}=await import('./browser-greeting-swipe-handoff.mjs');
                    phases=await checkGreetingSwipeHandoff({page,origin,openList,boot,stop,data});
                } else if (scenario === 'character-avatar-refresh') {
                    const {checkCharacterAvatarRefresh}=await import('./browser-character-avatar-refresh.mjs');
                    phases=await checkCharacterAvatarRefresh({page,origin,openList,boot,stop,data});
                } else if (scenario === 'history-active-rename') {
                    const {checkHistoryActiveRename}=await import('./browser-history-active-rename.mjs');
                    phases=await checkHistoryActiveRename({page,origin,openList,boot,stop,data});
                } else if (scenario === 'character-chat-selection') {
                    const {checkCharacterChatSelection}=await import('./browser-character-chat-selection.mjs');
                    phases=await checkCharacterChatSelection({page,origin,openList,boot,stop,data,source});
                } else if (scenario === 'background-inactive-rename') {
                    const {checkBackgroundInactiveRename}=await import('./browser-background-inactive-rename.mjs');
                    phases=await checkBackgroundInactiveRename({page,boot,stop,data,origin});
                } else if (scenario === 'quickreply-list') {
                    const {checkQuickReplyListHandoff}=await import('./browser-quickreply-list-handoff.mjs');
                    phases=await checkQuickReplyListHandoff({page,boot,stop,data,origin});
                } else if (scenario === 'connection-profile-handoff') {
                    const {checkConnectionProfileHandback}=await import('./browser-connection-profile-handoff.mjs');
                    phases=await checkConnectionProfileHandback({page,boot,stop,data});
                } else if (scenario === 'persona-chat-lock-handoff') {
                    const {checkPersonaChatLockHandoff}=await import('./browser-persona-chat-lock-handoff.mjs');
                    phases=await checkPersonaChatLockHandoff({page,origin,openList,boot,stop,data, replaceLockedImage:requestedScenario==='persona-lock-avatar-handoff'});
                } else if (scenario === 'persona-default-rename') {
                    const {checkPersonaDefaultRename}=await import('./browser-persona-default-rename.mjs');
                    phases=await checkPersonaDefaultRename({page,boot,stop,data});
                } else if (scenario === 'theme-export-live') {
                    const {checkLiveThemeExport}=await import('./browser-theme-export-live.mjs');
                    phases=await checkLiveThemeExport({page,origin,data,boot,stop});
                } else if (scenario === 'openai-preset-export') {
                    const {checkOpenAIPresetExport}=await import('./browser-openai-preset-export.mjs');
                    const control = requestedScenario === 'openai-rename-stock-control' ? 'stock'
                        : requestedScenario === 'openai-rename-go-control' ? 'go' : null;
                    phases = await checkOpenAIPresetExport({page, boot, stop, data, origin, control,
                        rejectCollision: requestedScenario === 'openai-preset-collision-handoff'});
                } else if (scenario === 'preset-reindex') {
                    const {checkPresetReindex}=await import('./browser-preset-reindex.mjs');
                    phases=await checkPresetReindex({page,boot,stop,data,origin});
                } else if (scenario === 'sampler-preset-sibling') {
                    const {checkSamplerPresetSibling}=await import('./browser-sampler-preset-sibling.mjs');
                    phases=await checkSamplerPresetSibling({page,boot,stop,data,origin});
                } else if (scenario === 'characters') {
                    const {checkCharacterHandoff} = await import('./character-editor-handoff.mjs');
                    phases = await checkCharacterHandoff({page, origin, openList, boot, stop, data, source});
                } else if(scenario==='worldinfo-prompt-order'){
                    const {checkStreamHandoff:stream}=await import('./loopback-browser-stream.mjs');
                    const {checkWorldInfoPromptOrder}=await import('./browser-worldinfo-prompt-order.mjs');
                    phases=await checkWorldInfoPromptOrder({stream,page,openList,boot,stop,data,origin,setEndpoint:value=>{assert.match(value,/^http:\/\/127\.0\.0\.1:\d+\/v1$/);streamEndpoint=value;}});
                } else if (['stream', 'stop', 'stream-restart'].includes(scenario)) {
                    const {checkStreamHandoff} = await import('./loopback-browser-stream.mjs');
                    phases = await checkStreamHandoff({page, openList, boot, stop, data, origin, partial: scenario === 'stop', restart: scenario === 'stream-restart', setEndpoint: value => { assert.match(value, /^http:\/\/127\.0\.0\.1:\d+\/v1$/); streamEndpoint = value; }});
                } else if (scenario === 'worldinfo') {
                    const {runBrowserWorldInfo} = await import('./browser-worldinfo-editor.mjs');
                    await runBrowserWorldInfo({page, boot, stop, data, origin, reports});
                    phases = reports;
                } else if (scenario === 'tokenizer') {
                    const {checkTokenizerSelection} = await import('./browser-tokenizer-selection.mjs');
                    phases = await checkTokenizerSelection({page, boot, stop, data, origin});
                } else if (scenario === 'background') {
                    const {checkBrowserBackground} = await import('./browser-background-selection.mjs');
                    phases = await checkBrowserBackground({page, boot, stop, data, origin});
                } else if (scenario === 'chat-text-attachment-handoff') {
                    const {checkChatTextAttachmentHandoff}=await import('./browser-chat-text-attachment-handoff.mjs');
                    phases=await checkChatTextAttachmentHandoff({page,origin,openList,boot,stop});
                } else if (scenario === 'inactive-transcript-export') {
                    const {checkInactiveTranscriptExport}=await import('./browser-inactive-transcript-export.mjs');
                    phases=await checkInactiveTranscriptExport({page,origin,openList,boot,stop,data});
                } else if (scenario === 'settings-snapshot-handoff') {
                    const {checkSettingsSnapshotHandoff}=await import('./browser-settings-snapshot-handoff.mjs');
                    phases=await checkSettingsSnapshotHandoff({page,origin,boot,stop,data});
                } else if (scenario === 'group-append-templates') {
                    const {checkGroupAppendTemplates}=await import('./browser-group-append-templates.mjs');
                    phases=await checkGroupAppendTemplates({page,origin,openList,boot,stop,data});
                } else if (scenario === 'group-history') {
                    const {runBrowserGroupHistory} = await import('./browser-group-history.mjs');
                    await runBrowserGroupHistory({page, boot, stop, openList, data, origin, reports, swapMuted:requestedScenario==='group-mute-handoff'});
                    phases = reports;
                } else if (scenario === 'client-extension') {
                    const {checkClientExtension} = await import('./browser-client-extension.mjs');
                    phases = await checkClientExtension({page, boot, stop, data, origin});
                } else if (scenario === 'formatting') {
                    const {runBrowserFormatting} = await import('./browser-formatting-portability.mjs');
                    await runBrowserFormatting({page, boot, stop, data, reports});
                    phases = reports;
                } else {
                    const {runBrowserTheme} = await import('./browser-theme-selection.mjs');
                    await runBrowserTheme({page, boot, stop, data, origin, reports});
                    phases = reports;
                }
                await stop(); // no receipt before the final process exit
                await fs.writeFile(report, JSON.stringify({scenario:requestedScenario, stock, goCommit: expectedGo, browser: browser.version(), goBinarySHA256: digest(await fs.readFile(go)), phases}, null, 2) + '\n', {flag: 'wx'});
                if (requestedScenario === 'openai-rename-stock-control') {
                    console.log('Real Chromium: stock-only preset rename control passed.');
                } else if (['preset-history-wire', 'worldinfo-same-history'].includes(scenario)) {
                    console.log('Real Chromium: %s stock and Go model requests compared.', scenario);
                } else {
                    console.log('Real Chromium: %s stock -> Go -> stock handoff passed.', scenario);
                }
            } finally { await stop(); }
        } else {
        const name='Tea Browser Browser QA';
        const greeting='Good evening from the tea room.';
        const sel=()=>page.locator('.character_select').filter({hasText:name}).first();
        const messages=()=>page.locator('#chat .mes_text');
        async function waits(text){await messages().filter({hasText:text}).first().waitFor({state:'visible',timeout:20000});}
        async function send(text){
            await page.locator('#send_textarea').fill('/send '+text);
            await page.locator('#send_textarea').press('Enter');
            await waits(text);
            await sleep(1000);
        }
        async function snapshot(label){
            const visible=await messages().allTextContents();
            const dir=path.join(data,'default-user','chats',name);
            let disk=[];
            for (const f of await fs.readdir(dir)) if(f.endsWith('.jsonl')) {
                const b=await fs.readFile(path.join(dir,f));
                const rows=b.toString().trimEnd().split('\n').map(JSON.parse);
                disk.push({rows:rows.filter(x=>x.mes).map(x=>x.mes),digest:digest(b)});
            }
            assert.equal(disk.length,1,JSON.stringify(disk));
            reports.push({label,visible,disk:disk[0]});
        }
        try{
            await boot('stock');
            await openList();
            await page.locator('#rm_button_create').click();
            await page.locator('#character_name_pole').fill(name);
            await page.locator('#description_textarea').fill('A calm fictional tea room host.');
            await page.locator('#firstmessage_textarea').fill(greeting);
            await page.locator('#create_button_label').click();
            await openList(); await sel().click(); await waits(greeting);
            await send('Stock browser writes turn one.');
            await snapshot('stock-browser-write'); await stop();
            await boot('go'); await openList(); await sel().click(); await waits('Stock browser writes turn one.');
            await send('Go browser writes turn two.');
            await snapshot('go-browser-write'); await stop();
            await boot('stock');await openList(); await sel().click();
            await waits('Stock browser writes turn one.');await waits('Go browser writes turn two.');
            await snapshot('stock-browser-reopen');await stop();
            assert.deepEqual(reports[1].disk,reports[2].disk);
            assert.deepEqual(reports[2].disk.rows,[greeting,'Stock browser writes turn one.','Go browser writes turn two.']);
            for(const k of ['go','stock']) assert.ok(statsStatuses[k]?.length&&statsStatuses[k].every(s=>s===200),JSON.stringify(statsStatuses));
            await fs.writeFile(report,JSON.stringify({stock,goCommit:expectedGo,browser:browser.version(),goBinarySHA256:digest(await fs.readFile(go)),statsStatuses,reports},null,2)+'\n',{flag:'wx'});
            console.log('Real Chromium browser stock -> Go -> stock: three runs, two offline chat sends, disk rows and UI match.');
        }catch(e){
            console.error(latestLog);
            console.error(await page.locator('body').innerText({timeout:1200}).then(x=>x.slice(0,1600)).catch(()=>'')); throw e;
        }finally{await stop();}
        }
    }finally{await browser?.close();}
} finally { await fs.rm(stockRoot, {recursive: true, force: true}); }
