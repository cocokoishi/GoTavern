// Exercise the native Chat History toggle against a loopback model. Every leg
// starts from the same synthetic JSONL, and sees actual outbound model traffic.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {compareWorldInfoOnSameHistory} from './compare-worldinfo-same-history.mjs';

const historyMark = 'Chronicle: bergamot is packed.';
const descriptionMark = 'PAIRING_PROTOCOL_57b6';
const oldUser = 'Please leave the menu open.';
const latestUser = 'Please read the menu right now.';
const fixtureReply = 'The tea menu is open.';
const model = 'local-history-fixture';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const messageRows = bytes => bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line)).filter(row => typeof row.mes === 'string');

function assertWire(messages, enabled) {
    assert.ok(Array.isArray(messages) && messages.length > 0, 'no prompt messages arrived');
    const count = (mark, role) => messages.filter(row => (!role || row.role === role) && typeof row.content === 'string' && row.content.includes(mark)).length;
    assert.equal(count(descriptionMark, 'system'), 1, 'independent system marker missing from model request');
    if (enabled) {
        assert.equal(count(historyMark, 'assistant'), 1, 'previous assistant history missing or duplicated');
        assert.equal(count(oldUser, 'user'), 1, 'previous user history missing or duplicated');
        assert.equal(count(latestUser, 'user'), 1, 'new user turn missing or duplicated');
    } else {
        assert.equal(count(historyMark), 0, 'disabled history leaked prior assistant marker');
        assert.equal(count(oldUser), 0, 'disabled history leaked prior user marker');
        assert.equal(count(latestUser), 0, 'disabled history leaked current user marker');
    }
    return {system: count(descriptionMark), priorAssistant: count(historyMark), priorUser: count(oldUser), currentUser: count(latestUser)};
}

