#!/usr/bin/env node
/**
 * Servo tester: what connecting does with a board that cannot run the tester,
 * has firmware without it, or has nothing but the tester on it.
 *
 * MSP_BOARD_INFO capabilities: bit 3 = the target cannot run the servo tester,
 * bit 4 = servo tester only firmware. Bits 0 to 2 are older and say nothing here.
 *
 * js/serial_backend.js pulls in the whole app, so the functions under test are
 * cut out of the real source and run against stubs.
 */

import { test, describe, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isServoTesterUnsupportedByTarget, isServoTesterOnlyFirmware } from '../js/servoTester.js';

const source = readFileSync(new URL('../js/serial_backend.js', import.meta.url), 'utf8');

function cut(from, to) {
    const start = source.indexOf(from);
    const end = source.indexOf(to, start);
    assert.ok(start !== -1 && end !== -1, `"${from}" to "${to}" not found in js/serial_backend.js. Update the test anchors.`);
    return source.slice(start, end);
}
const functions = cut('privateScope.onValidFirmware = function', 'privateScope.onInvalidFirmwareVariant = function')
    + cut('privateScope.onClosed = function', 'publicScope.read_serial = function');

const OTHER_BITS = 0b00111;
const TARGET_UNSUPPORTED = 0b01000;
const TESTER_ONLY = 0b10000;

test('the two capability bits', () => {
    for (const [capabilities, unsupported, testerOnly] of [[0, false, false], [7, false, false], [8, true, false], [16, false, true], [23, false, true]]) {
        assert.equal(isServoTesterUnsupportedByTarget(capabilities), unsupported);
        assert.equal(isServoTesterOnlyFirmware(capabilities), testerOnly);
    }
});

