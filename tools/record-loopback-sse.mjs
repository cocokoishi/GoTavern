// Ordinary SSE relay observation. Exercises the stock forwardFetchResponse utility,
// not the whole application/authentication stack. No permitted socket except
// connections to the two numeric loopback listeners created by this process.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [source,output]=process.argv.slice(2);
if(!source||!output||process.argv.length!==4) throw Error('usage: node record-loopback-sse.mjs UPSTREAM OUTPUT');
const root=path.resolve(source), git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
const version=JSON.parse(readFileSync(path.join(root,'package.json'))).version;
const commit=git('rev-parse','HEAD');
assert.equal(commit,{'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'}[version]);
assert.equal(git('status','--porcelain','--untracked-files=no'),'');
const host='127.0.0.1', ports=new Set(), connect=net.Socket.prototype.connect;
let denied=0;
net.Socket.prototype.connect=function(...args){
    const opts=Array.isArray(args[0])?args[0][0]:args[0];
    if(opts?.host!==host||!ports.has(Number(opts.port))||opts.path){denied++;throw Error('non-fixture connection refused');}
    return connect.apply(this,args);
};
globalThis.fetch=()=>{denied++;throw Error('fetch disabled');};
syncBuiltinESMExports();
const {forwardFetchResponse}=await import(pathToFileURL(path.join(root,'src/util.js')));
const first='data: {"text":"猫"}\n\n', tail='data: {"text":"tea"}\n\ndata: [DONE]\n\n';
// Refuse to hang forever on a stock regression that never closes the provider.
const deadline=setTimeout(()=>{console.error('local SSE peer did not finish');process.exit(1);},10000);
deadline.unref();
const cases=[];
for(const stop of [false,true]){
    const release=Promise.withResolvers(), disconnected=Promise.withResolvers();
    const listen=async(s)=>{s.listen(0,host);await once(s,'listening');assert.equal(s.address().address,host);ports.add(s.address().port);return s.address().port;};
    const get=port=>http.get({host,port,path:'/',agent:false});
    const upstream=http.createServer(async(req,res)=>{
        res.on('close',()=>disconnected.resolve());
        res.writeHead(200,{'Content-Type':'text/event-stream'});
        // The ordinary UTF-8 event is fragmented across provider writes, including
        // a split inside the codepoint. The consumer judges event bytes, not packets.
        const data=Buffer.from(first), cut=data.indexOf(Buffer.from('猫'))+1;
        res.write(data.subarray(0,cut));res.write(data.subarray(cut));
        await release.promise;if(!stop)res.end(tail);
    });
    const upstreamPort=await listen(upstream);
    const relay=http.createServer(async(req,res)=>{
        const [body]=await once(get(upstreamPort),'response');
        await forwardFetchResponse({status:body.statusCode,statusText:body.statusMessage,ok:true,body},res);
    });
    const relayPort=await listen(relay);
    try{
        const [res]=await once(get(relayPort),'response');
        const chunks=[];
        for await(const chunk of res){
            chunks.push(chunk);
            if(Buffer.concat(chunks).length>=Buffer.byteLength(first)){
                if(stop){res.destroy();break;}
                release.resolve();
            }
        }
        await disconnected.promise;
        const bytes=Buffer.concat(chunks).toString('utf8');
        assert.equal(bytes,first+(stop?'':tail));
        cases.push({name:stop?'user-stop':'clean-end',status:res.statusCode,bytes,providerClosed:true});
    } finally {
        release.resolve();upstream.closeAllConnections();relay.closeAllConnections();upstream.close();relay.close();
    }
}
clearTimeout(deadline);
assert.equal(denied,0);
writeFileSync(output,JSON.stringify({baseline:{version,commit},scope:'stock forwardFetchResponse over synthetic loopback HTTP',first,tail,cases},null,2)+'\n');
