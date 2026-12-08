// Actual stock middleware order, only synthetic local files. No full server startup or browser.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {promises as fs} from 'node:fs';
import http from 'node:http';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const [source,out]=process.argv.slice(2);
const src=path.resolve(source);
const commit=execFileSync('git',['-C',src,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const version=({'06bde939fb1e9c4c8d8641d810f0a916b5bce127':'1.19.0','82b64a45c34facbc98ff4b9f33c067d3ccab6a17':'1.19.1'})[commit]; assert.ok(version);
assert.equal(execFileSync('git',['-C',src,'status','--porcelain','--untracked-files=no'],{encoding:'utf8'}).trim(),'');
const req=createRequire(path.join(src,'package.json'));
assert.equal(req('./package.json').version,version);
const {userCssMiddleware}=await import(pathToFileURL(path.join(src,'src/middleware/userCss.js')));
const express=req('express'), app=express(), temp=await fs.mkdtemp(path.join(os.tmpdir(),'css-overlay-'));
globalThis.DATA_ROOT=path.join(temp,'data');
const publicRoot=path.join(temp,'public'), sources={public:'body { color: navy; }\n',override:'body { color: darkorange; }\n'}, seconds=1700000000;
const records=[];
let server;
try{
    const pub=path.join(publicRoot,'css','user.css'), override=path.join(globalThis.DATA_ROOT,'_css','user.css');
    for(const [file,body] of [[pub,sources.public],[override,sources.override]]){
        await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,body);await fs.utimes(file,seconds,seconds);
    }
    app.use(userCssMiddleware);app.use(express.static(publicRoot));
    server=http.createServer(app);server.listen(0,'127.0.0.1');await once(server,'listening');
    async function observe(name,method,tag,want,body){
        const request=http.request({hostname:'127.0.0.1',port:server.address().port,path:'/css/user.css',method,headers:tag?{'If-None-Match':tag}:{}});
        const pending=once(request,'response');request.setTimeout(5000,()=>request.destroy(Error('local timeout')));request.end();
        const [r]=await pending;const chunks=[];for await(const c of r)chunks.push(c);
        const text=Buffer.concat(chunks).toString();assert.equal(r.statusCode,want,name);assert.equal(text,body,name);
        const metadata={};for(const k of ['etag','last-modified','content-length','content-type','cache-control'])if(k in r.headers)metadata[k]=r.headers[k];
        records.push({name,method,tag,status:r.statusCode,body:text,metadata});return metadata.etag;
    }
    const a=await observe('get-prefers-override','GET',null,200,sources.override);
    const b=await observe('head-selects-public','HEAD',null,200,'');assert.ok(a && b && a!==b);
    await observe('override-tag-on-head','HEAD',a,200,'');
    await observe('public-tag-on-get','GET',b,200,sources.override);
    await observe('override-tag-on-get','GET',a,304,'');
    await observe('public-tag-on-head','HEAD',b,304,'');
    await fs.unlink(override);
    await observe('removed-override-tag-on-get','GET',a,200,sources.public);
    await observe('public-tag-after-removal','GET',b,304,'');
    await fs.mkdir(path.dirname(out),{recursive:true});await fs.writeFile(out,JSON.stringify({version,commit,sources,seconds,records},null,2)+'\n',{flag:'wx'});
}finally{if(server?.listening)await new Promise(r=>server.close(r));await fs.rm(temp,{recursive:true,force:true});}
