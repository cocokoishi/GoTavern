import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {offlineStockConfig} from './prepare-windows-stock-copy.mjs';

const original = readFileSync(new URL('../../upstream/default/config.yaml', import.meta.url), 'utf8');
test('full stock config disables only background updater and download settings in the copy',()=>{
    const changed = offlineStockConfig(original);
    const lines = original.split('\n');
    const changedLines=changed.split('\n');
    assert.equal(changedLines.length,lines.length);
    const previous=lines.map((line,i)=>[line,changedLines[i]]).filter(([a,b])=>a!==b);
    assert.deepEqual(previous,[
        ['  enabled: true','  enabled: false'],
        ['  autoUpdate: true','  autoUpdate: false'],
        ['    autoDownload: true','    autoDownload: false'],
        ['enableDownloadableTokenizers: true','enableDownloadableTokenizers: false'],
        ['enableServerPluginsAutoUpdate: true','enableServerPluginsAutoUpdate: false'],
    ]);
    assert.equal(offlineStockConfig(changed),changed);
});
test('fixture preparation refuses a non-loopback or ambiguous stock config',()=>{
    assert.throws(()=>offlineStockConfig(original.replace(/^listen: false$/m,'listen: true')),/unsafe stock fixture setting listen/);
    assert.throws(()=>offlineStockConfig(original.replace(/^extensions:$/m,'otherExtensions:')),/extension configuration shape changed/);
    assert.throws(()=>offlineStockConfig(original.replace(/^    autoDownload: true$/m,'    unrecognised: false')),/missing extension setting autoDownload/);
});
test('CRLF stock bytes remain CRLF after applying the same scoped offline settings',()=>{
    const crlf=original.replaceAll('\n','\r\n'),changed=offlineStockConfig(crlf);
    assert.equal(changed.replaceAll('\r\n','\n'),offlineStockConfig(original));
    assert.equal(changed.replaceAll('\r\n','').includes('\n'),false);
});
