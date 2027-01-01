#!/usr/bin/env node
/**
 * Arming lock: the board refuses to arm between MSP2_INAV_SET_ARMING_DISABLED 1
 * (sent on connect) and 0 (sent on disconnect). Firmware that can do it sets
 * bit 5 of the MSP_BOARD_INFO capabilities and reports the lock as arming flag 31.
 *
 * js/serial_backend.js and tabs/setup.js pull in the whole app, so the functions
 * under test are cut out of the real source and run against stubs.
 */

import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import timeout from '../js/timeouts.js';
import BitHelper from '../js/bitHelper.js';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
function cut(file, from, to) {
    const source = read(file);
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start !== -1 && end !== -1, `"${from}" to "${to}" not found in ${file}. Update the test anchors.`);
    return source.slice(start, end);
}
const run = (stubs, code) => new Function(...Object.keys(stubs), code)(...Object.values(stubs));

const LOCK_CAPABILITY = 0b100000;
const OTHER_CAPABILITIES = 0b011111;
const ARMED = 0x00000004;
const LOCKED = 0x80000000;

const hasArmingLock = (CONFIG) => run({ BitHelper }, `return { ${cut('../js/fc.js', 'hasArmingLock: function', 'getUserControlMode:')} };`).hasArmingLock.call({ CONFIG });

test('capability bit 5 announces the lock', () => {
    assert.equal(hasArmingLock({ capabilities: LOCK_CAPABILITY }), true);
    assert.equal(hasArmingLock({ capabilities: OTHER_CAPABILITIES }), false);
});

