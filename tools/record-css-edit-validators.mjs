// Full stock server: validate cache reuse and ordinary same-size CSS edits.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promises as fs } from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { awaitStockCsrf } from './lib/stock-csrf-readiness.mjs';
const [source, outFile, expected] = process.argv.slice(2);
const pin = execFileSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const version = ({'06bde939fb1e9c4c8d8641d810f0a916b5bce127':'1.19.0','82b64a45c34facbc98ff4b9f33c067d3ccab6a17':'1.19.1'})[pin];
assert.ok(version); assert.equal(version,expected);
const output=path.resolve(outFile);
assert.equal(JSON.parse(await fs.readFile(path.join(source,'package.json'))).version,version);
assert.equal(await fs.realpath(path.join(source,'node_modules')),path.join(await fs.realpath(source),'node_modules'));
execFileSync('git',['-C',source,'diff','--quiet','HEAD','--']);
const locks={'1.19.0':'5ee4095a82d2b326e30290480b33529553cba60d2f418bc086ed3c08d874d888','1.19.1':'a295d25687263c7807018119333eeb93d22c531f998a753a76f8613b09af1877'};
assert.equal(createHash('sha256').update(await fs.readFile(path.join(source,'package-lock.json'))).digest('hex'),locks[version]);
const temp = await fs.mkdtemp(path.join(os.tmpdir(),'usercss-stat-'));
let child;
try {
    const listener=net.createServer();
    listener.listen(0,'127.0.0.1'); await once(listener,'listening');
    const port=listener.address().port;
    await new Promise(resolve=>listener.close(resolve));
    const data=path.join(temp,'data'), config=path.join(temp,'config.yaml');
    await fs.writeFile(config,'enableUserAccounts: false\nskipContentCheck: true\n');
    child=spawn(process.execPath,['server.js','--configPath',config,'--dataRoot',data,'--listen','false','--listenAddressIPv4','127.0.0.1','--enableIPv4','true','--enableIPv6','false','--port',String(port),'--browserLaunchEnabled','false','--heartbeatInterval','0'],{cwd:source,stdio:['ignore','pipe','pipe']});
    let log=''; for (const stream of [child.stdout,child.stderr]) stream.on('data',b=>{log=(log+b).slice(-5000);});
    const origin='http://127.0.0.1:'+port;
    await awaitStockCsrf({child,origin,tail:()=>log});
    const response=async(conditional)=>{
        const headers={'Accept-Encoding':'identity'};
        Object.assign(headers,conditional);
        // Node fetch rewrites conditional requests with no-cache. Core HTTP
        // preserves the ordinary browser validator request literally.
        return new Promise((resolve,reject)=>{
            const req=http.request(origin+'/css/user.css',{method:'GET',headers},r=>{
                const chunks=[];r.on('data',b=>chunks.push(b));r.on('error',reject);
                r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,body:Buffer.concat(chunks)}));
            });
            req.setTimeout(10000,()=>req.destroy(Error('timeout')));req.on('error',reject);req.end();
        });
    };
    const file=path.join(data,'_css','user.css');
    await fs.mkdir(path.dirname(file),{recursive:true});
    const steps=[], keys=['etag','last-modified','cache-control','content-type','content-length'];
    let previous=null;
    for(const [microseconds,color] of [[123250,'red'],[123750,'tan'],[999750,'navy']]){
        const css='body{color:'+color+'}\n';
        await fs.writeFile(file,css);
        const stamp=1700000000+microseconds/1e6;
        await fs.utimes(file,stamp,stamp);
        const expectMs=1700000000000+Math.round(microseconds/1000);
        assert.equal((await fs.stat(file)).mtime.getTime(),expectMs);
        const fresh=await response({});
        assert.equal(fresh.status,200);assert.equal(fresh.body.toString(),css);
        const etag=fresh.headers.etag, date=fresh.headers['last-modified'];
        assert.equal(date,new Date(expectMs).toUTCString());
        const cases=[];
        const observations=[['fresh',{},fresh],['own tag',{'If-None-Match':etag}],['own date',{'If-Modified-Since':date}]];
        if(previous)observations.push(['previous tag',{'If-None-Match':previous.etag}],['previous date',{'If-Modified-Since':previous.date}]);
        for(const [name,request,cached] of observations){
            const res=cached??await response(request);
            const want=name==='fresh'||name==='previous tag'||(name==='previous date'&&date!==previous.date)?200:304;
            assert.equal(res.status,want);
            assert.equal(res.body.toString(),want===200?css:'');
            cases.push({name,request,status:res.status,body:res.body.toString(),headers:Object.fromEntries(keys.filter(k=>res.headers[k]!==undefined).map(k=>[k,res.headers[k]]))});
        }
        steps.push({microseconds,css,cases});previous={etag,date};
    }
    await fs.writeFile(output,JSON.stringify({baseline:{version,commit:pin},steps},null,2)+'\n',{flag:'wx'});
} finally {
    if(child?.pid && child.exitCode===null && child.signalCode===null){const done=once(child,'exit');child.kill('SIGINT');const t=setTimeout(()=>child.kill('SIGKILL'),5000);try{await done;}finally{clearTimeout(t);}}
    await fs.rm(temp,{recursive:true,force:true});
}