export async function checkPresetHistoryWire({page, origin, data, openList, boot, stop, setEndpoint, worldPair = null}) {
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const card = 'Tea Menu Ledger';
    const preset = 'Tea Ledger wire history';
    const presetPath = path.join(data, 'default-user', 'OpenAI Settings', preset + '.json');
    const directory = path.join(data, 'default-user', 'chats', card);
    const settingsPath = path.join(data, 'default-user', 'settings.json');
    const input = page.locator('#send_textarea');
    const displayed = page.locator('#chat .mes_text');
    const drawer = page.locator('#leftNavDrawerIcon');
    const presetSelector = page.locator('#settings_preset_openai');
    const toggle = page.locator('#completion_prompt_manager_list [data-pm-identifier="chatHistory"] .prompt-manager-toggle-action');
    const reports = [];
    const worldName = '苏宁茶谱 wire pair';
    const worldFile = path.join(data, 'default-user', 'worlds', worldName + '.json');
    const world = {before:'[EARLY_STEAM]', after:'[LATE_STEAM]', depth:'[CUP_WITHIN]', forbidden:'[NO_WINTER_CUP]'};
    const worldCaptures = [];
    const replyFor=(backend)=>worldPair ? fixtureReply+' '+(backend==='stock'?'Stock receipt.':'Go receipt.') : fixtureReply;
    let pairFixture;
    let originalSettings;
    let expected = null;
    const calls = [];
    let requestError;

    const peers = [];
    let endpoint, activePort, modelListings = 0;
    async function makeLocalPeer() {
        const peer = http.createServer(async (request, response) => {
            if (request.method === 'GET' && request.url === '/v1/models') {
                modelListings++;
                response.writeHead(200, {'Content-Type': 'application/json'});
                response.end(JSON.stringify({data: [{id: model, object: 'model'}]}));
                return;
            }
            if (request.method !== 'POST' || request.url !== '/v1/chat/completions' || !expected || calls.length !== reports.length
                || request.socket.localPort !== activePort) {
                requestError = new Error('Unexpected loopback request: ' + request.method + ' ' + request.url);
                response.writeHead(404).end();
                return;
            }
            try {
                const chunks = [];
                for await (const chunk of request) chunks.push(chunk);
                const body = JSON.parse(Buffer.concat(chunks));
                assert.equal(body.model, model);
                const checks = assertWire(body.messages, expected.enabled);
                const raw = Buffer.concat(chunks);
                if (worldPair) {
                    const snapshot = expected.starting;
                    assert.ok(snapshot, 'starting worldbook snapshot absent');
                    worldCaptures.push({subject: expected.backend, candidate: worldPair.candidate, upstream: worldPair.upstream,
                        collectorReceipt: digest(Buffer.concat([raw, Buffer.from(expected.backend + ':' + request.socket.localPort
                            + ':' + request.socket.remotePort + ':' + Date.now())])),
                        ingressPort: request.socket.localPort, method:request.method,requestPath:request.url, starting: snapshot, body: raw});

                }
                calls.push({checks, messages: body.messages, bodySHA256: digest(raw)});
                const reply = replyFor(expected.backend);
                if (body.stream) {
                    response.writeHead(200, {'Content-Type': 'text/event-stream'});
                    const frame = (delta, finish = null) => 'data: ' + JSON.stringify({id: 'history-fixture', object: 'chat.completion.chunk', created: 1, model, choices: [{index: 0, delta, finish_reason: finish}]}) + '\n\n';
                    response.end(': ' + ' '.repeat(2048) + '\n\n' + frame({role: 'assistant', content: reply}) + frame({}, 'stop') + 'data: [DONE]\n\n');
                } else {
                    response.writeHead(200, {'Content-Type': 'application/json'});
                    response.end(JSON.stringify({id: 'history-fixture', object: 'chat.completion', created: 1, model,
                        choices: [{index: 0, message: {role: 'assistant', content: reply}, finish_reason: 'stop'}]}));
                }
            } catch (error) {
                requestError = error;
                console.error('loopback history fixture:', error.message);
                response.writeHead(422).end();
            }
        });
        peer.listen(0, '127.0.0.1');
        await once(peer, 'listening');
        peers.push(peer);
        activePort=peer.address().port;
        endpoint='http://127.0.0.1:'+activePort+'/v1';
        setEndpoint(endpoint);
    }

    async function pick() {
        await openList();
        await page.locator('.character_select').filter({hasText: card}).click();
        await displayed.filter({hasText: historyMark}).waitFor();
        // Stock getChat() focuses the composer after rendering and CHAT_LOADED.
        // Don't let that deferred action interrupt the next drawer interaction.
        await page.locator('#send_textarea:focus').waitFor();
    }
    async function connect(phase) {
        const api = page.locator('#main_api');
        const source = page.locator('#chat_completion_source');
        const url = page.locator('#custom_api_url_text');
        const modelField = page.locator('#custom_model_id');
        const tab = page.locator('#API-status-top');
        if (!await api.isVisible()) await tab.click();
        if (await api.inputValue() !== 'openai') await api.selectOption('openai');
        if (await source.inputValue() !== 'custom') await source.selectOption('custom');
        if (await url.inputValue() !== endpoint) await url.fill(endpoint);
        if (await modelField.inputValue() !== model) await modelField.fill(model);
        await page.waitForFunction(async ({endpoint, model}) => {
            const [{main_api}, {oai_settings}] = await Promise.all([import('/script.js'), import('/scripts/openai.js')]);
            return main_api === 'openai' && oai_settings.chat_completion_source === 'custom'
                && oai_settings.custom_url === endpoint && oai_settings.custom_model === model && !oai_settings.reverse_proxy;
        }, {endpoint, model});
        const button = page.locator('#api_button_openai:not(.disabled)');
        // The API panel transitions its height and temporarily hides scrolling.
        // A visible button needn't yet be in its final pointer position.
        await page.waitForFunction(() => {
            const panel = document.querySelector('#rm_api_block.openDrawer');
            return panel && !panel.getAnimations().some(a => a.pending || a.playState === 'running');
        });
        await button.click({trial: true});
        const route = origin + '/api/backends/chat-completions/status';
        const matching = r => {
            if (r.url() !== route || r.method() !== 'POST') return false;
            try { return r.postDataJSON()?.custom_url === endpoint; }
            catch { return false; } // unrelated/malformed status payload is not evidence
        };
        const before = modelListings;
        let requests = 0, requestFailures = 0, otherEndpoints = 0;
        const started = r => { if (matching(r)) requests++; else if (r.url() === route) otherEndpoints++; };
        const failed = r => { if (matching(r)) requestFailures++; };
        page.on('request', started); page.on('requestfailed', failed);
        try {
            // Keep both outcomes: a response timeout must not hide an unactionable click.
            // A previous leg's status or a backend-only /models request is not a pass.
            const [response, click] = await Promise.allSettled([
                page.waitForResponse(r => matching(r.request())), button.click(),
            ]);
            if (click.status === 'rejected' || response.status === 'rejected') {
                const trace = {phase, click: click.status, response: response.status, requests,
                    requestFailures, otherEndpoints, loopbackModelListings: modelListings - before};
                throw new Error('Connect failed: ' + JSON.stringify(trace),
                    {cause: click.status === 'rejected' ? click.reason : response.reason});
            }
            assert.equal(response.value.status(), 200);
            assert.ok((await response.value.json()).data.some(entry => entry.id === model));
        } finally {
            page.off('request', started); page.off('requestfailed', failed);
        }
        await tab.click();
        await api.waitFor({state: 'hidden'});
    }
    async function createPreset() {
        await drawer.click();
        await presetSelector.waitFor();
        await page.locator('#new_oai_preset').click();
        const dialog = page.locator('dialog[open]').filter({hasText: 'Preset name:'});
        await dialog.locator('.popup-input').fill(preset);
        const [saved] = await Promise.all([
            page.waitForResponse(response => response.url() === origin + '/api/presets/save'
                && response.request().postDataJSON()?.name === preset),
            dialog.locator('.popup-button-ok').click(),
        ]);
        assert.equal(saved.status(), 200);
        await page.waitForFunction(name => document.querySelector('#settings_preset_openai')?.selectedOptions[0]?.textContent === name, preset);
        await drawer.click();
        await presetSelector.waitFor({state: 'hidden'});
        const body = await fs.readFile(presetPath);
        for (let retry = 0; retry < 100; retry++) {
            const settings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
            if (settings.oai_settings?.preset_settings_openai === preset) return body;
            await delay(100);
        }
        assert.fail('selected preset did not reach settings.json');
    }
    async function selectHistory(enabled) {
        if (!await toggle.isVisible()) await drawer.click();
        await toggle.waitFor();
        assert.equal(await presetSelector.locator('option:checked').textContent(), preset, 'the same named preset must be active');
        if ((await toggle.getAttribute('class')).includes('fa-toggle-on') !== enabled) await toggle.click();
        await page.waitForFunction(enabled => {
            const icon = document.querySelector('#completion_prompt_manager_list [data-pm-identifier="chatHistory"] .prompt-manager-toggle-action');
            return icon?.classList.contains(enabled ? 'fa-toggle-on' : 'fa-toggle-off');
        }, enabled);
        for (let retry = 0; retry < 100; retry++) {
            const settings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
            const order = settings.oai_settings?.prompt_order?.find(row => row.character_id === 100001)?.order;
            if (order?.find(row => row.identifier === 'chatHistory')?.enabled === enabled) break;
            if (retry === 99) assert.fail('selected chatHistory setting did not reach disk');
            await delay(100);
        }
        await drawer.click();
        await toggle.waitFor({state: 'hidden'});
    }
    async function getSaveFile() {
        for (let retry = 0; retry < 100; retry++) {
            const files = (await fs.readdir(directory).catch(error => {
                if (error.code === 'ENOENT') return [];
                throw error;
            })).filter(file => file.endsWith('.jsonl'));
            assert.ok(files.length <= 1, 'unexpected duplicate chat file');
            if (files.length === 1) {
                const file = path.join(directory, files[0]);
                const bytes = await fs.readFile(file);
                if (messageRows(bytes).some(row => row.mes === oldUser)) return {file, bytes};
            }
            await delay(100);
        }
        assert.fail('Initial history was not saved');
    }
    try {
        await makeLocalPeer();
        await boot('stock');
        await openList();
        await page.locator('#rm_button_create').click();
        await page.locator('#character_name_pole').fill(card);
        await page.locator('#description_textarea').fill(descriptionMark);
        await page.locator('#firstmessage_textarea').fill(historyMark);
        const [created] = await Promise.all([
            page.waitForResponse(response => response.url() === origin + '/api/characters/create'),
            page.locator('#create_button_label').click(),
        ]);
        assert.equal(created.status(), 200);
        await pick();
        await input.fill('/send ' + oldUser);
        await input.press('Enter');
        await displayed.filter({hasText: oldUser}).waitFor();
        const {file, bytes: baseline} = await getSaveFile();
        const older = messageRows(baseline);
        assert.deepEqual(older.map(row => row.mes), [historyMark, oldUser]);
        await connect('stock/setup');
        const presetBaseline = await createPreset();
        const entryDefaults = worldPair ? await page.evaluate(async()=>structuredClone((await import('/scripts/world-info.js')).newWorldInfoEntryTemplate)) : null;
        await stop();

        async function snapshotStarting() {
            const files={history:file,character:path.join(data,'default-user','characters',card+'.png'),
                worldbook:worldFile,preset:presetPath,settings:settingsPath};
            return Object.fromEntries(await Promise.all(Object.entries(files).map(async([k,v])=>[k,await fs.readFile(v)])));
        }
        if (worldPair) {
            const entry=(uid, key, content, position, extra={})=>({...entryDefaults,uid,key:[key],content,position,
                matchWholeWords:false,probability:100,useProbability:true,...extra});
            const entries={0:entry(0,'menu',world.after,1),1:entry(1,'nesting gone quiet',world.forbidden,0),
                2:entry(2,'menu',world.before,0),3:entry(3,'menu',world.depth,4,{depth:2,role:1})};
            await fs.writeFile(worldFile,JSON.stringify({entries},null,2)+'\n',{flag:'wx'});
            const settings=JSON.parse(await fs.readFile(settingsPath,'utf8'));
            assert.ok(settings.world_info_settings.world_info);
            settings.world_info_settings.world_info.globalSelect=[worldName];
            originalSettings=Buffer.from(JSON.stringify(settings,null,4));
            await fs.writeFile(settingsPath,originalSettings);
            const observed=await snapshotStarting();
            const startingSHA256=Object.fromEntries(Object.entries(observed).map(([k,v])=>[k,digest(v)]));
            // Observed on exact original 1.19.1 with this named preset and seeded
            // two-row history. The older user follows the inserted user-role
            // entry, then the latest user. Not inherited from the 1.19.0 fixture.
            pairFixture={upstream:worldPair.upstream,startingSHA256,requestedDepth:2,depthOffset:2,depthRole:'user',neighborRole:'user',
                markers:{...world,card:descriptionMark,user:latestUser,neighbor:oldUser}};
        }
        const legs=worldPair ? [['stock',true],['go',true]] : [['stock', true], ['stock', false], ['go', true], ['go', false]];
        for (const [backend, enabled] of legs) {
            const starting = worldPair ? await snapshotStarting() : undefined;
            const driveSteps=[];
            if (worldPair) await makeLocalPeer();
            await boot(backend);
            if (worldPair) driveSteps.push('exact-backend-ready');
            await pick();
            await displayed.filter({hasText: oldUser}).waitFor();
            if (worldPair) driveSteps.push('saved-chat-visible');
            await connect(backend + (enabled ? '/with-history' : '/without-history'));
            if (worldPair) driveSteps.push('local-model-connected');
            await selectHistory(enabled);
            assert.deepEqual(await fs.readFile(file), baseline, 'toggling history changed the saved chat');
            if (worldPair) {
                assert.deepEqual(await page.locator('#world_info option:checked').allTextContents(),[worldName]);
                driveSteps.push('worldbook-selected');
            }
            const reply=replyFor(backend);
            expected = {enabled, backend, starting};
            await input.fill(latestUser);
            const [generated] = await Promise.all([
                page.waitForResponse(response => response.url() === origin + '/api/backends/chat-completions/generate'),
                input.press('Enter'),
            ]);
            if (requestError) throw requestError;
            assert.equal(generated.status(), 200);
            const sent = calls.at(-1);
            assert.equal(calls.length, reports.length + 1, 'loopback saw an unexpected generation count');
            if (worldPair) {
                assert.equal(worldCaptures.length,reports.length+1);
                assert.equal(worldCaptures.at(-1).subject,backend);
                driveSteps.push('expected-model-post-recorded');
            }
            const rendered = displayed.filter({hasText: reply});
            await rendered.waitFor({timeout: 25000});
            assert.equal(await rendered.innerText(),reply);
            if (worldPair) driveSteps.push('subject-reply-rendered');
            // Rendering the reply does not imply the debounced save is on disk yet.
            for (let retry = 0; retry < 100; retry++) {
                if (messageRows(await fs.readFile(file)).at(-1)?.mes === reply) break;
                if (retry === 99) assert.fail('generated reply did not reach the shared chat file');
                await delay(100);
            }
            await stop();
            const final = messageRows(await fs.readFile(file));
            assert.deepEqual(final.slice(0, older.length), older, 'existing history rows changed during generation');
            assert.deepEqual(final.slice(older.length).map(row => row.mes), [latestUser, reply]);
            assert.deepEqual(await fs.readFile(presetPath), presetBaseline, 'toggling the active prompt changed the saved preset bytes');
            if (worldPair) {
                driveSteps.push('rows-preserved-and-backend-stopped');
                worldCaptures.at(-1).driveSteps=driveSteps;
                worldCaptures.at(-1).replySHA256=digest(reply);
            }
            reports.push({backend, enabled, ...sent.checks, bodySHA256: sent.bodySHA256, initialJSONL: digest(baseline)});
            expected = null;
            // Restore only the disposable synthetic chat while both backends are stopped.
            await fs.writeFile(file, baseline);
            if (worldPair) await fs.writeFile(settingsPath,originalSettings);
        }
        if (worldPair) {
            assert.equal(worldCaptures.length,2);
            assert.notEqual(worldCaptures[0].ingressPort,worldCaptures[1].ingressPort,'each leg must reach a distinct listener');
            const judge=(stock,go)=>compareWorldInfoOnSameHistory({candidate:worldPair.candidate,fixture:pairFixture,stock,go});
            const verdict=judge(...worldCaptures);
            assert.equal(verdict.match,true,'same-history worldbook POST bodies must match');
            const indexOf=(dto,mark)=>{
                const index=dto.messages.findIndex(m=>typeof m.content==='string'&&m.content.includes(mark));
                assert.ok(index>=0,'missing control marker');
                return index;
            };
            function alterOne(c,change) {
                const dto=JSON.parse(c.body);
                change(dto,indexOf(dto,world.depth));
                return {...c,body:Buffer.from(JSON.stringify(dto))};
            }
            const controls=[];
            function rejectBoth(label,change,error) {
                assert.throws(()=>judge(...worldCaptures.map(c=>alterOne(c,change))),error);
                controls.push(label);
            }
            rejectBoth('joint wrong role',(dto,i)=>{dto.messages[i].role='system';},/stock: atDepth role/);
            rejectBoth('move depth one position',(dto,i)=>{
                [dto.messages[i],dto.messages[i+1]]=[dto.messages[i+1],dto.messages[i]];
            },/stock: atDepth distance/);
            rejectBoth('swap before and after',dto=>{
                const first=indexOf(dto,world.before),last=indexOf(dto,world.after);
                [dto.messages[first],dto.messages[last]]=[dto.messages[last],dto.messages[first]];
            },/stock: incorrect worldbook order/);
            rejectBoth('drop depth',(dto,i)=>dto.messages.splice(i,1),/stock: atDepth must occur exactly once/);
            rejectBoth('move depth inside system block',(dto,i)=>{
                const lastSystem=dto.messages.findLastIndex(m=>m.role==='system');
                const [entry]=dto.messages.splice(i,1);
                dto.messages.splice(lastSystem,0,entry);
            },/stock: atDepth must follow the last system message/);
            rejectBoth('merge the distinct system slots',dto=>{
                const i=indexOf(dto,world.before),j=indexOf(dto,descriptionMark),k=indexOf(dto,world.after);
                assert.ok(i<j&&j<k);
                dto.messages[i].content=[i,j,k].map(x=>dto.messages[x].content).join('\n');
                dto.messages.splice(k,1);dto.messages.splice(j,1);
            },/stock: before and after must occupy different messages/);
            const changed=judge(worldCaptures[0],alterOne(worldCaptures[1],dto=>{dto.worldWireControl='different';}));
            assert.equal(changed.semanticEqual,false);
            assert.equal(changed.bodyEqual,false);
            assert.equal(changed.match,false);
            controls.push('one subject changes non-message request bytes');
            // This belongs only to the synthetic same-history fixture. Keep its
            // actual loopback POST bytes so the active gate can independently
            // recompute the complete wire digests instead of trusting a verdict.
            const wireBodiesBase64=worldCaptures.map(({subject,body})=>({subject,body:body.toString('base64')}));
            return {reports,verdict,startingSHA256:pairFixture.startingSHA256,distinctCollectors:true,wireBodiesBase64,
                driveReceipts:worldCaptures.map(({subject,collectorReceipt,method,requestPath,replySHA256,driveSteps})=>
                    ({subject,collectorReceipt,method,requestPath,replySHA256,driveSteps})),
                requestedDepth:pairFixture.requestedDepth,depthOffset:pairFixture.depthOffset,controlsRejected:controls};
        }
        assert.throws(() => assertWire(calls[0].messages, false), /disabled history leaked prior assistant marker/);
        assert.throws(() => assertWire(calls[1].messages, true), /previous assistant history missing/);
        assert.deepEqual(reports.slice(0, 2).map(({backend, ...x}) => x),
            reports.slice(2).map(({backend, ...x}) => x), 'stock and Go must send byte-identical model requests for each toggle state');
        assert.notEqual(reports[0].bodySHA256, reports[1].bodySHA256, 'the two history states must send different requests');
        return {reports, presetSHA256: digest(presetBaseline),
            control: 'the ordinary captures are rejected under the opposite history expectation'};
    } finally {
        await Promise.all(peers.map(peer=>{
            peer.closeAllConnections();
            return new Promise(resolve=>peer.close(resolve));
        }));
    }
}
