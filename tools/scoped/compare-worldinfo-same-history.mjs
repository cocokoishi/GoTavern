// Compare actual, independently acquired loopback POST bytes from identical
// synthetic worldbook setups. Unit tests alone are not acquisition evidence.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

const activeStock = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
const sha = input => createHash('sha256').update(input).digest('hex');
const hashes = ['history', 'character', 'worldbook', 'preset', 'settings'];
const token = /^[a-f0-9]{64}$/;

function parseWire(wire, label) {
    assert.ok(Buffer.isBuffer(wire) && wire.length > 0, label + ': missing raw POST bytes');
    const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(wire);
    let dto;
    try { dto = JSON.parse(text); } catch { assert.fail(label + ': invalid request JSON'); }
    // Real collector reads the compact JSON string sent by the Custom source.
    // A duplicate property, BOM, or noncanonical-number spelling must not be
    // normalised into a false match. Different object key order can diagnose
    // semantically equal but nonidentical valid compact bytes.
    assert.equal(JSON.stringify(dto), text, label + ': noncanonical or ambiguous request JSON');
    assert.ok(dto && typeof dto === 'object' && !Array.isArray(dto) && Array.isArray(dto.messages),
        label + ': missing request messages');
    return dto;
}

function inspectMarkers(dto, fixture, label) {
    const {messages} = dto;
    const {before, card, after, depth, user, forbidden, neighbor} = fixture.markers;
    function locations(text) {
        const out = [];
        messages.forEach(({content, role}, index) => {
            if (typeof content !== 'string') return;
            let offset = -1;
            while ((offset = content.indexOf(text, offset+1)) !== -1) out.push({index, offset, role});
        });
        return out;
    }
    function unique(marker, field) {
        const found = locations(marker);
        assert.equal(found.length, 1, label + ': ' + field + ' must occur exactly once');
        return found[0];
    }
    function earlier(a, b) { return a.index < b.index || (a.index === b.index && a.offset < b.offset); }
    const f = unique(before, 'before'), c = unique(card, 'card'), a = unique(after, 'after');
    const d = unique(depth, 'atDepth'), u = unique(user, 'latest user'), n = unique(neighbor, 'neighbor');
    assert.ok(earlier(f,c) && earlier(c,a) && earlier(a,d) && earlier(d,u), label + ': incorrect worldbook order');
    assert.equal(f.role, 'system', label + ': before role');
    assert.equal(a.role, 'system', label + ': after role');
    assert.equal(d.role, fixture.depthRole, label + ': atDepth role');
    assert.equal(messages.length-1-d.index, fixture.depthOffset, label + ': atDepth distance');
    assert.equal(n.index, d.index+1, label + ': atDepth neighbor position');
    assert.equal(n.role, fixture.neighborRole, label + ': atDepth neighbor role');
    assert.equal(u.index, messages.length-1, label + ': latest user position');
    assert.equal(u.role, 'user', label + ': latest user role');
    assert.equal(locations(forbidden).length, 0, label + ': unmatched marker leaked');
}

export function compareWorldInfoOnSameHistory({candidate, fixture, stock, go}) {
    assert.match(candidate ?? '', /^[a-f0-9]{40}$/, 'expected a full exact Go candidate SHA');
    assert.equal(fixture?.upstream, activeStock, 'fixture is not a fresh SillyTavern 1.19.1 contract');
    assert.ok(Number.isSafeInteger(fixture.depthOffset) && fixture.depthOffset >= 2 && fixture.depthOffset <= 64, 'invalid expected depth');
    for (const role of [fixture.depthRole, fixture.neighborRole]) assert.ok(['user','assistant','system'].includes(role), 'invalid expected role');
    const markerNames = ['before','card','after','depth','user','forbidden','neighbor'];
    const markers = markerNames.map(k=>fixture.markers?.[k]);
    assert.ok(markers.every(m=>typeof m==='string'&&m.length>0) && new Set(markers).size===markers.length,'fixture markers must be distinct');
    assert.equal(stock?.subject, 'stock', 'invalid stock capture identity');
    assert.equal(go?.subject, 'go', 'invalid Go capture identity');
    assert.equal(stock.upstream, activeStock, 'stock capture pin mismatch');
    assert.equal(go.upstream, activeStock, 'Go capture upstream pin mismatch');
    assert.equal(go.candidate, candidate, 'Go capture candidate mismatch');
    assert.match(stock.collectorReceipt ?? '', token, 'missing stock collector receipt');
    assert.match(go.collectorReceipt ?? '', token, 'missing Go collector receipt');
    assert.notEqual(stock.collectorReceipt, go.collectorReceipt, 'copied collector receipt');
    // The launcher is responsible for binding each receipt to a separate local
    // process and actual raw request. These identifiers are necessary, not a
    // magic substitute for real acquisition.
    for (const key of hashes) {
        const expected=fixture.startingSHA256?.[key];
        assert.match(expected ?? '', token, 'missing expected starting '+key+' digest');
        for (const record of [stock,go]) {
            assert.ok(Buffer.isBuffer(record.starting?.[key]), record.subject+': missing observed starting '+key);
            assert.equal(sha(record.starting[key]),expected,record.subject+': starting '+key+' mismatch');
        }
    }
    const a=parseWire(stock.body,'stock'), b=parseWire(go.body,'go');
    inspectMarkers(a,fixture,'stock');inspectMarkers(b,fixture,'go');
    const semanticEqual=isDeepStrictEqual(a,b);
    const bodyEqual=stock.body.equals(go.body);
    return {semanticEqual,bodyEqual,match:semanticEqual&&bodyEqual,
        stockBodySHA256:sha(stock.body),goBodySHA256:sha(go.body)};
}
