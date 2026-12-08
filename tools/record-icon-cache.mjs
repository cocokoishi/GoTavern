// Observe switching between two real launcher icon sizes. No application startup or browser.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {promises as fs} from 'node:fs';
import http from 'node:http';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';

const [src,out]=process.argv.slice(2);
const git=(...args)=>execFileSync('git',['-C',src,...args],{encoding:'utf8'}).trim();
const commit=git('rev-parse','HEAD');
const version=({'06bde939fb1e9c4c8d8641d810f0a916b5bce127':'1.19.0','82b64a45c34facbc98ff4b9f33c067d3ccab6a17':'1.19.1'})[commit];
assert.ok(version); assert.equal(git('status','--porcelain','--untracked-files=no'),'');
const require=createRequire(path.resolve(src,'package.json'));
assert.equal(require('./package.json').version,version);
const hash=b=>createHash('sha256').update(b).digest('hex');
const files=['apple-icon-192x192.png','apple-icon-512x512.png'];
const seconds=1700000000, temp=await fs.mkdtemp(path.join(os.tmpdir(),'icon-cache-'));
const bytes={}, records=[];
let server;
try {
    await fs.mkdir(path.join(temp,'img'));
    for (const name of files) {
        const file=path.join(temp,'img',name);
        bytes[name]=await fs.readFile(path.join(src,'public','img',name));
        await fs.writeFile(file,bytes[name]);await fs.utimes(file,seconds,seconds);
    }
    const express=require('express'),app=express();app.use(express.static(temp));
    server=http.createServer(app);server.listen(0,'127.0.0.1');await once(server,'listening');
    async function observe(name,method,file,headers,want){
        const req=http.request({hostname:'127.0.0.1',port:server.address().port,path:'/img/'+file,method,headers});
        const result=once(req,'response');req.setTimeout(5000,()=>req.destroy(new Error('icon response timeout')));req.end();
        const [res]=await result; const chunks=[];for await(const chunk of res)chunks.push(chunk);
        const body=Buffer.concat(chunks);assert.equal(res.statusCode,want,name);
        assert.deepEqual(body,method==='HEAD'||want===304 ? Buffer.alloc(0):bytes[file]);
        const metadata={};
        for(const k of ['etag','last-modified','cache-control','content-type','content-length','accept-ranges'])if(k in res.headers)metadata[k]=res.headers[k];
        records.push({name,method,file,headers,status:res.statusCode,sha256:hash(body),metadata});
        return metadata.etag;
    }
    const [a,b]=files, etagA=await observe('small-first','GET',a,{},200), etagB=await observe('large-first','GET',b,{},200);
    assert.ok(etagA&&etagB&&etagA!==etagB);
    await observe('small-tag-large-get','GET',b,{'If-None-Match':etagA},200);
    await observe('large-tag-small-head','HEAD',a,{'If-None-Match':etagB},200);
    await observe('second-candidate-current','GET',b,{'If-None-Match':etagA+', '+etagB},304);
    await observe('first-candidate-current-head','HEAD',a,{'If-None-Match':etagA+', '+etagB},304);
    await observe('strong-spelling-matches-weak','HEAD',b,{'If-None-Match':etagB.replace(/^W\//,'')},304);
    await observe('ordinary-reload-ignores-current-tag','GET',a,{'If-None-Match':etagA,'Cache-Control':'no-cache'},200);
    await fs.mkdir(path.dirname(out),{recursive:true});
    await fs.writeFile(out,JSON.stringify({version,commit,seconds,records},null,2)+'\n',{flag:'wx'});
} finally {
    if(server?.listening)await new Promise(resolve=>server.close(resolve));
    await fs.rm(temp,{recursive:true,force:true});
}
