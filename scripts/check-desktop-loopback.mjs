// Exercise both sides of the sandbox on the runner itself. No connection
// to a third-party service, provider or Internet test server is needed.
import assert from 'node:assert/strict';
import { createConnection, createServer } from 'node:net';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { networkInterfaces } from 'node:os';

assert.equal(process.platform, 'darwin');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
// A connection to an address on the host itself returned ECONNREFUSED on
// both Macs. Use a nonlocal address whose packets can only be discarded.
const destination = process.argv[2];
assert.equal(destination, '192.0.2.173');
assert.ok(!Object.values(networkInterfaces()).flat().some(n => n.address === destination));
const route = execFileSync('/sbin/route', ['-n', 'get', destination], { encoding: 'utf8' });
console.log(route.split('\n').filter(line => /^\s*(destination|interface|flags):/.test(line)).join('\n'));
assert.match(route, /^\s*destination: 192\.0\.2\.173\s*$/m);
assert.match(route, /^\s*interface: lo0\s*$/m);
assert.match(route, /^\s*flags: .*\bBLACKHOLE\b/m);
console.log('Verified loopback discard route for the sandbox control');

async function connect(host, port) {
    const client = createConnection({ host, port });
    try {
        await once(client, 'connect', { signal: AbortSignal.timeout(3000) });
    } finally {
        client.destroy();
    }
}

const server = createServer(socket => socket.destroy());
server.listen(0, '127.0.0.1');
await once(server, 'listening');
try {
    const { port } = server.address();
    await connect('127.0.0.1', port);
    console.log('Confirmed local TCP connection inside the sandbox');
    await assert.rejects(connect(destination, port), error => {
        console.log('Off-host connection result', error.code);
        return ['EPERM', 'EACCES'].includes(error.code);
    }, 'the sandbox must refuse nonlocal traffic before TCP routing');
} finally {
    server.close();
}
