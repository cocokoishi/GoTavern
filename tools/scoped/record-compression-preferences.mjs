// Only stock Express and its lockfile-pinned compression middleware; no provider/server routes.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {existsSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import http from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const [sourceArg,output,version]=process.argv.slice(2);
const sourceRoot=realpathSync(sourceArg),destination=path.resolve(output);
const pins={'1.19.0':['06bde939fb1e9c4c8d8641d810f0a916b5bce127','5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888'],'1.19.1':['82b64a45c34facbc98ff4b9f33c067d3ccab6a17','a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877']};
assert.ok(Object.hasOwn(pins,version));assert.ok(!existsSync(destination), 'capture output already exists');
const git=(...args)=>execFileSync('git',args,{cwd:sourceRoot,encoding:'utf8'}).trim();
assert.equal(git('rev-parse','HEAD'),pins[version][0]);assert.equal(git('status','--porcelain','--untracked-files=no'),'');
assert.equal(JSON.parse(readFileSync(path.join(sourceRoot,'package.json'))).version,version);
assert.equal(sha256(readFileSync(path.join(sourceRoot,'package-lock.json'))),pins[version][1]);
assert.equal(realpathSync(path.join(sourceRoot,'node_modules')),path.join(sourceRoot,'node_modules'));
const req=createRequire(path.join(sourceRoot,'package.json')),express=req('express'),compression=req('compression');
const app=express();app.use(compression());
const sizes=[1023,1024,1025];for(const size of sizes)app.get('/'+size,(_req,res)=>res.type('text/plain').send('x'.repeat(size)));
const server=app.listen(0,'127.0.0.1');await once(server,'listening');
try{
    const cases=[];
    const headers=['gzip','gzip;q=0.3, deflate;q=0.9','gzip;q=0.2, identity;q=1','deflate;q=0.4, gzip;q=0.8','deflate, gzip','identity;q=1, deflate;q=1','deflate;q=1, identity;q=1','gzip;q=0, deflate;q=1','identity','deflate;q=0.2','gzip;q=0.2','deflate;q=0, gzip;q=0'];
    for(const size of sizes)for(const accept of headers){
        const r=await new Promise((resolve,reject)=>http.get({hostname:'127.0.0.1',port:server.address().port,path:'/'+size,headers:{'Accept-Encoding':accept}},resolve).on('error',reject));
        const chunks=[];for await(const chunk of r)chunks.push(chunk);
        const wire=Buffer.concat(chunks),enc=r.headers['content-encoding']??'identity';
        const body=enc==='gzip'?zlib.gunzipSync(wire):enc==='deflate'?zlib.inflateSync(wire):wire;
        assert.equal(r.statusCode,200);assert.equal(body.toString(),'x'.repeat(size));
        cases.push({size,accept,encoding:enc,vary:r.headers.vary,length:r.headers['content-length']??null,sha256:sha256(body)});
    }
    writeFileSync(destination,JSON.stringify({baseline:{version,commit:pins[version][0]},cases},null,2)+'\n',{flag:'wx'});
}finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
