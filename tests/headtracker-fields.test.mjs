#!/usr/bin/env node
/**
 * Head tracking of the DJI goggles (inav#12291): the port function sits on bit 13, every text of the
 * Configuration tab's head tracker box and of the port function exists in English and German, and the
 * extra rows start hidden, so that nothing but the info icons is new with another type.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
// The real helper; of its imports only the bit helper matters here
const source = read('js/serialPortHelper.js')
    .replace("import FC from './fc';", 'const FC = {};')
    .replace("import i18n from './localization';", 'const i18n = {};')
    .replace("import BitHelper from './bitHelper';", `import BitHelper from '${url(read('js/bitHelper.js'))}';`);
const { default: serialPortHelper } = await import(url(source));
const LOCALES = ['en', 'de'].map((l) => [l, JSON.parse(read(`locale/${l}/messages.json`))]);
const html = read('tabs/configuration.html');
const start = html.indexOf('config-headtracker');
const box = html.slice(start, html.indexOf('config-section', start));
const ROWS = box.split('<div class="number').slice(1);
const rowOf = (setting) => ROWS.find((r) => r.includes(`data-setting="${setting}"`));

test('HEADTRACKER_SBUS is bit 13 (8192) and survives the way there and back', () => {
    assert.equal(serialPortHelper.functionsToMask(['HEADTRACKER_SBUS']), 8192);
    assert.deepEqual(serialPortHelper.maskToFunctions(8192), ['HEADTRACKER_SBUS']);
});

test('HEADTRACKER_SBUS: own hardware UART, one port only, speed not from the Ports tab', () => {
    const rule = serialPortHelper.getRuleByName('HEADTRACKER_SBUS');
    for (const key of ['isUnique', 'hardwareUartOnly', 'soleFunction', 'singlePort', 'lockedBaud']) {
        assert.equal(rule[key], true, key);
    }
});

test('every text of the box and of the port function is there in English and German', () => {
    const keys = [...box.matchAll(/data-i18n(?:_title)?="([^"]+)"/g)].map((m) => m[1]);
    keys.push('portsFunction_HEADTRACKER_SBUS', 'portsHeadtrackerSbusBaudIgnored',
        'PAN', 'TILT', 'ROLL', 'PAN_TILT', 'PAN_ROLL', 'TILT_ROLL', 'ALL');
    assert.ok(keys.length > 20);
    for (const [name, texts] of LOCALES) {
        assert.deepEqual(keys.filter((k) => !texts[k]?.message), [], name);
    }
});

test('the rows of DJI_RC and SBUS start hidden, type and ratios do not', () => {
    for (const setting of ['headtracker_yaw_channel', 'headtracker_pitch_channel', 'headtracker_roll_channel']) {
        assert.match(rowOf(setting), /^ headtracker-channel-fields" hidden>/, setting);
    }
    for (const setting of ['headtracker_sbus_mode', 'headtracker_reverse']) {
        assert.match(rowOf(setting), /^ sbus-mode-setting" hidden>/, setting);
    }
    for (const setting of ['headtracker_type', 'headtracker_pan_ratio', 'headtracker_tilt_ratio', 'headtracker_roll_ratio']) {
        assert.match(rowOf(setting), /^">/, setting);
    }
    assert.equal(ROWS.length, 9);
});
