#!/usr/bin/env node
/**
 * js/main/tcp.js keeps its socket in the main process. When the renderer
 * reloads while connected, nothing closes that socket. The SITL serves one
 * client per UART, so every later connection waited in its backlog and timed
 * out with "No configuration received within 10 seconds".
 *
 * The server below behaves like the SITL: it answers one client at a time and
 * takes the next one only after the current one is gone.
 */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import tcp from '../js/main/tcp.js';

const clients = [];
const server = net.createServer({ pauseOnConnect: true }, socket => {
    clients.push(socket);
    if (clients.length === 1) {
        serve(socket);
    }
});
function serve(socket) {
    socket.resume();
    socket.on('data', data => socket.write(Buffer.concat([Buffer.from('reply:'), data])));
    socket.on('close', () => {
        clients.shift();
        if (clients.length) {
            serve(clients[0]);
        }
    });
}
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const { port } = server.address();
after(() => {
    tcp.close();
    clients.forEach(socket => socket.destroy());
    server.close();
});

const sent = [];
const window = { isDestroyed: () => false, webContents: { send: (channel, data) => sent.push([channel, String(data ?? '')]) } };

async function reply(text) {
    sent.length = 0;
    await tcp.send(new TextEncoder().encode(text));
    const deadline = Date.now() + 2000;
    while (!sent.some(([channel]) => channel === 'tcpData') && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    return sent.filter(([channel]) => channel === 'tcpData').map(([, data]) => data).join('');
}

test('a new connection replaces one the renderer never closed', async () => {
    await tcp.connect('127.0.0.1', port, window);
    assert.equal(await reply('first'), 'reply:first');

    // The renderer reloads and connects again without closing the first socket
    const stale = tcp._socket;
    await tcp.connect('127.0.0.1', port, window);
    assert.ok(stale.destroyed, 'the old socket is closed');
    assert.equal(await reply('second'), 'reply:second', 'the server answers the new connection');
    assert.deepEqual(sent.filter(([channel]) => channel !== 'tcpData'), [], 'the old socket sends no end or error to the renderer');
});