describe('connecting and disconnecting', () => {
    const backend = cut('../js/serial_backend.js', 'GUI.handleReconnect = function', 'GUI.updateManualPortVisibility = function')
        + cut('../js/serial_backend.js', "window.addEventListener('beforeunload'", 'PortHandler.initialize()')
        + cut('../js/serial_backend.js', 'privateScope.reConnect = function', '// Closing the app while connected')
        + cut('../js/serial_backend.js', 'privateScope.onValidFirmware = function', '// After the defaults dialog: the first tab');

    const CONFIRMED = { error: false };
    let events, privateScope, GUI, CONFIGURATOR, CONFIG, answer, unload, late;

    beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
    afterEach(() => { timeout.killAll(); mock.timers.reset(); });

    /** An app connected to a board with these capabilities. answer: reply to the lock message, null for none */
    function connected(capabilities, activeTab = null) {
        events = [];
        answer = CONFIRMED;
        privateScope = {
            servoTester: {}, ltmProtocolGate: { reset() {} }, $port: { prop() {} }, $baud: { prop() {}, val: () => '115200' },
            sensor_status() {}, onConnect: () => events.push('connected'), openFirstTab() {},
            leaveServoTester: (done) => { events.push('reboot out of the tester'); done(); },
        };
        GUI = {
            connected_to: 'COM3', connecting_to: false, active_tab: activeTab,
            log: (message) => { if (message === 'armingLockNotReleased') events.push(message); },
            defaultAllowedTabsWhenDisconnected: [], defaultAllowedTabsWhenConnected: [],
            tab_switch_cleanup: (done) => { events.push('tab left'); done?.(); },
        };
        CONFIGURATOR = {
            cliActive: false, cliValid: false, connectionValid: true,
            connection: { connect: () => events.push('opened'), disconnect: () => events.push('closed'), emptyOutputBuffer() {} },
        };
        CONFIG = { capabilities, armingFlags: LOCKED, uid: [0, 0, 0] };
        const queue = { flush() {}, freeHardLock() {}, freeSoftLock() {}, executor: () => events.push('sent at once') };
        const element = new Proxy({}, { get: () => () => element });
        run({
            privateScope, publicScope: {}, GUI, CONFIGURATOR, timeout, BitHelper,
            groundstation: { isActivated: () => false },
            PortHandler: { selected_port_name: () => 'COM3' },
            SITLProcess: { stop: () => events.push('SITL stopped') },
            interval: { killAll() {}, remove: (name) => events.push(`stop ${name}`) },
            mspQueue: queue, mspDeduplicationQueue: queue,
            jBox: class { open() { return this; } close() {} },
            javascriptProgrammingTab: {}, i18n: { getMessage: (key) => key }, isServoTesterOnlyFirmware: () => false,
            refusedByFc: (response) => Boolean(response?.error),
            FC: { CONFIG, hasArmingLock: () => hasArmingLock(CONFIG) },
            MSPCodes: new Proxy({}, { get: (_target, name) => name }),
            MSP: {
                disconnect_cleanup() {},
                send_message(code, data, _sent, callback) {
                    if (code !== 'MSP2_INAV_SET_ARMING_DISABLED') return callback?.();
                    events.push(`lock ${data}`);
                    late = callback;
                    if (answer !== null) callback(answer);
                },
            },
            window: { addEventListener: (_name, handler) => { unload = handler; } },
            $: () => element,
        }, backend);
    }

    const RELEASED = ['tab left', 'stop global_data_refresh', 'lock 0', 'closed'];
    const NOT_RELEASED = ['tab left', 'stop global_data_refresh', 'lock 0', 'armingLockNotReleased', 'closed'];

    test('connecting sets the lock before the app counts as connected', () => {
        connected(LOCK_CAPABILITY);
        answer = null;
        privateScope.onValidFirmware();
        assert.deepEqual(events, ['lock 1']);
        late(CONFIRMED);
        assert.deepEqual(events, ['lock 1', 'connected']);
    });

    test('an armed board refuses the lock and is connected all the same', () => {
        connected(LOCK_CAPABILITY);
        answer = { error: true };
        privateScope.onValidFirmware();
        assert.deepEqual(events, ['lock 1', 'connected']);
    });

    test('disconnecting releases it before the port closes', () => {
        connected(LOCK_CAPABILITY);
        privateScope.reConnect();
        mock.timers.tick(5000);
        assert.deepEqual(events, RELEASED);
        assert.equal(GUI.connected_to, false);
    });

    test('from a tab that holds the connection: released after its cleanup', () => {
        connected(LOCK_CAPABILITY, { holdsConnection: () => true });
        privateScope.reConnect();
        assert.deepEqual(events, RELEASED);
    });

    test('a dead link closes after 1 s and says that the lock remains, a late answer changes nothing', () => {
        connected(LOCK_CAPABILITY);
        answer = null;
        privateScope.reConnect();
        mock.timers.tick(999);
        assert.ok(!events.includes('closed'));
        mock.timers.tick(1);
        late(CONFIRMED);
        assert.deepEqual(events, NOT_RELEASED);
    });

    test('a refused or dropped release is reported, except on an armed board, which has no lock', () => {
        for (const failure of [{ error: true }, false]) {
            connected(LOCK_CAPABILITY);
            answer = failure;
            privateScope.reConnect();
            assert.deepEqual(events, NOT_RELEASED);

            connected(LOCK_CAPABILITY);
            CONFIG.armingFlags = ARMED;
            answer = failure;
            privateScope.reConnect();
            assert.deepEqual(events, RELEASED);
        }
    });

    test('a second disconnect during the wait closes once', () => {
        connected(LOCK_CAPABILITY);
        answer = null;
        privateScope.reConnect();
        mock.timers.tick(500);
        privateScope.reConnect();
        mock.timers.tick(5000);
        assert.equal(events.filter((event) => event === 'closed').length, 1);
    });

    test('save and reboot: neither release nor message, locked again after the reconnect, released by the next disconnect', () => {
        connected(LOCK_CAPABILITY);
        answer = null; // the board is restarting
        GUI.handleReconnect(false);
        privateScope.reConnect(); // the port vanishes before the app closes it
        assert.deepEqual(events, ['tab left', 'closed']);
        GUI.connected_to = 'COM3';
        mock.timers.tick(100);
        assert.deepEqual(events, ['tab left', 'closed', 'tab left', 'closed']);
        mock.timers.tick(4900);
        assert.equal(events.pop(), 'opened');

        answer = CONFIRMED;
        Object.assign(GUI, { connected_to: 'COM3', connecting_to: false });
        events.length = 0;
        privateScope.onValidFirmware();
        privateScope.reConnect();
        assert.deepEqual(events, ['lock 1', 'connected', ...RELEASED]);
    });

    test('no release where the board restarts or ends: CLI, servo tester, demo', () => {
        connected(LOCK_CAPABILITY);
        Object.assign(CONFIGURATOR, { cliActive: true, cliValid: true });
        privateScope.reConnect();
        assert.deepEqual(events, ['tab left', 'closed']);

        connected(LOCK_CAPABILITY);
        privateScope.servoTester.active = true;
        privateScope.reConnect();
        assert.deepEqual(events, ['tab left', 'reboot out of the tester', 'closed']);

        connected(LOCK_CAPABILITY);
        privateScope.isDemoRunning = true;
        privateScope.reConnect();
        assert.deepEqual(events, ['SITL stopped', 'tab left', 'closed']);
    });

    test('a CLI that is still opening may not restart the board: released', () => {
        connected(LOCK_CAPABILITY);
        CONFIGURATOR.cliActive = true;
        privateScope.reConnect();
        assert.deepEqual(events, RELEASED);
    });

    test('no release while the port is still opening: the capabilities are those of the last board', () => {
        connected(LOCK_CAPABILITY);
        Object.assign(GUI, { connected_to: false, connecting_to: 'COM3' });
        privateScope.reConnect();
        assert.deepEqual(events, ['tab left', 'closed']);
    });

    test('firmware without the lock is never asked', () => {
        connected(OTHER_CAPABILITIES);
        privateScope.onValidFirmware();
        unload();
        privateScope.reConnect();
        assert.deepEqual(events.filter((event) => event.startsWith('lock') || event === 'armingLockNotReleased'), []);
        assert.deepEqual(events.slice(-2), ['tab left', 'closed']);
    });

    test('closing the app releases it without waiting, but not from the CLI or without a connection', () => {
        connected(LOCK_CAPABILITY);
        unload();
        assert.deepEqual(events, ['lock 0', 'sent at once']);

        connected(LOCK_CAPABILITY);
        CONFIGURATOR.cliActive = true;
        unload();
        assert.deepEqual(events, []);

        connected(LOCK_CAPABILITY);
        GUI.connected_to = false;
        unload();
        assert.deepEqual(events, []);
    });
});

