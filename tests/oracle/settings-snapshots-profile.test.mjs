import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {plan,captureArguments} from '../../tools/oracle/profile-runner.mjs';
import {selectNewManualSnapshot, waitForFreshSnapshotSecond} from '../../tools/oracle/settings-snapshot-selection.mjs';
for(const [version,commit,digest] of [
    ['1.19.0','06bde939fb1e9c4c8d8641d810f0a916b5bce127','b4b7407f4a249a8fbfe31d890e0749582b63ea125e458725124f975ee1b9b609'],
    ['1.19.1','82b64a45c34facbc98ff4b9f33c067d3ccab6a17','47f664207c965beade655b69db949b43036a432f3c9aeaca52bef40c05fc3303'],
]) test(version+' selects owner snapshot restore with separate pristine output root',()=>{
    const [row]=plan(version,['settings-snapshots-ordinary']);
    assert.equal(row.recorder,'tools/record-settings-snapshots-ordinary.mjs');
    assert.equal(row.file,version+'/settings-snapshots-ordinary.json');
    assert.deepEqual(captureArguments(row,'scratch','unused'),{mkdir:null,args:['scratch',version]});
    const bytes=readFileSync(new URL(row.file,import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
    const t=JSON.parse(bytes);
    assert.deepEqual(t.baseline,{version,commit});
    assert.deepEqual(t.loaded.body,t.a);
    assert.notDeepEqual(t.a,t.b);
    assert.equal(t.restored.status,204);
    assert.equal(t.read.settings,t.savedBytes);
});

const row = time => ({name: 'settings_default-user_20261209-' + time + '.json', size: 59, date: 0});

test('manual snapshot is the new name, not a duplicate of the matching autosave bytes', () => {
    const automatic = row('080005');
    const manual = row('080006');
    assert.equal(selectNewManualSnapshot([automatic], [manual, automatic]), manual);
});
test('204 without a new name is not a manual snapshot even if the autosave already exists', () => {
    const automatic = row('080005');
    assert.throws(() => selectNewManualSnapshot([automatic], [automatic]), /exactly one new name/);
});
test('unexpected extra, duplicate, or removed names cannot masquerade as a manual snapshot', () => {
    const automatic = row('080005');
    const manual = row('080006');
    assert.throws(() => selectNewManualSnapshot([automatic], [automatic, manual, row('080007')]), /exactly one/);
    assert.throws(() => selectNewManualSnapshot([automatic], [automatic, manual, manual]), /duplicate/);
    assert.throws(() => selectNewManualSnapshot([automatic], [manual]), /existing snapshot disappeared/);
});
test('snapshot filename clock is fenced to a fresh wall second, with a monotonic deadline', async () => {
    let elapsed = 0;
    const base = new Date(2026, 11, 9, 8, 0, 5, 960).getTime();
    await waitForFreshSnapshotSecond([row('080005')], {
        wallNow: () => new Date(base + elapsed),
        activeNow: () => elapsed,
        sleep: async ms => { elapsed += ms; },
    });
    assert.equal(elapsed, 40);
    elapsed = 0;
    await assert.rejects(waitForFreshSnapshotSecond([row('080005')], {
        wallNow: () => new Date(base),
        activeNow: () => elapsed,
        sleep: async ms => { elapsed += ms; },
    }), /did not reach a fresh second/);
});
