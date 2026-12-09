// Static report for version-directory captures. Never executes a recorder.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkEvidence} from './evidence-profiles.mjs';
import {plan,verifyOwner} from './profile-runner.mjs';

const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
export function profileCoverage(root, {read=checkEvidence, select=plan, owner=verifyOwner}={}) {
    const registry=read(root);
    if (registry.errors.length) throw Error('invalid evidence registry: '+JSON.stringify(registry.errors));
    const profiles=[...registry.scopedProfiles].sort((a,b)=>compare(a.version,b.version)).map(profile=>{
        const counts={selectable:0,unmapped:0,mismatch:0};
        const rows=[...profile.captures].sort((a,b)=>compare(a.name,b.name)).map(capture=>{
            const name=capture.name.replace(/\.json$/,'');
            const expected={name, file:profile.version+'/'+capture.name,recorder:capture.recorder};
            let status='selectable', reason, selected;
            try {
                const result=select(profile.version,[name]);
                if (result.length!==1 || result[0]?.name!==name) throw Error('plan did not return the requested single row');
                const row=result[0];
                selected={file:row.file,recorder:row.recorder};
                if (row.file!==expected.file) throw Error('fixture path mismatch');
                if (row.recorder!==expected.recorder) throw Error('recorder mismatch');
                owner(registry,profile.version,row);
            } catch(error) {
                reason=String(error.message);
                status=reason==='no verified scoped recorder for '+profile.version+'/'+name?'unmapped':'mismatch';
            }
            counts[status]++;
            return {...expected,status,...(reason?{reason}:{}),...(status==='mismatch'&&selected?{selected}:{})};
        });
        return {version:profile.version,upstream:profile.upstream,total:rows.length,counts,rows};
    });
    return {scope:'Static scoped-profile selector coverage only; not runtime replay or release qualification. Historical flat rollup excluded from denominator.',profiles};
}
export const incomplete = report => report.profiles.some(p=>p.counts.selectable!==p.total);
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
    const args=process.argv.slice(2);
    if(args.length && (args.length!==1 || args[0]!=='--require-complete'))throw Error('usage: node tools/oracle/profile-coverage.mjs [--require-complete]');
    const report=profileCoverage(fileURLToPath(new URL('../../',import.meta.url)));
    console.log(JSON.stringify(report,null,2));
    if(args.length && incomplete(report))process.exitCode=1;
}
