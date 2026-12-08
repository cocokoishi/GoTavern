// Capture only the historic custom-404 fixture contract, using stock configuration and actual disk input.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const pins = new Map([
    ['1.19.0', ['06bde939fb1e9c4c8d8641d810f0a916b5bce127','5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888','sillytavern-1.19.0-custom-404.json']],
    ['1.19.1', ['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877','1.19.1/custom-404.json']],
]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export async function recordCustom404(checkout, output, version) {
    assert(pins.has(version));
    const [commit, lock, fixture] = pins.get(version);
    const src = await realpath(checkout), out = await realpath(output);
    const git = (...args) => execFileSync('git', args, {cwd:src,encoding:'utf8'}).trim();
    assert.equal(git('rev-parse','HEAD'), commit);
    assert.equal(git('branch','--show-current'), 'release');
    assert.equal(git('status','--porcelain','--untracked-files=no'), '');
    assert.equal(JSON.parse(await readFile(path.join(src,'package.json'))).version, version);
    assert.equal(hash(await readFile(path.join(src,'package-lock.json'))), lock);
    assert.equal(await realpath(path.join(src,'node_modules')), path.join(src,'node_modules'));
    assert.deepEqual(await readdir(out), [], 'output root must be empty');
    const content='<!doctype html><html><body>Custom 404 from pinned probe.</body></html>\n';
    const tmp = await mkdtemp(path.join(os.tmpdir(),'gotavern-custom404-'));
    let child, closed;
    try {
        const data=path.join(tmp,'data'), page=path.join(data,'_errors/url-not-found.html');
        await mkdir(path.dirname(page),{recursive:true}); await writeFile(page,content);
        const socket=net.createServer(); socket.listen(0,'127.0.0.1'); await once(socket,'listening');
        const port=socket.address().port; await new Promise(resolve=>socket.close(resolve));
        child=spawn(process.execPath,['server.js','--configPath',path.join(tmp,'config.yaml'),'--dataRoot',data,'--listenAddressIPv4','127.0.0.1','--enableIPv4','true','--enableIPv6','false','--listen','false','--port',String(port),'--browserLaunchEnabled','false','--heartbeatInterval','0'],{cwd:src,stdio:'ignore',env:{...process.env,NODE_ENV:'test'}});
        closed=once(child,'exit');
        let response;
        for(let i=0;i<360;i++) {
            assert.equal(child.exitCode,null,'stock server exited before observation');
            try { response=await fetch('http://127.0.0.1:'+port+'/__gotavern_missing_route__',{redirect:'error',signal:AbortSignal.timeout(10000)}); break; }
            catch(error) { if(error.cause?.code!=='ECONNREFUSED') throw error; await delay(500); }
        }
        assert.equal(response?.status,404);
        const bytes=Buffer.from(await response.arrayBuffer()); assert.equal(bytes.toString(),content);
        assert.equal(await readFile(page,'utf8'),content);
        const headers=Object.fromEntries([...response.headers].filter(([k])=>!['connection','date','keep-alive','x-response-time'].includes(k)).sort(([a],[b])=>a.localeCompare(b)));
        const record={schemaVersion:1,baseline:{version,commit},probe:'pinned server startup preserves and serves a data-root custom 404 page',
            source:'src/users.js: migratePublicOverrides; src/endpoints/content-manager.js: seedContent; src/server-main.js: apply404Middleware',
            inputs:{content},response:{headers,status:response.status,contentType:response.headers.get('content-type'),contentLength:response.headers.get('content-length'),bytes:bytes.length,sha256:hash(bytes),body:bytes.toString('utf8')}};
        const file=path.join(out,'tests/oracle',fixture);
        await mkdir(path.dirname(file),{recursive:true}); await writeFile(file,JSON.stringify(record,null,2)+'\n',{flag:'wx'});
    } finally {
        if(child && child.exitCode===null && child.signalCode===null) {
            child.kill(); const timer=setTimeout(()=>child.kill('SIGKILL'),5000); timer.unref();
            try { await closed; } finally { clearTimeout(timer); }
        }
        await rm(tmp,{recursive:true,force:true});
    }
}