describe('connecting', () => {
    let alerts;
    let sent;
    let events;
    let hidden;
    let confirmed;
    let stopped;
    let GUI;
    let privateScope;

    beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
    afterEach(() => mock.timers.reset());

    /** A board with these capabilities; tester: its MSP2_INAV_SERVO_TESTER answer, null if it has none */
    function board(capabilities, tester, servoTester, motors = 1) {
        alerts = [];
        confirmed = null;
        stopped = [];
        sent = [];
        events = [];
        hidden = [];
        privateScope = {
            servoTester: { requested: false, rebootSent: false, active: false, ...servoTester },
            onConnect: () => events.push('connected'),
            toggleForServoTester() {},
            confirmServoTester: (key, answer) => { confirmed = { key, answer }; },
        };
        GUI = { connected_to: 'COM3', log() {}, defaultAllowedTabsWhenConnected: [], handleReconnect: () => events.push('reconnect') };
        const FC = { hasArmingLock: () => false, MOTOR_RULES: { getNumberOfConfiguredMotors: () => sent.at(-1) === 'MSP2_COMMON_MOTOR_MIXER' ? motors : NaN }, CONFIG: { capabilities, uid: [0, 0, 0] }, SERVO_TESTER: { supported: false } };
        const stubs = {
            privateScope, FC,
            isServoTesterUnsupportedByTarget, isServoTesterOnlyFirmware,
            CONFIGURATOR: {},
            MSPCodes: new Proxy({}, { get: (_target, name) => name }),
            MSP: {
                send_message(code, _data, _sent, callback) {
                    sent.push(code);
                    if (code === 'MSP2_INAV_SERVO_TESTER' && tester) {
                        FC.SERVO_TESTER = { supported: true, ...tester };
                    }
                    callback();
                },
            },
            GUI,
            i18n: { getMessage: key => key },
            dialog: { alert: message => alerts.push(message) },
            checkHeldSaves: () => new Promise(() => {}),
            update: { firmwareVersion() {} },
            timeout: { add() {}, remove: name => stopped.push(name) },
            $: selector => ({
                trigger: () => events.push('click ' + selector),
                hide: () => hidden.push(selector),
                show() {},
            }),
        };
        new Function(...Object.keys(stubs), functions)(...Object.values(stubs));
    }

    const DISCONNECT = 'click #connectbutton a.connect';
    const OPEN_TESTER = 'click #tabs ul.mode-connected .tab_servo_tester a';

    test('Connect: firmware with or without the tester connects normally', () => {
        for (const capabilities of [0, OTHER_BITS, OTHER_BITS | TARGET_UNSUPPORTED]) {
            board(capabilities, null);
            privateScope.onValidFirmware();
            assert.deepEqual(events, ['connected']);
            assert.deepEqual(alerts, []);
        }
    });

    test('the defaults dialog left open by an earlier connection closes in the tester, not on a normal connect', () => {
        board(OTHER_BITS, { active: true }, { requested: true, rebootSent: true });
        privateScope.onValidFirmware();
        assert.deepEqual(events, [OPEN_TESTER, 'connected']);
        assert.ok(hidden.includes('#defaults-wrapper'));

        board(OTHER_BITS, null);
        privateScope.onValidFirmware();
        assert.ok(!hidden.includes('#defaults-wrapper'));
    });

    test('Connect: servo tester only firmware is disconnected with a message', () => {
        board(OTHER_BITS | TESTER_ONLY, { active: true });
        privateScope.onValidFirmware();
        assert.deepEqual(events, [DISCONNECT]);
        assert.deepEqual(alerts, ['servoTesterOnlyFirmware']);
    });

    test('Servo Tester: a target that cannot run it', () => {
        board(OTHER_BITS | TARGET_UNSUPPORTED, null, { requested: true });
        privateScope.onValidFirmware();
        assert.deepEqual(events, [DISCONNECT]);
        assert.deepEqual(alerts, ['servoTesterTargetNotSupported']);
        assert.ok(!sent.includes('MSP2_INAV_SERVO_TESTER_REBOOT'));
    });

    test('Servo Tester: firmware without it', () => {
        board(OTHER_BITS, null, { requested: true });
        privateScope.onValidFirmware();
        assert.deepEqual(events, [DISCONNECT]);
        assert.deepEqual(alerts, ['servoTesterNotSupported']);
    });

    describe('without motor rules the firmware cannot keep the ESC outputs free', () => {
        beforeEach(() => {
            board(OTHER_BITS, { active: false }, { requested: true }, 0);
            privateScope.onValidFirmware();
            assert.equal(confirmed.key, 'servoTesterConfirmNoMixer');
            assert.deepEqual(events, []);
            assert.ok(!sent.includes('MSP2_INAV_SERVO_TESTER_REBOOT'));
            assert.deepEqual(stopped, ['connecting'], 'it would disconnect 10 s after the connection was opened');
        });

        test('Yes reboots into the tester', () => {
            confirmed.answer(true);
            assert.deepEqual(events, ['reconnect']);
            assert.equal(sent.at(-1), 'MSP2_INAV_SERVO_TESTER_REBOOT');
            assert.equal(privateScope.servoTester.rebootSent, true);
        });

        test('No disconnects', () => {
            confirmed.answer(false);
            assert.deepEqual(events, [DISCONNECT]);
            assert.equal(privateScope.servoTester.requested, false);
            assert.ok(!sent.includes('MSP2_INAV_SERVO_TESTER_REBOOT'));
        });

        test('nothing happens once the cable is pulled', () => {
            GUI.connected_to = false;
            for (const answer of [true, false]) {
                confirmed.answer(answer);
                assert.deepEqual(events, []);
            }
            assert.ok(!sent.includes('MSP2_INAV_SERVO_TESTER_REBOOT'));
        });
    });

    test('with motor rules it starts without a second question', () => {
        board(OTHER_BITS, { active: false }, { requested: true }, 1);
        privateScope.onValidFirmware();
        assert.equal(confirmed, null);
        assert.deepEqual(events, ['reconnect']);
    });

    for (const [name, capabilities, reminders] of [
        ['firmware with servo tester', OTHER_BITS, []],
        ['servo tester only firmware', OTHER_BITS | TESTER_ONLY, ['servoTesterOnlyReminder']],
    ]) {
        test(`Servo Tester: ${name} reboots, opens the tester and leaves it with ${reminders.length} reminder`, () => {
            board(capabilities, { active: true }, { requested: true });
            privateScope.onValidFirmware();
            assert.deepEqual(events, ['reconnect']);
            assert.equal(sent.at(-1), 'MSP2_INAV_SERVO_TESTER_REBOOT');

            privateScope.onValidFirmware();
            assert.deepEqual(events, ['reconnect', OPEN_TESTER, 'connected']);

            privateScope.leaveServoTester(() => privateScope.onClosed(true));
            assert.equal(sent.at(-1), 'MSP_SET_REBOOT');
            mock.timers.tick(1000);
            assert.deepEqual(alerts, reminders);

            // Said once, not again when the next connection closes
            privateScope.onClosed(true);
            mock.timers.tick(1000);
            assert.deepEqual(alerts, reminders);
        });
    }
});

