// Record the stock generic, non-streaming /generate handler over one synthetic
// numeric loopback HTTP peer. No full application, proxy, redirect, or credential.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
const [source,out]=process.argv.slice(2);
if(!source||!out||process.argv.length!==4)throw Error('usage: node record-loopback-json-completion.mjs UPSTREAM OUTPUT');
const root=path.resolve(source);
const git=(...a)=>execFileSync('git',['-C',root,...a],{encoding:'utf8'}).trim();
const version=JSON.parse(readFileSync(path.join(root,'package.json'))).version,commit=git('rev-parse','HEAD');
assert.equal(commit,{'1.19.0':'06bde939fb1e9c4c8d8641d810f0a916b5bce127','1.19.1':'82b64a45c34facbc98ff4b9f33c067d3ccab6a17'}[version]);assert.equal(git('status','--porcelain','--untracked-files=no'),'');
const host='127.0.0.1', connect=net.Socket.prototype.connect;
let port=null,denied=0;
net.Socket.prototype.connect=function(...args){
    const opts=Array.isArray(args[0])?args[0][0]:args[0];
    if(!port||opts?.host!==host||Number(opts.port)!==port||opts.path){denied++;throw Error('non-fixture socket refused');}
    return connect.apply(this,args);
};
globalThis.fetch=()=>{denied++;throw Error('unexpected global fetch');};
syncBuiltinESMExports();
const tmp=mkdtempSync(path.join(os.tmpdir(),'json-completions-'));
const load=file=>import(pathToFileURL(path.join(root,file)));
const util=await load('src/util.js');util.setConfigFilePath(path.join(root,'default/config.yaml'));
const {router}=await load('src/endpoints/backends/text-completions.js');
const handler=router.stack.find(l=>l.route?.path==='/generate'&&l.route.methods.post).route.stack[0].handle;
const input={api_type:'generic',model:'fixture-model',prompt:'茶 café',max_tokens:8,stream:false,stop:['A','B','C','D','E']};
const reply=JSON.stringify({id:'completion-1',choices:[{text:' 茶',index:0,finish_reason:'stop'}]});
const cases=[];let current,seen;
const server=http.createServer(async(req,res)=>{
    const parts=[];for await(const p of req)parts.push(p);
    assert.equal(seen,null);seen={method:req.method,path:req.url,contentType:req.headers['content-type'],body:Buffer.concat(parts).toString('utf8')};
    assert.equal(req.headers.authorization,undefined);
    res.setHeader('Content-Type','application/json');
    if(current==='busy') {res.writeHead(429);res.end('{"error":"busy"}');}
    else if(current==='gzip'){res.setHeader('Content-Encoding','gzip');res.end(gzipSync(reply));}
    else res.end(reply);
});
const deadline=setTimeout(()=>{console.error('local peer timed out');process.exit(1);},10000);deadline.unref();
try {
    server.listen(0,host);await once(server,'listening');assert.equal(server.address().address,host);port=server.address().port;
    for(const name of ['plain','gzip','busy']){
        current=name;seen=null;let result;
        await handler({body:{...input,api_server:`http://${host}:${port}/v1`},socket:new EventEmitter(),user:{directories:{root:tmp}}},{headersSent:false,send:v=>{result=v;}});
        assert.deepEqual(result,name==='busy'?{error:true,status:429,response:'{"error":"busy"}'}:JSON.parse(reply));
        assert.equal(seen.method,'POST');assert.equal(seen.path,'/v1/completions');
        cases.push({name,provider:seen,reply:result});
    }
    assert.equal(denied,0);
    writeFileSync(out,JSON.stringify({baseline:{version,commit},input,peerSuccessJSON:reply,cases},null,2)+'\n');
}finally{clearTimeout(deadline);server.closeAllConnections();server.close();rmSync(tmp,{recursive:true,force:true});}
