import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import http from 'node:http';
import {waitForExtensionLogin} from '../../tools/lib/extension-discovery-readiness.mjs';

test('requires the real probe’s login status and HTML, distinguishes signal, exit and time limit',async t=>{
    let status=200, type='application/json';
    const server=http.createServer((req,res)=>{assert.equal(req.url,'/login?noauto=1');res.writeHead(status,{'content-type':type});res.end('PRIVATE_BODY');});
    server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    async function run(script,timeoutMs){
        const child=spawn(process.execPath,['-e',script],{stdio:'ignore'});
        try {return await waitForExtensionLogin({child,origin:'http://127.0.0.1:'+server.address().port,sawWebpackStart:()=>true,timeoutMs,pollMs:5});}
        finally{if(child.exitCode===null && child.signalCode===null){const done=once(child,'exit');child.kill();await done;}}
    }
    const alive='setInterval(()=>{},1000)';
    for(const [script,code,reason] of [[alive,200,'deadline'],[alive,503,'deadline'],['process.exit(7)',503,'child-exited'],...(process.platform==='win32'?[]:[["process.kill(process.pid,'SIGTERM')",503,'child-signalled']])]){
        status=code; await assert.rejects(run(script,reason==='deadline'?400:5000),e=>{
            const d=JSON.parse(e.message.slice(e.message.indexOf('{')));
            return d.reason===reason && d.sawWebpackStart && !e.message.includes('PRIVATE_BODY') &&
                (reason!=='deadline'||d.lastStatus===code) && (reason!=='child-exited'||d.exitCode===7) &&
                (reason!=='child-signalled'||d.signal==='SIGTERM');
        });
    }
    status=200;type='text/html; charset=utf-8';await run(alive,5000);
});
