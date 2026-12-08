import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import http from 'node:http';
import {awaitStockCsrf} from '../../tools/lib/stock-csrf-readiness.mjs';

test('preserves successful response and distinguishes refused readiness outcomes',async t=>{
    let responseStatus=503;
    const server=http.createServer((_req,res)=>{res.writeHead(responseStatus);res.end('{"token":"ordinary"}');});
    server.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const origin='http://127.0.0.1:'+server.address().port;
    async function run(script,timeoutMs){
        const child=spawn(process.execPath,['-e',script],{stdio:'ignore'});
        try{return await awaitStockCsrf({child,origin,tail:()=> 'webpack WARNING sample-private-path token=synthetic',timeoutMs,pollMs:5});}
        finally{if(child.exitCode===null && child.signalCode===null){const gone=once(child,'exit');child.kill();await gone;}}
    }
    for(const [script,reason,key,value] of [
        ['process.exit(7)','child-exited','exitCode',7],
        ...(process.platform==='win32'?[]:[["process.kill(process.pid,'SIGTERM')",'child-signalled','signal','SIGTERM']]),
        ['setInterval(()=>{},1000)','deadline','lastHttpStatus',503],
    ]){
        await assert.rejects(run(script,reason==='deadline'?300:5000),e=>{
            const [head,tail]=e.message.split('\n');
            const detail=JSON.parse(head.slice(head.indexOf('{')));
            return detail.reason===reason && detail[key]===value && detail.attempts>0 && tail==='startup markers: webpack, warning' && !e.message.includes('sample-private-path') && !e.message.includes('token=');
        });
    }
    const missing=spawn(new URL('./definitely-not-a-stock-executable',import.meta.url).pathname,[],{stdio:'ignore'});
    await assert.rejects(awaitStockCsrf({child:missing,origin,tail:()=>'',timeoutMs:5000,pollMs:5}),e=>{
        const head=e.message.split('\n')[0], detail=JSON.parse(head.slice(head.indexOf('{')));
        return detail.reason==='spawn-error' && detail.spawnError==='ENOENT';
    });
    responseStatus=200;
    assert.deepEqual(await (await run('setInterval(()=>{},1000)',5000)).json(),{token:'ordinary'});
});
