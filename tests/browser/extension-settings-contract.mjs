// Scoped contracts of pinned client extensions, not GoTavern runtime special cases.
// Never infer a declared capability is absent by guessing the repository's folder name.
const specs = {
    'SpicyMarinara/rpg-companion-sillytavern': {
        commit: '9c4800957e694e4f3b81dd3427f97ff1a3b75934',
        key: 'third-party/rpg-companion-sillytavern', field: 'showUserStats', id: 'rpg-toggle-user-stats',
    },
    'SenriYuki/SillyTavern-Horae': {
        commit: '7a8859897bbfc6f0781ac5eb2451bc607e2bab95',
        key: 'horae', field: 'showTopIcon', id: 'horae-ext-show-top-icon',
    },
};

export function settingsContract(extension) {
    if (!Object.hasOwn(specs, extension?.repo)) return null;
    const spec = specs[extension.repo];
    if (extension.commit !== spec.commit) throw new Error('Update the settings contract for the changed extension revision: ' + extension.repo);
    return spec;
}

export function readBoolean(document, { key, field }) {
    const entry = document?.extension_settings?.[key];
    if (!entry || !Object.hasOwn(entry, field) || typeof entry[field] !== 'boolean') return undefined;
    return entry[field];
}

export function provesRoundTrip(spec, before, after) {
    const isObserved = sample => sample?.available === true && sample.key === spec.key && sample.field === spec.field
        && typeof sample.value === 'boolean' && sample.disk === sample.value;
    return isObserved(before) && isObserved(after) && typeof before.initial === 'boolean'
        && before.initial !== before.value && after.value === before.value;
}

export function settingsVerdict(spec, stockBefore, stockAfter, goBefore, goAfter) {
    if (!provesRoundTrip(spec, stockBefore, stockAfter)) return 'UPSTREAM_FAIL';
    if (!provesRoundTrip(spec, goBefore, goAfter) || goBefore.initial !== stockBefore.initial || goAfter.value !== stockAfter.value) return 'FAIL';
    return 'PASS';
}

// Drive the extension's own native checkbox/change handler, even if its drawer is folded.
// Disk evidence is read independently. A missing namespace on fresh default is allowed
// before interaction; a missing namespace after save or restart is not an N/A.
export async function observeBooleanSetting(page, spec, edit, loadDocument, timeoutMs = 12000) {
    const checkbox = page.locator('#' + spec.id);
    await checkbox.waitFor({ state: 'attached', timeout: 30000 });
    // A freshly attached checkbox can still have its HTML default while the
    // extension asynchronously restores persisted settings. Do not click or
    // freeze that provisional value as the expectation for a cold restart.
    const stored = readBoolean(await loadDocument(), spec);
    const deadline = Date.now() + timeoutMs;
    const pause = () => new Promise(resolve => setTimeout(resolve, Math.min(100, Math.max(0, deadline - Date.now()))));
    let initial;
    if (edit) {
        initial = await checkbox.isChecked();
        while (stored !== undefined && initial !== stored) {
            if (Date.now() >= deadline) throw new Error('Initial UI disagrees with persisted setting: ' + spec.key);
            await pause();
            initial = await checkbox.isChecked();
        }
        await checkbox.evaluate(el => el.click());
    }
    const expected = edit ? !initial : stored;
    while (typeof expected === 'boolean') {
        const value = await checkbox.isChecked();
        const disk = readBoolean(await loadDocument(), spec);
        if (value === expected && disk === expected) {
            return { available: true, key: spec.key, field: spec.field, ...(edit ? { initial } : {}), value, disk, probe: { value } };
        }
        if (Date.now() >= deadline) break;
        await pause();
    }
    throw new Error('Setting not observable in the control and saved file: ' + spec.key + '.' + spec.field);
}
