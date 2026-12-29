#!/usr/bin/env node
/** The name of this build: its firmware files, and the firmware told from the official 10.0.0 by MSP_BUILD_INFO. */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isBetaFirmware } from '../js/unofficialBeta.js';
import { parseFilename, splitVariant } from '../js/firmwareReleases.js';
import { loadRealMspStack } from './helpers/realMspStack.mjs';

const FC = { CONFIG: { flightControllerVersion: '10.0.0' } };
const { mspHelper, MSPCodes } = await loadRealMspStack(import.meta.url, 'unofficial-beta.test.mjs', 'unofficial-beta-', FC);

test('firmware file names', () => {
    assert.deepEqual(parseFilename('inav-grumpys-unofficial-beta-with-servotester_10.0.0_TBS_LUCID_H7.hex'),
        { target_id: 'TBS_LUCID_H7', target: 'TBS LUCID H7', format: 'hex', variant: 'with-servotester' });
    assert.deepEqual(splitVariant('inav-grumpys-unofficial-beta_10.0.0_MATEKF405.hex'), { variant: 'firmware-only', standardName: 'inav_10.0.0_MATEKF405.hex' });
    assert.deepEqual(splitVariant('inav_10.0.0_MATEKF405.hex'), { variant: 'firmware-only', standardName: 'inav_10.0.0_MATEKF405.hex' });
});

test('only the source revision of the beta counts as the beta', () => {
    const buildInfo = (text) => {
        mspHelper.processData({ code: MSPCodes.MSP_BUILD_INFO, message_buffer: Uint8Array.from(Buffer.from(text)).buffer, message_length_expected: text.length, callbacks: [], unsupported: 0 });
        return [FC.CONFIG.buildInfo, isBetaFirmware(FC.CONFIG)];
    };
    assert.deepEqual(buildInfo('Dec 27 202614:48:42d4493bd7'), ['Dec 27 2026 14:48:42', true]);
    assert.deepEqual(buildInfo('Dec 31 202612:00:000123abcd'), ['Dec 31 2026 12:00:00', false]);
    assert.deepEqual(buildInfo('Dec 31 202612:00:00'), ['Dec 31 2026 12:00:00', false]);
    assert.equal(isBetaFirmware({ flightControllerVersion: '10.0.0' }), false);
});
