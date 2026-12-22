// The judge is independent of the UI driver. The browser may already be
// showing a welcome message, so require the loaded character and its DOM.
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';

export function selectedChat(leg, subject, variant, planted) {
    const c = leg?.chatIdentity;
    const last = c?.loaded?.at(-1);
    if (leg?.subject !== subject || leg?.variant !== variant || leg?.failure !== null
        || leg.pageErrors?.length !== 0 || c?.character !== 'Seraphina'
        || !c.avatar || !c.chatId || c.chatId !== c.characterChatName || c.generating !== false
        || !/^\d+$/.test(c.id) || last?.id !== c.id || last.avatar !== c.avatar || last.chat !== c.chatId
        || !Array.isArray(c.texts) || !c.texts.length || c.texts.length !== c.chatLength
        || !isDeepStrictEqual(c.rendered, c.texts.map((_, i) => String(i)))) return false;
    return !planted || isDeepStrictEqual(c.texts, ['HELPER_PROBE_SEED_USER_1', 'HELPER_PROBE_SEED_ASSISTANT_1', 'HELPER_PROBE_SEED_USER_2']);
}

export function selectedChatSaved(leg) {
    const c = leg?.chatIdentity;
    if (!c?.avatar || !c.chatId || !Array.isArray(c.texts) || !Array.isArray(leg.savedTexts)) return false;
    const file = c.avatar.replace(/\.png$/, '') + '/' + c.chatId + '.jsonl';
    return leg.seededChat?.files?.includes('default-user/chats/' + file)
        && leg.saveDiagnostics?.chatId === c.chatId && leg.saveDiagnostics.chatLength === 4
        && leg.saveRequests?.some(r => r.method === 'POST' && r.path === '/api/chats/save' && r.status === 200)
        && leg.variableState?.chatFile === file && leg.savedTexts.length === 4
        && isDeepStrictEqual(leg.savedTexts.slice(0, 3), c.texts)
        && leg.savedTexts[3].includes('HELPER_PROBE_RENDERED');
}

export function helperTranscript(leg, enabled) {
    const rows = leg?.peerRequests;
    const before = leg?.connection?.beforeEndpoint;
    if (before?.source !== 'custom' || before.unlocked !== true || before.maxContext !== 2000000) return false;
    const ready = leg?.connection?.ready;
    if (ready?.model !== 'probe-model' || ready.unlocked !== true || ready.maxContext !== 2000000) return false;
    if (!Array.isArray(rows) || rows.length !== (enabled ? 3 : 1)) return false;
    return rows.every((request, i) => {
        const discovery = i === 0;
        if (request.method !== (discovery ? 'GET' : 'POST')
            || request.path !== (discovery ? '/v1/models' : '/v1/chat/completions')
            || !Array.isArray(request.fields) || !request.fields.some(([key, value]) => key === 'host' && value === '<peer-authority>')
            || !request.fields.some(([key, value]) => key === 'authorization'
                && value === 'sha256:c5c2be4b1bdf8dd40b3844e713e8bc6c402df5864a53f0febb6181d3c85ac58d')
            || typeof request.body !== 'string' || (!request.body) !== discovery
            || request.byteLength !== Buffer.byteLength(request.body)
            || request.sha256 !== createHash('sha256').update(request.body).digest('hex')) return false;
        return true;
    });
}

export function helperRequests(leg, enabled) {
    if (!helperTranscript(leg, enabled)) return false;
    return leg.peerRequests.every((request, i) => {
        if (i === 0) return true;
        const summary = i === 1 ? leg.assertions?.rawRequest : leg.assertions?.presetRequest;
        return summary?.sha256 === request.sha256 && summary.byteLength === request.byteLength;
    });
}
