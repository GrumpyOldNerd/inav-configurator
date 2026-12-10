#!/usr/bin/env node
/**
 * Modes tab "Modes & Radio Wizard": stored state is normalized to safe defaults, and MSP DisplayPort is
 * detected from the serial port functions.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWizardState, RADIO_WIZARD_TRANSMITTERS } from '../js/radioWizard.js';
import { hasMspDisplayPort, hasLegacyDjiPort } from '../js/osdVideoSystems.js';

test('nothing stored: wizard off, Horus style transmitter, voice on', () => {
    assert.deepEqual(normalizeWizardState(undefined), { enabled: false, transmitter: 'horus', voice: true });
    assert.deepEqual(normalizeWizardState(null), { enabled: false, transmitter: 'horus', voice: true });
    assert.deepEqual(normalizeWizardState('garbage'), { enabled: false, transmitter: 'horus', voice: true });
});

test('stored state is kept, unknown transmitter and bad types fall back, the video system of earlier versions is dropped', () => {
    assert.deepEqual(
        normalizeWizardState({ enabled: true, transmitter: 'gx12', videoSystem: 'HDZERO', voice: false }),
        { enabled: true, transmitter: 'gx12', voice: false });
    assert.deepEqual(
        normalizeWizardState({ enabled: 'yes', transmitter: 'taranis', videoSystem: 3, voice: 0 }),
        { enabled: false, transmitter: 'horus', voice: true });
});

test('transmitter list: Horus style first (default), then RadioMaster GX12 and Pocket, then the beta transmitters', () => {
    assert.deepEqual(RADIO_WIZARD_TRANSMITTERS.map((tx) => tx.label), ['Horus style (X10S / TX16S)', 'RadioMaster GX12', 'RadioMaster Pocket',
        'RadioMaster TX16S Mark III', 'RadioMaster TX15', 'Jumper T15 / T15 Pro / T15-H7', 'RadioMaster Boxer']);
});

test('MSP DisplayPort is detected from any serial port function list', () => {
    assert.equal(hasMspDisplayPort([{ functions: ['MSP'] }, { functions: ['GPS', 'MSP_DISPLAYPORT'] }]), true);
    assert.equal(hasMspDisplayPort([{ functions: ['MSP'] }, { functions: ['DJI_FPV'] }]), false);
    assert.equal(hasLegacyDjiPort([{ functions: ['MSP'] }, { functions: ['DJI_FPV'] }]), true);
    assert.equal(hasLegacyDjiPort([{ functions: ['MSP_DISPLAYPORT'] }]), false);
    assert.equal(hasLegacyDjiPort(undefined), false);
    assert.equal(hasMspDisplayPort([]), false);
    assert.equal(hasMspDisplayPort(undefined), false);
});
