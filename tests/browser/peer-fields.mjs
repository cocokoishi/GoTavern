import { createHash } from 'node:crypto';

// Both the account lookup and conversation peers listen on 127.0.0.1
// with an OS-assigned port. Check that authority before replacing it.
// Preserve repeated values in arrival order and redact only the digest
// input (the test's synthetic Authorization value) from the report.
export function peerFields(request) {
    const fields = [];
    for (let i = 0; i < request.rawHeaders.length; i += 2) {
        const name = request.rawHeaders[i].toLowerCase();
        let value = request.rawHeaders[i + 1];
        if (name === 'host') {
            if (value !== '127.0.0.1:' + request.socket.localPort) throw Error('unexpected recording host');
            value = '<peer-authority>';
        }
        if (name === 'cookie' || name === 'x-csrf-token') throw Error('browser credential at provider');
        if (name === 'authorization') value = 'sha256:' + createHash('sha256').update(value).digest('hex');
        fields.push([name, value]);
    }
    return fields.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}
