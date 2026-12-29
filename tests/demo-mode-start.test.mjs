#!/usr/bin/env node
/**
 * Demo mode connects once the SITL it started reports its port. A fixed delay
 * was too short for a slow first start and ended in ECONNREFUSED.
 *
 * js/serial_backend.js pulls in the whole app, so the code under test is cut
 * out of the real source and run against stubs.
 */

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import timeout from '../js/timeouts.js';

const source = readFileSync(new URL('../js/serial_backend.js', import.meta.url), 'utf8');
const start = source.indexOf('privateScope.connectDemo = function');
const end = source.indexOf("privateScope.$port.on('change'", start);
const [add] = source.match(/timeout\.add\('demo_start'.*;/) ?? [];
assert.ok(start !== -1 && end !== -1 && add, 'Demo start not found in js/serial_backend.js. Update the test anchors.');

test('connects once, when SITL reports its port, at the latest after 20 s, never after a disconnect', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    let connects = 0;
    let stderr;
    let failed;
    const stubs = {
        timeout,
        privateScope: {},
        window: { electronAPI: { onChildProcessStderr: callback => { stderr = callback; }, onChildProcessError: callback => { failed = callback; } } },
        CONFIGURATOR: { connection: { connect: () => connects++ } },
    };
    const startDemo = new Function(...Object.keys(stubs), `${source.slice(start, end)} return () => { ${add} };`)(...Object.values(stubs));

    startDemo();
    stderr('INAV 10.0.0 SITL');
    mock.timers.tick(7500);
    assert.equal(connects, 0);
    stderr('[SOCKET] Bind TCP [::]:5760 to UART1');
    stderr('[SOCKET] Bind TCP [::]:5761 to UART2');
    mock.timers.tick(20000);
    assert.equal(connects, 1);

    startDemo();
    mock.timers.tick(20000);
    assert.equal(connects, 2, 'a SITL that reports nothing');

    startDemo();
    failed(new Error('ENOENT'));
    assert.equal(connects, 3, 'a SITL that does not start');

    startDemo();
    timeout.killAll(); // disconnect
    stderr('[SOCKET] Bind TCP [::]:5760 to UART1');
    mock.timers.tick(20000);
    assert.equal(connects, 3);
});
