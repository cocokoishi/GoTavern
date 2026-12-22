// Recheck the underlying observations when comparing live legs and when
// verifying a stored comparison. The DOM names the expected images. Only
// the pinned browser supplies the target dimensions, including the variable
// aspect ratios of backgrounds (src/endpoints/thumbnails.js:214-228).
function thumbnail(url) {
    if (typeof url !== 'string' || !url.startsWith('/thumbnail?')) return null;
    const query = new URLSearchParams(url.slice('/thumbnail?'.length));
    const types = query.getAll('type');
    const files = query.getAll('file');
    if (types.length !== 1 || files.length !== 1 || !files[0]) return null;
    if (!['avatar', 'persona', 'bg'].includes(types[0])) return null;
    return types[0] + '/' + files[0];
}

// Preserve the complete request target in the comparison except for the
// cache buster from getThumbnailUrl. A file name alone cannot bind an
// exception to its request.
export function imageKey(pathAndQuery) {
    const url = new URL(pathAndQuery, 'http://leg.invalid');
    url.searchParams.delete('t');
    return url.pathname + url.search;
}

const positive = value => Number.isSafeInteger(value) && value > 0;

function index(leg, name, problems) {
    const rows = new Map();
    const requests = Array.isArray(leg?.imageRequests) ? leg.imageRequests : [];
    for (const row of requests) {
        const key = thumbnail(row.url);
        if (!key && row.kind !== 'thumbnail') continue;
        if (!key || row.kind !== 'thumbnail' || rows.has(key)) {
            problems.push(name + ' invalid or duplicate thumbnail ' + row.url);
            continue;
        }
        rows.set(key, row);
        const d = row.decoded;
        if (row.status !== 200 || !/^image\//i.test(row.contentType)) {
            problems.push(name + ' thumbnail ' + key + ' answered ' + row.status + ' with ' + row.contentType);
        }
        if (!positive(row.byteLength)
            || !positive(d?.width) || !positive(d?.height) || d.byteLength !== row.byteLength
            || !/^[a-f0-9]{64}$/.test(row.sha256) || d.sha256 !== row.sha256) {
            problems.push(name + ' thumbnail decode is missing or detached from the response for ' + key);
        }
    }

    const gallery = leg?.backgroundGallery?.gallery;
    const picker = leg?.personaPicker;
    const portraits = leg?.characterList ?? [];
    const counts = leg?.countLoaded;
    const expected = [
        ...portraits.map(item => thumbnail(item.src)),
        ...(picker?.rowIds ?? []).map(file => 'persona/' + file),
        ...(gallery?.bgFiles ?? []).map(file => 'bg/' + file),
    ];
    if (counts?.imagesRequested !== requests.length || counts.characterListAvatars !== portraits.length
        || counts.personaPickerRows !== picker?.rowCount || counts.backgroundTiles !== gallery?.tiles
        || !portraits.length || !portraits.every(item => thumbnail(item.src)?.startsWith('avatar/'))
        || !positive(picker?.rowCount) || picker.rowCount !== picker.rowIds?.length
        || !positive(gallery?.tiles) || gallery.tiles !== gallery.bgFiles?.length
        || new Set(expected).size !== expected.length) {
        problems.push(name + ' thumbnail inventory is incomplete or duplicated');
    }
    for (const key of expected) {
        if (!rows.has(key)) problems.push(name + ' missing thumbnail for ' + key);
    }
    for (const image of [...portraits, picker?.rowImage]) {
        const decoded = rows.get(thumbnail(image?.src))?.decoded;
        if (!decoded || image.naturalWidth !== decoded.width || image.naturalHeight !== decoded.height) {
            problems.push(name + ' thumbnail dimensions disagree with the displayed image ' + image?.src);
        }
    }
    return rows;
}

export function thumbnailProblems({ legs, divergences }) {
    const problems = [];
    const go = index(legs?.gotavern, 'gotavern', problems);
    const stock = index(legs?.pinned, 'pinned', problems);
    const differences = new Map();
    for (const item of divergences ?? []) {
        const key = thumbnail(item.url);
        if (!key || item.kind !== 'codec' || differences.has(key)) {
            problems.push('Invalid or duplicate thumbnail exception for ' + item.url);
        }
        differences.set(key, item);
    }
    for (const [key, reference] of stock) {
        const actual = go.get(key);
        if (!actual || imageKey(reference.url) !== imageKey(actual.url) || reference.contentType !== actual.contentType
            || reference.decoded?.width !== actual.decoded?.width || reference.decoded?.height !== actual.decoded?.height) {
            problems.push('Mismatched thumbnail dimensions, URL or content type for ' + key);
        }
        if (actual && actual.sha256 !== reference.sha256) {
            const item = differences.get(key);
            for (const [subject, row] of [['gotavern', actual], ['pinned', reference]]) {
                const declared = item?.[subject];
                if (item?.url !== imageKey(row.url) || declared?.sha256 !== row.sha256 || declared?.byteLength !== row.byteLength
                    || Object.keys(declared ?? {}).length !== 2) {
                    problems.push(subject + ' thumbnail digest or length disagrees with the codec exception for ' + key);
                }
            }
            differences.delete(key);
        }
    }
    for (const key of go.keys()) if (!stock.has(key)) problems.push('Unexpected thumbnail ' + key);
    for (const key of differences.keys()) problems.push('Spurious thumbnail exception for ' + key);
    return problems;
}
