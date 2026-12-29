/**
 * The switch dialog of the radio wizard on a VTOL: a 3-position switch without the VTOL fill points to the VTOL switch
 * of the mode list (tabs/vtolSwitch.js), which holds the mixer profile modes. Expected values by hand.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate, tabSource, tabBlock } from './helpers/tabSource.mjs';

const due = (control, { vtol = true, offered = false } = {}) => {
    const calls = [];
    const result = evaluate([tabSource('radioWizardVtolSwitchHintDue')], {
        isVtolAircraft: () => vtol,
        vtolOffered: (...args) => { calls.push(args); return offered; },
        radioWizardTab: { knownIds: [1, 2] },
    }, `radioWizardVtolSwitchHintDue(${JSON.stringify(control)}, 'view')`);
    return { result, calls };
};

test('shown for a 3-position switch of a VTOL without the VTOL fill, else not', () => {
    assert.equal(due({ latching3: true }).result, true);
    assert.equal(due({ latching3: true }, { offered: true }).result, false);   // the VTOL fill and its note are there
    assert.equal(due({ latching3: true }, { vtol: false }).result, false);     // no VTOL
    assert.equal(due({ latching3: false }).result, false);                     // 2-position or 6-position switch
    assert.equal(due({}).result, false);                                       // a pot or slider
    // the fill is asked with the rows of the tab, as for its button
    assert.deepEqual(due({ latching3: true }).calls[0].slice(1), ['view', [1, 2]]);
});

test('in the switch dialog after the VTOL note, as a note; English text', () => {
    assert.match(tabBlock(/\$vtolNote\.appendTo\(\$box\);\s*showVtolNote\(\);\s*if \(radioWizardVtolSwitchHintDue\(control, computed\.view\)\) \{\s*\$\('<p class="note note_spacer">'\)\.text\(i18n\.getMessage\('auxiliaryRadioWizardVtolSwitchHint'\)\)/), /VtolSwitchHint/);
    const en = JSON.parse(readFileSync(new URL('../locale/en/messages.json', import.meta.url), 'utf8'));
    assert.match(en.auxiliaryRadioWizardVtolSwitchHint.message, /^VTOL: use the VTOL switch in the mode list of this tab .*choose the same channel for the VTOL switch\.$/);
});
