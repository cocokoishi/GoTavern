// Readiness for a real stock child; no result is recorded without a successful response.
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';

// Report only fixed labels, never arbitrary stdout/stderr (paths, cookies or URLs).
function startupTail(raw) {
    const labels=[];
    for(const line of String(raw).slice(-5000).split(/\r?\n/)){
        for(const [pattern,label] of [[/webpack/i,'webpack'],[/compiled successfully/i,'compiled'],[/listen(?:ing)? on/i,'listening'],[/out of memory|heap limit/i,'memory pressure'],[/error/i,'error'],[/warn/i,'warning']]){
            if(pattern.test(line))labels.push(label);
        }
    }
    return 'startup markers: '+(labels.slice(-8).join(', ')||'none');
}

export async function awaitStockCsrf({child,origin,tail,timeoutMs=360000,pollMs=100}){
    const started=performance.now();
    let attempts=0,last='not attempted',lastHttpStatus=null,spawnError;
    const onError=error=>{spawnError=error;};
    child.on('error',onError);
    try {
        while(!spawnError && child.exitCode===null && child.signalCode===null){
            const remaining=timeoutMs-(performance.now()-started);
            if(remaining<=0)break;
            attempts++;
            try {
                const res=await fetch(origin+'/csrf-token',{redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.ceil(Math.min(3000,remaining))))});
                lastHttpStatus=res.status;
                if(res.ok)return res;
                last='HTTP '+res.status;
                await res.body?.cancel();
            } catch(error){
                last=String(error.cause?.code ?? error.code ?? error.name);
            }
            await delay(Math.min(pollMs,Math.max(0,timeoutMs-(performance.now()-started))));
        }
        const reason=spawnError?'spawn-error':child.exitCode!==null?'child-exited':child.signalCode!==null?'child-signalled':'deadline';
        throw Error('stock never served /csrf-token: '+JSON.stringify({reason,exitCode:child.exitCode,signal:child.signalCode,spawnError:spawnError?.code??null,elapsedMs:Math.round(performance.now()-started),timeoutMs,attempts,last,lastHttpStatus})+'\n'+startupTail(tail()));
    } finally {child.off('error',onError);}
}