test('the status poll locks a board that is neither armed nor locked', () => {
    const relocks = (capabilities, armingFlags, response = {}, pending = []) => {
        const sent = [];
        const privateScope = {};
        run({
            privateScope, FC: { CONFIG: { armingFlags }, hasArmingLock: () => hasArmingLock({ capabilities }) },
            MSPCodes: { MSP2_INAV_SET_ARMING_DISABLED: 'lock' }, MSP: { send_message: (code, data) => sent.push(code, ...data) },
            mspDeduplicationQueue: { check: (code) => pending.includes(code) },
        }, cut('../js/periodicStatusUpdater.js', 'privateScope.keepArmingLock = function', 'publicScope.run = function'));
        privateScope.keepArmingLock(response);
        return sent;
    };
    assert.deepEqual(relocks(LOCK_CAPABILITY, 0), ['lock', 1]);
    assert.deepEqual(relocks(LOCK_CAPABILITY, LOCKED), []);
    assert.deepEqual(relocks(LOCK_CAPABILITY, ARMED), []);
    assert.deepEqual(relocks(OTHER_CAPABILITIES, 0), []);
    assert.deepEqual(relocks(LOCK_CAPABILITY, 0, false), [], 'a poll that was never answered');
    assert.deepEqual(relocks(LOCK_CAPABILITY, 0, {}, ['lock']), [], 'the release of a disconnect is on its way');
    assert.match(read('../js/periodicStatusUpdater.js'), /MSPV2_INAV_STATUS, false, false, privateScope\.keepArmingLock\)/);
});

describe('Status tab', () => {
    /** The cells of the pre-arming checks with these flags */
    const checks = (armingFlags) => {
        const cells = {};
        const FC = run({}, `return { ${cut('../js/fc.js', 'getArmingFlags: function', 'hasArmingLock: function').replace(/,\s*\/\/[^{}]*$/, '')} };`);
        FC.CONFIG = { armingFlags };
        run({ FC, BitHelper, i18n: { getMessage: (key) => key }, $: (id) => ({ html: (text) => { cells[id] = text; } }) },
            `${cut('../tabs/setup.js', 'function updateArminFailure', '/*\n         * 1fps')} updateArminFailure();`);
        return cells;
    };

    test('the connection is a failed check, also while the board has not taken the lock', () => {
        for (const flags of [LOCKED, ARMED, 0]) {
            const cells = checks(flags);
            assert.match(cells['#reason-BLOCKED_CONFIGURATOR'], /Fail/i);
            assert.match(cells['#reason-BLOCKED_NAVIGATION_SAFETY'], /Pass/i);
        }
    });

    test('one of the two rows is shown, both have their text', () => {
        const messages = JSON.parse(read('../locale/en/messages.json'));
        const html = read('../tabs/setup.html');
        assert.match(read('../tabs/setup.js'), /\$\('\.arming-lock'\)\.toggle\(FC\.hasArmingLock\(\)\);\s*\$\('\.arming-lock-missing'\)\.toggle\(!FC\.hasArmingLock\(\)\);/);
        assert.match(html, /<tr class="arming-lock">\s*<td data-i18n="BLOCKED_CONFIGURATOR"><\/td><td id="reason-BLOCKED_CONFIGURATOR">/);
        assert.match(html, /<tr class="arming-lock-missing">\s*<td data-i18n="armingLockMissing">/);
        assert.ok(messages.BLOCKED_CONFIGURATOR.message && messages.armingLockMissing.message && messages.armingLockNotReleased.message);
    });

    test('the status bar names the flag', () => {
        const GUI_control = function () {};
        const texts = [];
        const element = { text: (text) => { texts.push(text); return element; } };
        run({ GUI_control, FC: { CONFIG: { armingFlags: LOCKED } }, i18n: { getMessage: () => '' }, $: () => element },
            cut('../js/gui.js', 'GUI_control.prototype.updateStatusBar', 'GUI_control.prototype.updateProfileChange'));
        new GUI_control().updateStatusBar();
        assert.ok(texts.includes('ARMING_DISABLED_CONFIGURATOR'), String(texts));
    });
});
