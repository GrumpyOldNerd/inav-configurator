#!/usr/bin/env node
/**
 * The dialog of a switch in the radio wizard on a VTOL: the VTOL switch of the mode list (tabs/vtolSwitch.js) runs the
 * transition, the button "Set Up Manual VTOL Switch" fills in the modes for a switch run by hand. Only one of them at a time.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate, tabSource, tabBlock } from './helpers/tabSource.mjs';

const HINT = 'auxiliaryRadioWizardVtolSwitchHint';
const SET = 'auxiliaryRadioWizardVtolSwitchSet';

const ways = ({ set, vtol = true, offered = true, latching3 = true }) => {
    const { button, note } = evaluate([tabSource('radioWizardVtolWays')], {
        vtolSwitch: { isSet: () => set, shows: () => vtol }, vtolOffered: () => offered, radioWizardTab: { knownIds: [1, 2] },
    }, `radioWizardVtolWays({ latching3: ${latching3} }, 'view')`);
    return [button, note];
};

test('no automatic VTOL switch: the button and both ways', () => {
    assert.deepEqual(ways({ set: false }), [true, HINT]);
    // another switch has the modes already, or this one has others
    assert.deepEqual(ways({ set: false, offered: false }), [false, null]);
});

test('the automatic VTOL switch set, saved or only chosen: no button, and why', () => {
    assert.deepEqual(ways({ set: true }), [false, SET]);
    assert.deepEqual(ways({ set: true, offered: false }), [false, SET]);
});

test('not read, no VTOL, another kind of switch', () => {
    assert.deepEqual(ways({ set: null }), [false, null]);
    // the FC has the modes (a second mixer profile), but nothing says VTOL: the button as before, no text
    assert.deepEqual(ways({ set: false, vtol: false }), [true, null]);
    assert.deepEqual(ways({ set: true, offered: false, latching3: false }), [false, null]);
});

test('the dialog asks it for the button and the note', () => {
    assert.ok(tabBlock(/if \(multirotorFirst !== null && vtolWays\.button\) \{\s*addFill\('auxiliaryRadioWizardControlVtol'/));
    assert.ok(tabBlock(/const vtolWays = radioWizardVtolWays\(control, computed\.view\);/));
    // filled in by hand: the text about the two ways goes, the one about the modes comes
    assert.ok(tabBlock(/\$vtolWays\.toggle\(multirotorFirst !== null && vtolWays\.note !== null && !\(manual && vtolWays\.button\)\)/));
    const en = JSON.parse(readFileSync(new URL('../locale/en/messages.json', import.meta.url), 'utf8'));
    assert.equal(en.auxiliaryRadioWizardControlVtol.message, 'Set Up Manual VTOL Switch');
    assert.match(en[HINT].message, /Automatic transition \(default\).*Manual transition/);
    assert.match(en[SET].message, /delete the VTOL switch in the mode list and save first/);
    ['auxiliaryRadioWizardVtolNote', 'auxiliaryRadioWizardVtolNoteSwapped'].forEach((key) => assert.match(en[key].message, /tilt rotor do not flip straight through to hover/));
});
