#!/usr/bin/env node
/**
 * Modes tab "Modes & Radio Wizard": stored state is normalized to safe defaults, the video system
 * preselection prefers the stored choice, then the FC's setting, then AUTO, and never a greyed-out
 * system, and MSP DisplayPort is detected from the serial port functions.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWizardState, pickVideoSystem, RADIO_WIZARD_TRANSMITTERS } from '../js/radioWizard.js';
import { videoSystemChoices, hasMspDisplayPort, hasLegacyDjiPort } from '../js/osdVideoSystems.js';

// Firmware order, inav/src/main/fc/settings.yaml:77 (table osd_video_system).
const VIDEO_TYPES = ['AUTO', 'PAL', 'NTSC', 'HDZERO', 'DJIWTF', 'AVATAR', 'BF43COMPAT', 'BFHDCOMPAT', 'DJI_NATIVE'];
const analog = videoSystemChoices(VIDEO_TYPES, false);
const displayPort = videoSystemChoices(VIDEO_TYPES, true);

test('nothing stored: wizard off, Horus style transmitter, FC setting for video, voice on', () => {
    assert.deepEqual(normalizeWizardState(undefined), { enabled: false, transmitter: 'horus', videoSystem: null, voice: true });
    assert.deepEqual(normalizeWizardState(null), { enabled: false, transmitter: 'horus', videoSystem: null, voice: true });
    assert.deepEqual(normalizeWizardState('garbage'), { enabled: false, transmitter: 'horus', videoSystem: null, voice: true });
});

test('stored state is kept, unknown transmitter and bad types fall back', () => {
    assert.deepEqual(
        normalizeWizardState({ enabled: true, transmitter: 'gx12', videoSystem: 'HDZERO', voice: false }),
        { enabled: true, transmitter: 'gx12', videoSystem: 'HDZERO', voice: false });
    assert.deepEqual(
        normalizeWizardState({ enabled: 'yes', transmitter: 'taranis', videoSystem: 3, voice: 0 }),
        { enabled: false, transmitter: 'horus', videoSystem: null, voice: true });
});

test('transmitter list: Horus style first (default), then RadioMaster GX12 and Pocket', () => {
    assert.deepEqual(RADIO_WIZARD_TRANSMITTERS.map((tx) => tx.label), ['Horus style (X10S / TX16S)', 'RadioMaster GX12', 'RadioMaster Pocket']);
});

test('video system: FC setting when selectable, else AUTO', () => {
    assert.equal(pickVideoSystem(analog, null, 2).name, 'NTSC');
    assert.equal(pickVideoSystem(analog, null, 3).name, 'AUTO'); // HDZERO greyed out without DisplayPort
    assert.equal(pickVideoSystem(analog, null, undefined).name, 'AUTO');
    // AUTO is preferred by name, not because it happens to be first in the list
    const autoNotFirst = [{ type: 0, name: 'PAL', enabled: true }, { type: 1, name: 'AUTO', enabled: true }];
    assert.equal(pickVideoSystem(autoNotFirst, null, 7).name, 'AUTO');
});

test('video system: stored choice wins while selectable, a greyed-out stored one is ignored', () => {
    assert.equal(pickVideoSystem(analog, 'PAL', 2).name, 'PAL');
    assert.equal(pickVideoSystem(analog, 'AVATAR', 2).name, 'NTSC');
    assert.equal(pickVideoSystem(displayPort, 'AVATAR', 3).name, 'AVATAR');
});

test('video system with DisplayPort: AUTO is greyed out, so FC HD setting, else first selectable (PAL)', () => {
    assert.equal(pickVideoSystem(displayPort, null, 8).name, 'DJI_NATIVE');
    assert.equal(pickVideoSystem(displayPort, null, 0).name, 'PAL');
    assert.equal(pickVideoSystem([], null, 0), null);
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
