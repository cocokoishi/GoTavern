import assert from 'node:assert/strict';
import test from 'node:test';
import { settingsContract, readBoolean, provesRoundTrip, settingsVerdict, observeBooleanSetting } from './extension-settings-contract.mjs';

const pins = [
    { repo: 'SpicyMarinara/rpg-companion-sillytavern', commit: '9c4800957e694e4f3b81dd3427f97ff1a3b75934', key:'third-party/rpg-companion-sillytavern' },
    { repo: 'SenriYuki/SillyTavern-Horae', commit: '7a8859897bbfc6f0781ac5eb2451bc607e2bab95', key: 'horae' },
];
for (const pin of pins) {
    test(pin.repo + ': correct UI namespace through serialized restart; no vendor code or network', async () => {
        const spec = settingsContract(pin);
        assert.equal(spec.key, pin.key);
        assert.throws(() => settingsContract({...pin,commit:'unexpected revision'}));
        let doc = {extension_settings:{sibling:{keep:'untouched'}}};
        function fakePage(defaultValue) {
            let checked = defaultValue;
            const el = { click() { checked = !checked; doc.extension_settings[spec.key] = {[spec.field]:checked}; } };
            return { locator(selector) { assert.equal(selector,'#'+spec.id); return {waitFor:async()=>{}, isChecked:async()=>checked, evaluate:async fn=>fn(el)}; } };
        }
        const before = await observeBooleanSetting(fakePage(true), spec, true, async()=>doc);
        doc = JSON.parse(JSON.stringify(doc));
        const after = await observeBooleanSetting(fakePage(readBoolean(doc,spec)), spec, false, async()=>doc);
        assert.equal(settingsVerdict(spec,before,after,before,after),'PASS');
        assert.deepEqual(doc.extension_settings.sibling,{keep:'untouched'});
        for (const bad of [undefined, {...after,key:pin.repo}, {...after,value:!after.value}, {...after,disk:null}, {...after,disk:!after.disk}]) {
            assert.equal(provesRoundTrip(spec,before,bad),false);
            assert.equal(settingsVerdict(spec,before,bad,before,after),'UPSTREAM_FAIL');
            assert.equal(settingsVerdict(spec,before,after,before,bad),'FAIL');
        }
        assert.equal(provesRoundTrip(spec,{...before,initial:before.value},after),false);
        assert.equal(readBoolean({extension_settings:{[spec.key]:{[spec.field]:'false'}}},spec),undefined);
    });
}
test('undeclared plugin does not acquire a guessed contract',()=>assert.equal(settingsContract({repo:'Museum/Other'}),null));

test('a missing write, stale initial disk, or wrong post-restart UI never passes', async () => {
    const spec=settingsContract(pins[0]);
    let checked=true;
    const page={locator:()=>({waitFor:async()=>{},isChecked:async()=>checked,evaluate:async fn=>fn({click(){checked=!checked;}})})};
    await assert.rejects(observeBooleanSetting(page,spec,true,async()=>({}),0),/not observable/);
    const doc={extension_settings:{[spec.key]:{[spec.field]:true}}};
    await assert.rejects(observeBooleanSetting(page,spec,true,async()=>doc,0),/Initial UI disagrees/);
    await assert.rejects(observeBooleanSetting(page,spec,false,async()=>doc,0),/not observable/);
});

for (const saved of [false, true]) {
    test('waits for hydration before edit and on separate cold page, saved=' + saved, async () => {
        const spec = settingsContract(pins[1]);
        const doc = { extension_settings: { [spec.key]: { [spec.field]: !saved } } };
        function delayedPage(saved, placeholder, onClick) {
            let reads = 0;
            let checked = placeholder;
            return { locator() { return {
                waitFor: async () => {},
                isChecked: async () => { if (++reads === 2) checked = saved; return checked; },
                evaluate: async fn => fn({ click() {
                    assert.ok(reads >= 2, 'must not click an unhydrated checkbox');
                    checked = !checked;
                    onClick(checked);
                } }),
            }; } };
        }

        let clicks = 0;
        const before = await observeBooleanSetting(delayedPage(!saved, saved, value => {
            doc.extension_settings[spec.key][spec.field] = value;
            clicks++;
        }), spec, true, async () => doc, 1000);
        assert.equal(clicks, 1);
        assert.equal(before.initial, !saved);
        assert.equal(before.value, saved);
        // A fresh page starts with the opposite HTML state and a separate serialized document.
        const cold = JSON.parse(JSON.stringify(doc));
        const after = await observeBooleanSetting(delayedPage(saved, !saved, () => assert.fail('cold page edited')),
            spec, false, async () => cold, 1000);
        assert.equal(after.value, saved);
        assert.equal(provesRoundTrip(spec, before, after), true);
    });
}

test('cold phase requires the saved exact boolean, never an absent namespace or string', async () => {
    const spec = settingsContract(pins[1]);
    const page = { locator: () => ({ waitFor: async () => {}, isChecked: async () => false,
        evaluate: async () => assert.fail('cold page edited') }) };
    for (const doc of [{}, { extension_settings: { [spec.key]: { [spec.field]: 'false' } } }]) {
        await assert.rejects(observeBooleanSetting(page, spec, false, async () => doc, 0), /not observable/);
    }
    const reset = { available: true, key: spec.key, field: spec.field, value: false, disk: false };
    const saved = { ...reset, initial: false, value: true, disk: true };
    assert.equal(provesRoundTrip(spec, saved, reset), false);
});
