// Exercise both sides of the sandbox on the runner itself. No connection
// to a third-party service, provider or Internet test server is needed.
import assert from 'node:assert/strict';
import { createConnection, createServer } from 'node:net';
import { once } from 'node:events';
import { networkInterfaces } from 'node:os';

assert.equal(process.platform, 'darwin');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
const addresses = Object.values(networkInterfaces()).flat().filter(n => n.family === 'IPv4' && !n.internal);
assert.ok(addresses.length, 'no non-loopback address on this runner');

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
    for (const address of addresses) {
        await assert.rejects(connect(address.address, port), error => {
            console.log('Native interface connection result', error.code);
            return ['EPERM', 'EACCES'].includes(error.code);
        }, 'the sandbox must refuse non-loopback traffic before TCP routing');
    }
} finally {
    server.close();
}
