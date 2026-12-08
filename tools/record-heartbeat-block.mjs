// Source-block observation only, NOT full server startup or HTTP. No provider or network.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
const [stock, output] = process.argv.slice(2);
const git = (...args) => execFileSync('git', ['-C', stock, ...args], {encoding:'utf8'}).trimEnd();
const commit = git('rev-parse','HEAD');
const version = ({'06bde939fb1e9c4c8d8641d810f0a916b5bce127':'1.19.0','82b64a45c34facbc98ff4b9f33c067d3ccab6a17':'1.19.1'})[commit];
assert.ok(version);
assert.equal(JSON.parse(git('show',commit+':package.json')).version,version);
const source = git('show',commit+':src/server-main.js');
const begin = '    if (cliArgs.heartbeatInterval > 0) {';
const stop = "\n    setWindowTitle('SillyTavern WebServer');";
assert.equal(source.split(begin).length,2);
const end = source.indexOf(stop,source.indexOf(begin));
assert.ok(end>source.indexOf(begin));
const block = source.slice(source.indexOf(begin),end).trimEnd();
const sha256 = createHash('sha256').update(block).digest('hex');
const observations = {};
for (const interval of [0,0.05]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(),'heartbeat-block-'));
    const file = path.join(root,'heartbeat.json');
    const timers = [];
    try {
        vm.runInNewContext(block,{cliArgs:{heartbeatInterval:interval},DATA_ROOT:root,path,fs,console:{log(){},error:console.error},color:{green:s=>s},setInterval(fn,ms){const t=setInterval(fn,ms);timers.push(t);return t;}});
        if (!interval) {
            observations.zero = {filePresent:fs.existsSync(file), timers:timers.length};
            assert.deepEqual(observations.zero,{filePresent:false,timers:0});
        } else {
            const first=JSON.parse(fs.readFileSync(file));
            const deadline=Date.now()+5000;
            let current=first;
            while(current.timestamp<=first.timestamp && Date.now()<deadline){await delay(5);current=JSON.parse(fs.readFileSync(file));}
            assert.ok(current.timestamp>first.timestamp);
            observations.enabled = {created:fs.existsSync(file),keys:Object.keys(first),integerTimestamp:Number.isSafeInteger(first.timestamp),advanced:current.timestamp>first.timestamp,unreferencedTimer:timers.length===1 && !timers[0].hasRef()};
            assert.deepEqual(observations.enabled,{created:true,keys:['timestamp'],integerTimestamp:true,advanced:true,unreferencedTimer:true});
        }
    } finally {timers.forEach(clearInterval);fs.rmSync(root,{recursive:true,force:true});}
}
fs.mkdirSync(path.dirname(output),{recursive:true});
fs.writeFileSync(output,JSON.stringify({baseline:{version,commit},scope:'unmodified postSetupTasks heartbeat branch only; no full server or shutdown',sha256,observations},null,2)+'\n');
