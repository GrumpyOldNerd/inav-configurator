#!/usr/bin/env node
/**
 * While saves are held (js/heldSaves.js) the pages neither show a profile the FC did not take
 * nor tell a calibration as done that never began.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileFunction } from 'node:vm';
import { cutLoose, read } from './helpers/cut.mjs';

// The handler given to .on(event, ...) after start, cut out of its source
function handler(source, start, env) {
    const from = source.indexOf(start);
    assert.ok(from >= 0, start);
    const end = '\n        });';
    const code = source.slice(from + start.length, source.indexOf(end, from) + end.length - 2);
    return compileFunction(`return ${code};`, Object.keys(env))(...Object.values(env));
}

test('the header shows the profile the FC has when a change is refused', () => {
    const main = read('js/configurator_main.js');
    for (const [start, field] of [["profile_e.on('change', ", 'profile'], ["batteryprofile_e.on('change', ", 'battery_profile']]) {
        for (const taken of [true, false]) {
            const select = { value: '2', val(v) { if (v === undefined) return this.value; this.value = v; } };
            handler(main, ` ${start}`, { $: (x) => x, tabHoldsFc: () => false, MSP: { send_message: () => taken }, MSPCodes: {}, FC: { CONFIG: { [field]: 0 } }, GUI: {}, i18n: {} }).call(select);
            assert.equal(select.value, taken ? '2' : 0, `${field}, taken: ${taken}`);
        }
    }
});

test('no calibration begins', () => {
    const tab = read('tabs/calibration.js');
    let asked = 0;
    const env = { mustWaitForSaves: () => { asked++; return true; } }; // anything else it touches throws
    cutLoose(tab, 'function calibrateNew() {', env, '\n    }')();
    for (const id of ['mag', 'opflow']) {
        const unused = () => { throw new Error('began'); };
        handler(tab, `$('#${id}_btn').on('click', `, { ...env, $: unused, FC: { hasCalibrationOrientationDetection: unused }, MSP: { send_message: unused }, MSPCodes: {}, logCalibrationStart: unused }).call({});
    }
    assert.equal(asked, 3);
});