test('the confirmation starts the tester on Yes only, and not over another connection', () => {
    const run = (connected, ...buttons) => {
        const clicks = {};
        let options;
        const texts = [];
        let home = 'body';
        const modal = {
            isOpen: false, setTitle: () => modal, open() { modal.isOpen = true; home = 'modal'; }, destroy() { assert.equal(home, 'body'); },
            close() {
                if (!modal.isOpen) return;
                options.onClose();
                assert.equal(home, 'body', 'the dialog is out of the wrapper, tabs remove that');
                modal.isOpen = false;
                options.onCloseComplete();
            }
        };
        const GUI = { connected_to: false, connecting_to: false };
        const privateScope = { servoTester: { requested: false, rebootSent: true }, starts: 0, reConnect: () => privateScope.starts++ };
        const stubs = {
            GUI, privateScope, i18n: { getMessage: key => key }, jBox: function (_type, given) { created++; options = given; return modal; },
            $: selector => ({ html: text => texts.push(text), on: (_, handler) => { clicks[selector] = handler; }, css() { return this; }, appendTo(where) { home = where; } }),
        };
        let created = 0;
        new Function(...Object.keys(stubs), cut("const servoTesterContent = ", 'privateScope.reConnect = function'))(...Object.values(stubs));
        clicks['#servotesterbutton a.connect']();
        GUI.connected_to = connected;
        buttons.forEach(button => button === 'x' ? modal.close() : clicks[`#servotester-${button}`]());
        assert.equal(modal.isOpen, false);
        assert.deepEqual(texts, ['servoTesterConfirm']);
        assert.deepEqual(privateScope.servoTester, privateScope.starts ? { requested: true, rebootSent: false } : { requested: false, rebootSent: true });
        const { starts } = privateScope;
        clicks['#servotesterbutton a.connect']();
        assert.equal(created, 2, 'a new modal, the wrapper of the first may be gone');
        return starts;
    };
    assert.equal(run(false, 'yes'), 1);
    assert.equal(run(false, 'no'), 0);
    assert.equal(run(false, 'no', 'yes'), 0, 'while the modal fades out');
    assert.equal(run(false, 'yes', 'yes'), 1, 'a double click');
    assert.equal(run(false, 'x', 'yes'), 0, 'closed with the title button');
    assert.equal(run('COM3', 'yes'), 0);
});

test('a disconnect before the first tab opened does not fail: it passes no callback', () => {
    const gui = readFileSync(new URL('../js/gui.js', import.meta.url), 'utf8');
    const start = gui.indexOf('GUI_control.prototype.tab_switch_cleanup = ');
    const anything = new Proxy(() => {}, { get: () => anything });
    const stubs = { GUI_control: class {}, MSP: anything, mspQueue: anything, mspDeduplicationQueue: anything, interval: anything };
    new Function(...Object.keys(stubs), gui.slice(start, gui.indexOf('\n};', start) + 3))(...Object.values(stubs));
    const GUI = new stubs.GUI_control();
    GUI.tab_switch_cleanup();
    let called = 0;
    GUI.tab_switch_cleanup(() => called++);
    assert.equal(called, 1);
});

test('the note without a mixer names the ESC outputs, the ESCs and the propellers', () => {
    const { message } = JSON.parse(readFileSync(new URL('../locale/en/messages.json', import.meta.url), 'utf8')).servoTesterConfirmNoMixer;
    for (const part of ['No mixer is set up', 'ESC outputs are not protected', 'Unplug every ESC', 'remove the propellers', 'set up the mixer first']) {
        assert.ok(message.includes(part), part);
    }
});

test('Demo mode: the reboot into the tester keeps the SITL process, every other connect starts a new one', () => {
    const calls = [];
    const anything = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => '' : anything, apply: () => anything });
    const GUI = { connected_to: false, connecting_to: false, log() {}, tab_switch_cleanup() {}, defaultAllowedTabsWhenDisconnected: [] };
    const privateScope = {
        servoTester: {},
        $port: { val: () => 'sitl-demo', find: () => ({ data: () => ({}) }), prop() {} },
        $baud: anything, ltmProtocolGate: anything, sensor_status() {},
    };
    const stubs = {
        window: { addEventListener() {} }, FC: { hasArmingLock: () => false }, GUI, privateScope, publicScope: {}, $: anything, i18n: anything, MSP: anything, timeout: anything, interval: anything,
        mspQueue: anything, mspDeduplicationQueue: anything, javascriptProgrammingTab: {}, PortHandler: { selected_port_name: () => 'sitl-demo' },
        groundstation: { isActivated: () => false }, console: { log() {} }, setTimeout: code => code(),
        CONFIGURATOR: { connection: { connect: () => calls.push('connect'), disconnect() {} } },
        SITLProcess: { start: () => calls.push('start'), stop: () => calls.push('stop') },
    };
    const reConnect = cut('privateScope.reConnect = function', 'PortHandler.initialize();');
    new Function(...Object.keys(stubs), reConnect)(...Object.values(stubs));

    const toggle = (servoTester, connected) => {
        calls.length = 0;
        privateScope.servoTester = servoTester;
        GUI.connected_to = connected;
        GUI.connecting_to = false;
        privateScope.reConnect();
        return calls.join(' ');
    };
    const rebooting = { requested: true, rebootSent: true, active: false };
    assert.match(toggle({ requested: true, rebootSent: false, active: false }, false), /^stop start/);
    assert.equal(toggle(rebooting, 'sitl-demo'), '');
    assert.equal(toggle(rebooting, false), 'connect');
    assert.equal(toggle({ requested: true, rebootSent: true, active: true }, 'sitl-demo'), 'stop');
    assert.match(toggle({ requested: false, rebootSent: true, active: false }, false), /^stop start/);
});
