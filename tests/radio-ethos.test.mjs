#!/usr/bin/env node
/**
 * Ethos transmitters in the Modes & Radio Wizard (js/radioSetup/radios.js ETHOS_RADIOS), shown as work in progress:
 *   - rows: ids, order, labels, inventories, no EdgeTX board; lookups;
 *   - drawings: through the per-drawing audit of tests/radio-avatar-drawings.test.mjs (it runs over these rows too),
 *     here the avatar of the template the wizard draws;
 *   - templates (js/radioSetup/rowTemplates.js ethosTemplate()): avatar, switch table and Model dropdown, no model file;
 *   - the tab: own group in the Transmitter dropdown, the five buttons of the model row shown and locked, the note,
 *     every action refused (also by keyboard through runRadioWizardAction(), a stored choice or a model file naming an
 *     Ethos radio); EdgeTX rows as before.
 *
 * Expected values written by hand, never computed with the code under test:
 *   ids in the order maker, then name (case-insensitive; ' ' before '/' before 'R'): x18, x20pro, x20, x20r, xe,
 *   twxlite, x14, kavan_v15, kavan_v20.
 *   X20 row: SA-SE 3POS, SF 2POS, SG 3POS, SH SI SJ TOGGLE, SW1-SW6 function buttons; P1 P2 pots (printed S1, S2,
 *   drawings/x20.js), SL1-SL3 sliders. XE row: SA 3POS, SB 2POS, SD SE 3POS, SH TOGGLE, SI SK SL 3POS; P1-P4, SL1-SL4
 *   (SL1, SL2 printed L1, L2, drawings/xe.js).
 *   Core proposal (customRadios.js effectiveCore()): ARM the first latching 2-position switch by name, stabilisation the
 *   first 3-position switch, RTH the next one: X20 SF / SA / SB, XE SB / SA / SD, Twin X Lite SC / SA / SB.
 *   Channels: CH5 ARM, CH6 stabilisation, CH7 RTH; X20 FC ranges: ARM SF Down 1500-2100 on CH5 (aux 0), ANGLE SA Up
 *   900-1250 and MANUAL SA Down 1750-2100 on CH6 (aux 1), NAV RTH SB Down 1750-2100 on CH7 (aux 2); box ids ARM 0,
 *   ANGLE 1, NAV RTH 10, MANUAL 12.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    RADIOS, ETHOS_RADIOS, TEMPLATES, PROFILES, BOX, MODES, isEthosRadio, radioById, radioForBoard, radioTemplateId, radioModelBoard,
    registerRowTemplates, unregisterRowTemplates, templateWithoutPresets, normalizeKnobs, planAdjustments, planOsdLayouts, platformProfile,
    wizardPlatform,
} from '../js/radioSetup/index.js';
import { TEMPLATE_RADIO_BOARDS } from '../js/radioSetup/radioSd.js';
import { radioDrawing } from '../js/radioSetup/drawings/index.js';
import { normalizeWizardState } from '../js/radioWizard.js';
import { wizardModelPreset } from '../js/radioWizard.js';
import { normalizeWizardSetup, planApply } from '../js/radioWizardPanel.js';
import { assignmentModel, presetModel, checkStoredRanges } from '../js/radioWizardKnobs.js';
import { presetUsedSwitches, servoChannelConflicts } from '../js/radioWizardPreset.js';
import { normalizeCustomModels, linkCustoms, customModelName, modelChoices, saveCustom, customNameText, lostChanges } from '../js/radioWizardCustom.js';
import { presetChangesOf } from '../js/radioWizardEdit.js';
import {
    MODEL_FILE_FORMAT, MODEL_FILE_VERSION, modelFileData, serializeModelFile, parseModelFile, resolveModelFile, applyModelFile, readModelFile,
} from '../js/radioWizardFile.js';
import { buildAvatarModel } from '../js/radioAvatar.js';
import { renderAvatarSvg } from '../js/radioAvatarSvg.js';
import { auditSvg } from './helpers/avatarAudit.mjs';
import { TEXTS } from './helpers/avatarCheck.mjs';
import { tabSource as source, tabBlock as block, evaluate } from './helpers/tabSource.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const messages = JSON.parse(read('locale/en/messages.json'));
const text = (key, params = []) => params.reduce((t, p, i) => t.replaceAll(`$${i + 1}`, p), messages[key]?.message ?? `no text ${key}`);

const IDS = ['x18', 'x20pro', 'x20', 'x20r', 'xe', 'twxlite', 'x14', 'kavan_v15', 'kavan_v20'];
const FC_INPUT = { servoChannels: [], conditionChannels: [], triggerChannels: [], reservedChannels: [], linkChannels: 12 };
const inventory = (id) => TEMPLATES[id].inventory.filter((e) => e.type !== 'trim').map((e) => `${e.name}:${e.type}`);
const state = (more = {}) => ({
    transmitter: 'horus', model: 'assignment', ...more,
    setup: linkCustoms(normalizeWizardSetup(more.setup || {}), normalizeCustomModels({})),
    knobs: normalizeKnobs({}),
    customs: normalizeCustomModels({}),
});

before(() => { registerRowTemplates(); });
after(() => { unregisterRowTemplates(); });

describe('Ethos rows (radios.js ETHOS_RADIOS)', () => {
    test('nine rows in the order of maker and name, ids unique and none of an EdgeTX row or a radio of the pilot\'s own', () => {
        assert.deepEqual(ETHOS_RADIOS.map((r) => r.id), IDS);
        const edgetx = new Set(RADIOS.map((r) => r.id));
        IDS.forEach((id) => {
            assert.equal(edgetx.has(id), false, id);
            assert.equal(id.startsWith('own-'), false, id);
        });
        for (let i = 1; i < ETHOS_RADIOS.length; i++) {
            const key = (r) => `${r.maker.toUpperCase()}|${r.label.toUpperCase()}`;
            assert.ok(key(ETHOS_RADIOS[i - 1]) < key(ETHOS_RADIOS[i]), ETHOS_RADIOS[i].id);
        }
        ETHOS_RADIOS.forEach((r) => assert.ok(r.label.startsWith(r.maker), r.id));
        assert.equal(radioById('x20').label, 'FrSky Tandem X20/X20S/X20 HD');
        assert.equal(radioById('kavan_v15').label, 'KAVAN V15');
    });

    test('marked Ethos; no template, family, colour or EdgeTX board of their own', () => {
        ETHOS_RADIOS.forEach((r) => {
            assert.deepEqual([r.system, r.template, r.family, r.color, r.variants], ['ethos', null, null, null, []], r.id);
            assert.ok(r.targets.length > 0, r.id);
        });
        assert.deepEqual(radioById('x20').targets, ['X20', 'X20S', 'X20HD', 'X20SHD']);
        assert.ok(Object.isFrozen(ETHOS_RADIOS) && Object.isFrozen(ETHOS_RADIOS[0]) && Object.isFrozen(ETHOS_RADIOS[0].switches));
    });

    test('X20 and XE inventories as written by hand', () => {
        assert.deepEqual(radioById('x20').switches, [
            'SA:3POS', 'SB:3POS', 'SC:3POS', 'SD:3POS', 'SE:3POS', 'SF:2POS', 'SG:3POS', 'SH:TOGGLE', 'SI:TOGGLE', 'SJ:TOGGLE',
            'SW1:FS', 'SW2:FS', 'SW3:FS', 'SW4:FS', 'SW5:FS', 'SW6:FS',
        ]);
        assert.deepEqual(radioById('x20').pots, ['P1:POT', 'P2:POT', 'SL1:SLIDER', 'SL2:SLIDER', 'SL3:SLIDER']);
        assert.deepEqual(radioById('xe').switches, ['SA:3POS', 'SB:2POS', 'SD:3POS', 'SE:3POS', 'SH:TOGGLE', 'SI:3POS', 'SK:3POS', 'SL:3POS',
            'SW1:FS', 'SW2:FS', 'SW3:FS', 'SW4:FS', 'SW5:FS', 'SW6:FS']);
        assert.deepEqual(radioById('xe').pots, ['P1:POT', 'P2:POT', 'P3:POT', 'P4:POT', 'SL1:SLIDER', 'SL2:SLIDER', 'SL3:SLIDER', 'SL4:SLIDER']);
    });

    test('lookups: found by id, never by a board; isEthosRadio() only for these rows', () => {
        IDS.forEach((id) => {
            assert.equal(radioById(id).id, id);
            assert.equal(isEthosRadio(id), true, id);
            assert.equal(radioForBoard(id), null, id);
            // an Ethos target may be named like an EdgeTX board (T14: the Jumper T14), it still finds no Ethos row
            radioById(id).targets.forEach((t) => assert.equal(isEthosRadio(radioForBoard(t)?.id), false, `${id} ${t}`));
            assert.equal(radioModelBoard(id), null, id);
        });
        ['horus', 'x9d', 'tx16s', 'own-abc', 'x10', '', null, undefined, 'toString'].forEach((id) => assert.equal(isEthosRadio(id), false, String(id)));
        // the EdgeTX list stays as it was
        assert.equal(RADIOS.length, 45);
    });

    test('a stored choice of an Ethos row is kept (shown, its buttons locked by the tab)', () => {
        assert.equal(normalizeWizardState({ transmitter: 'x20' }).transmitter, 'x20');
        assert.equal(normalizeWizardState({ transmitter: 'kavan_v20' }).transmitter, 'kavan_v20');
    });

    test('every row has a drawing with a front and a shoulder (XE: front only), sources without private notes', () => {
        IDS.forEach((id) => {
            const d = radioDrawing(id);
            assert.ok(d && d.front, id);
            assert.equal(d.top === null, id === 'xe', id);
            const file = read(`js/radioSetup/drawings/${id}.js`);
            assert.doesNotMatch(file, /radio-setup|FUNKEN|avatar-refs|facts\.json|inventory\.json|Henrik|20\d\d-\d\d|\d\d\.\d\d\.20\d\d/, id);
        });
    });
});

describe('templates of the Ethos rows', () => {
    test('a generated template each, without model file, board or SD card; marked ethos', () => {
        IDS.forEach((id) => {
            const t = TEMPLATES[id];
            assert.equal(radioTemplateId(id), id, id);
            assert.deepEqual([t.ethos, t.generated, t.custom, t.noModelFile, t.edgetxRadioBoard], [true, true, true, true, null], id);
            assert.equal(TEMPLATE_RADIO_BOARDS[id], undefined, id);
            assert.deepEqual(t.rowPlaced, [], id);   // every element has its place in the drawing
            assert.equal(templateWithoutPresets(id), true, id);
        });
    });

    test('X20 and XE: elements as the rows list them, pots named as printed; function buttons drawn only', () => {
        assert.deepEqual(inventory('x20'), ['SA:3pos', 'SB:3pos', 'SC:3pos', 'SD:3pos', 'SE:3pos', 'SF:2pos', 'SG:3pos', 'SH:momentary', 'SI:momentary',
            'SJ:momentary', 'S1:pot', 'S2:pot', 'SL1:slider', 'SL2:slider', 'SL3:slider']);
        assert.deepEqual(TEMPLATES.x20.shownButtons, ['SW1', 'SW2', 'SW3', 'SW4', 'SW5', 'SW6']);
        assert.deepEqual(inventory('xe'), ['SA:3pos', 'SB:2pos', 'SD:3pos', 'SE:3pos', 'SH:momentary', 'SI:3pos', 'SK:3pos', 'SL:3pos',
            'P1:pot', 'P2:pot', 'P3:pot', 'P4:pot', 'L1:slider', 'L2:slider', 'SL3:slider', 'SL4:slider']);
    });

    test('core proposal by hand: X20 SF / SA / SB, XE SB / SA / SD, Twin X Lite SC / SA / SB', () => {
        const core = (id) => [PROFILES[id].core.ARM.sw, PROFILES[id].core.STAB.sw, PROFILES[id].core.RTH.sw];
        assert.deepEqual(core('x20'), ['SF', 'SA', 'SB']);
        assert.deepEqual(core('xe'), ['SB', 'SA', 'SD']);
        assert.deepEqual(core('twxlite'), ['SC', 'SA', 'SB']);
    });

    test('the Custom model: switch table and FC ranges for viewing, no model file at all', () => {
        const { view, edgetx } = assignmentModel({ transmitter: 'x20', overrides: {}, ...FC_INPUT, modelName: 'X', board: radioModelBoard('x20') });
        assert.deepEqual(view.rows.filter((r) => r.channel).map((r) => [r.sw, r.channel]), [['SF', 5], ['SA', 6], ['SB', 7]]);
        assert.deepEqual(view.fcRanges, [
            { id: BOX.ARM, auxChannelIndex: 0, range: { start: 1500, end: 2100 } },
            { id: BOX.ANGLE, auxChannelIndex: 1, range: { start: 900, end: 1250 } },
            { id: BOX.MANUAL, auxChannelIndex: 1, range: { start: 1750, end: 2100 } },
            { id: BOX.NAV_RTH, auxChannelIndex: 2, range: { start: 1750, end: 2100 } },
        ]);
        assert.deepEqual([edgetx.ok, edgetx.noFile, edgetx.yaml, edgetx.path], [false, true, null, null]);
        // the Model dropdown: Custom only, no presets
        const choices = modelChoices({ ...state({ transmitter: 'x20' }) }).choices;
        assert.deepEqual(choices.filter((c) => c.group === 'custom').map((c) => c.value), ['assignment']);
    });

    test('the avatar the wizard draws from the template: every element placed, nothing overlaps', () => {
        IDS.forEach((id) => {
            const { view } = assignmentModel({ transmitter: id, overrides: {}, ...FC_INPUT, modelName: 'X', board: null });
            const model = buildAvatarModel(view, { radio: id });
            assert.deepEqual(model.unplaced, [], id);
            assert.equal(model.name, radioById(id).label, id);
            model.faces.forEach((face) => assert.deepEqual(auditSvg(renderAvatarSvg(model, face, TEXTS)), [], `${id} ${face}`));
            assert.deepEqual(model.faces, id === 'xe' ? ['front'] : ['front', 'top'], id);
        });
    });
});

describe('model files and Ethos rows', () => {
    test('no file is made for an Ethos row', () => {
        const s = state({ transmitter: 'x20', setup: { names: { x20: 'Glider' } } });
        assert.equal(modelFileData(saveCustom(s, 'Glider'), { linkChannels: 12 }), null);
    });

    test('a file naming an Ethos row (by id or template) is refused with its own text; an EdgeTX file loads as before', () => {
        const raw = (id, template) => JSON.stringify({
            format: MODEL_FILE_FORMAT, formatVersion: MODEL_FILE_VERSION, configurator: '10.0.0', name: 'Glider',
            transmitter: { id, template, radio: null }, model: { kind: 'custom', overrides: {}, channels: {} }, knobs: {}, videoSystem: null, linkChannels: 12, positions: null,
        });
        [['x20', 'x20'], ['x20', 'horus'], ['horus', 'x20'], ['kavan_v15', 'kavan_v15']].forEach(([id, template]) => {
            const parsed = parseModelFile(raw(id, template));
            assert.equal(parsed.ok, true);
            assert.deepEqual(resolveModelFile(parsed.file), { ok: false, code: 'ETHOS', params: [id] }, `${id} ${template}`);
        });
        assert.equal(text('auxiliaryRadioWizardModelFile_ETHOS', ['x20']), 'The model file names an Ethos radio (x20). Ethos models cannot be loaded yet.');
        assert.deepEqual(resolveModelFile(parseModelFile(raw('tx16s', 'horus')).file), { ok: true, transmitter: 'tx16s', templateId: 'horus' });
    });
});

// ---- the tab -------------------------------------------------------------------------------------------------------

// A stand-in for jQuery: elements by selector (or made from '<tag>'), with what the tab sets on them
function fakeDom() {
    const els = {};
    const node = (tag) => ({ tag, classes: new Set(), attrs: {}, shown: null, children: [], value: undefined, label: undefined, data: {} });
    const wrap = (n) => {
        const api = {
            node: n,
            toggle(v) { n.shown = v; return api; },
            toggleClass(c, on) { if (on) n.classes.add(c); else n.classes.delete(c); return api; },
            hasClass: (c) => n.classes.has(c),
            attr(k, v) { if (v === undefined) return n.attrs[k]; n.attrs[k] = v; return api; },
            empty() { n.children = []; return api; },
            append(...items) { items.flat().forEach((i) => n.children.push(i.node || i)); return api; },
            appendTo(parent) { parent.node.children.push(n); return api; },
            val(v) { if (v === undefined) return n.value; n.value = v; return api; },
            text(t) { if (t === undefined) return n.label; n.label = t; return api; },
            data(k, v) { if (v === undefined) return n.data[k]; n.data[k] = v; return api; },
        };
        return api;
    };
    const $ = (sel) => {
        if (typeof sel === 'string' && sel.startsWith('<')) return wrap(node(sel.slice(1, -1)));
        if (!els[sel]) els[sel] = node(sel);
        return wrap(els[sel]);
    };
    return { $, els };
}

const BUTTONS = ['.radio-wizard-custom-save', '.radio-wizard-load', '.radio-wizard-load-file', '.radio-wizard-apply-fc', '.radio-wizard-apply-radio'];

describe('tab: the Transmitter dropdown', () => {
    test('the EdgeTX rows as before, then the Ethos rows in a group of their own, then the radios of the pilot\'s own', () => {
        const { $, els } = fakeDom();
        evaluate([source('fillRadioWizardTransmitters')], {
            $, RADIOS, ETHOS_RADIOS, radioWizardRadioEditor: null, radioWizardRadios: [], draftUnsaved: () => false, NEW_RADIO_VALUE: 'new-radio',
            radioWizardPlainMessage: (key) => key, i18n: { getMessage: (key) => key }, radioWizardState: { transmitter: 'x20' },
        }, 'fillRadioWizardTransmitters')();
        const select = els['#radio-wizard-transmitter'];
        const options = select.children.filter((c) => c.tag === 'option');
        const groups = select.children.filter((c) => c.tag === 'optgroup');
        assert.deepEqual(options.map((o) => o.value), RADIOS.map((r) => r.id));
        assert.equal(options.length, 45);
        assert.deepEqual(groups.map((g) => g.attrs.label), ['auxiliaryRadioWizardEthosGroup', 'auxiliaryRadioWizardRadioGroup']);
        assert.deepEqual(groups[0].children.map((o) => [o.value, o.label]), ETHOS_RADIOS.map((r) => [r.id, r.label]));
        assert.deepEqual(groups[0].children.map((o) => o.value), IDS);
        assert.deepEqual(groups[1].children.map((o) => o.value), ['new-radio']);
        assert.equal(select.value, 'x20');
        // the order of the parts: EdgeTX rows, the Ethos group, the pilot's own
        assert.deepEqual(select.children.slice(44).map((c) => c.tag), ['option', 'optgroup', 'optgroup']);
        assert.equal(text('auxiliaryRadioWizardEthosGroup'), 'Ethos (work in progress)');
    });
});

describe('tab: the model row with an Ethos row chosen', () => {
    // renderRadioWizard() with a model that would allow every button
    const render = (transmitter, { sd = true, noFile = false } = {}) => {
        const { $, els } = fakeDom();
        const computed = {
            plan: { ok: true }, adjust: { ok: true }, edgetx: { ok: true, noFile }, fcFindings: [], radioFindings: [], view: { transmitter }, preset: null,
        };
        evaluate([source('radioWizardEthosShown'), source('renderRadioWizard')], {
            $, isEthosRadio, radioWizardState: { enabled: true, transmitter }, radioWizardTab: {}, radioWizardShown: true,
            radioWizardCompute: () => computed, showRadioWizardExpanded: () => {}, showRadioWizardVideo: () => {}, radioWizardFindingTexts: () => [],
            window: { electronAPI: sd ? { radioSdInspect: () => {} } : {} }, isCustomRadio: () => false, radioWizardTemplateId: () => transmitter,
            radioWizardPositionKind: () => null, positionEditActive: () => false, radioWizardPositionEdit: null, renderRadioWizardTranscribe: () => {},
            renderRadioWizardCustom: () => {}, renderRadioWizardTable: () => {}, renderRadioWizardAvatar: () => {}, radioWizardLoadRefresh: null,
        }, 'renderRadioWizard')();
        const at = (sel) => els[`.tab-auxiliary ${sel}`];
        return {
            locked: BUTTONS.map((b) => [b, at(b).classes.has('disabled'), at(b).attrs['aria-disabled']]),
            note: at('.radio-wizard-ethos').shown,
            sd: at('.radio-wizard-sd').shown,
        };
    };

    test('all five buttons shown and locked (class disabled, aria-disabled), the note shown', () => {
        IDS.forEach((id) => {
            const r = render(id, { noFile: true });
            assert.deepEqual(r.locked, BUTTONS.map((b) => [b, true, 'true']), id);
            assert.equal(r.note, true, id);
            assert.equal(r.sd, true, id);   // the two SD card buttons stay visible, as locked buttons
        });
        // the browser build has no SD card access: those two stay hidden there, as for every radio
        assert.equal(render('x20', { sd: false, noFile: true }).sd, false);
    });

    test('an EdgeTX row as before: nothing locked that the model allows, no note', () => {
        const r = render('horus');
        assert.deepEqual(r.locked, BUTTONS.map((b) => [b, false, 'false']));
        assert.equal(r.note, false);
        assert.equal(r.sd, true);
        // a radio of the pilot's own without radio.yml: no SD buttons, as before
        assert.equal(render('own-abc', { noFile: true }).sd, false);
    });

    test('the note is an existing note box of the tab with its English text', () => {
        const html = read('tabs/auxiliary.html');
        assert.match(html, /<div class="note radio-wizard-ethos" style="display: none">\s*<div class="note_spacer">\s*<p i18n="auxiliaryRadioWizardEthos"><\/p>/);
        assert.equal(text('auxiliaryRadioWizardEthos'), 'Ethos support is work in progress: the radio is shown, models cannot be loaded or saved yet.');
    });

    test('the table to set a radio up by hand is not shown for an Ethos row', () => {
        const run = (transmitter) => {
            const { $, els } = fakeDom();
            evaluate([source('radioWizardEthosShown'), source('renderRadioWizardTranscribe')], {
                $, isEthosRadio, radioWizardState: { transmitter }, TEMPLATES, radioWizardTemplateId: () => transmitter,
                transcribeRows: () => [], i18n: { getMessage: (k) => k }, radioWizardPlainMessage: (k) => k,
            }, 'renderRadioWizardTranscribe')({ edgetx: { noFile: true }, view: {} });
            return els['.tab-auxiliary .radio-wizard-transcribe'].shown;
        };
        assert.equal(run('x20'), false);
        assert.equal(run('own-abc'), true);   // a radio of the pilot's own without radio.yml: as before
    });
});

describe('tab: every action refused for an Ethos row', () => {
    // Each action with the real check; the first thing it would do is recorded
    const ACTIONS = {
        saveRadioWizardCustom: (calls) => ({
            customNameText: () => { calls.push('name'); return 'Glider'; }, planCustomSave: () => { calls.push('plan'); return null; },
            radioWizardAssignment: () => ({}),
        }),
        loadRadioWizardFromFile: (calls) => ({
            radioWizardRadioEditor: { isOpen: () => false },
            readModelFile: async () => { calls.push('open'); return { status: 'canceled' }; }, window: { electronAPI: {} },
            radioWizardPlainMessage: (k) => k, radioWizardShown: true,
        }),
        applyRadioWizardToFc: (calls) => ({ radioWizardCompute: () => { calls.push('compute'); return null; } }),
        applyRadioWizardToRadio: (calls) => ({ askRadioWizardCard: async () => { calls.push('card'); return null; }, radioWizardTemplateId: () => null }),
        loadRadioWizardFromRadio: (calls) => ({ askRadioWizardCard: async () => { calls.push('card'); return null; } }),
    };
    const run = async (name, transmitter) => {
        const calls = [];
        await evaluate([source('radioWizardEthosShown'), source(name)], {
            isEthosRadio, radioWizardState: { transmitter }, ...ACTIONS[name](calls),
        }, name)('title');
        return calls;
    };

    Object.keys(ACTIONS).forEach((name) => {
        test(`${name}: nothing done for an Ethos row; an EdgeTX row goes on`, async () => {
            for (const id of IDS) assert.deepEqual(await run(name, id), [], `${name} ${id}`);
            assert.ok((await run(name, 'horus')).length > 0, name);
        });
    });

    test('a locked button (keyboard Enter or click) runs no action', async () => {
        const ran = [];
        const button = (disabled) => ({ hasClass: (c) => c === 'disabled' && disabled, text: () => 'Save Settings to Flight Controller' });
        const scope = { radioWizardBusy: false, console, radioWizardNotice: () => {}, radioWizardSdText: (k) => k };
        const runAction = evaluate([source('runRadioWizardAction')], scope, 'runRadioWizardAction');
        await runAction(button(true), async () => { ran.push('locked'); });
        await runAction(button(false), async () => { ran.push('free'); });
        assert.deepEqual(ran, ['free']);
    });

    test('nothing goes to the FC: the plan of an Ethos row is never ok, an EdgeTX row\'s as before', () => {
        const compute = (transmitter) => evaluate(
            [block(/^const RADIO_WIZARD_FILE_FINDINGS = .*$/m), ...['radioWizardEthosShown', 'radioWizardCompute', 'radioWizardAssignment', 'radioWizardModelInput',
                'radioWizardPresetModel', 'radioWizardReservedChannels', 'radioWizardServoConflictFindings', 'radioWizardOsdPlan', 'radioWizardOsdVideo',
                'radioWizardPlatform', 'radioWizardProfile'].map(source)],
            {
                isEthosRadio, radioWizardTemplateId: () => radioTemplateId(transmitter), radioWizardTab: { knownIds: MODES.map((m) => m.id), auxChannelCount: 12 },
                FC: { MODE_RANGES: [], RC_MAP: [0, 1, 3, 2], CONFIG: { name: 'Test' } }, wizardModelPreset, radioWizardModel: 'assignment', checkStoredRanges,
                radioWizardStoredRanges: [], planApply, assignmentModel, presetModel, presetUsedSwitches, radioWizardKnobs: normalizeKnobs({}),
                radioWizardSetup: normalizeWizardSetup({}), radioWizardState: { voice: false, transmitter }, radioWizardCustoms: normalizeCustomModels({}),
                customModelName, radioModelBoard, presetChangesOf, radioWizardServoChannels: [], radioWizardKnobServoChannels: [],
                radioWizardConditionChannels: () => ({ conditionChannels: [], triggerChannels: [] }), radioWizardKnobFunctions: {}, radioWizardLink: { channels: 12 },
                radioWizardRangeLogic: 'OR', glider: {}, servoChannelConflicts, FIRST_AUX_CHANNEL: 5, radioWizardPlainMessage: (k) => k,
                planAdjustments, radioWizardArming: null, radioWizardAdjustments: null, planOsdLayouts, radioWizardOsd: null, radioWizardVideo: null,
                CONFIGURATOR: { connectionValid: false }, PROFILES, platformProfile, wizardPlatform,
            },
            'radioWizardCompute()');
        const ethos = compute('x20');
        assert.deepEqual([ethos.plan.ok, ethos.edgetx.ok, ethos.edgetx.noFile], [false, false, true]);
        // the ranges are still there to be seen
        assert.equal(ethos.plan.ranges.length, 4);
        const edgetx = compute('horus');
        assert.deepEqual([edgetx.plan.ok, edgetx.edgetx.ok], [true, true]);
    });

    test('no SD card write plan for an Ethos row', () => {
        const plan = evaluate([source('radioWizardEthosShown'), source('radioWizardCardPlan')], {
            isEthosRadio, radioWizardState: { transmitter: 'x20' }, radioWizardShown: true,
            radioWizardCompute: () => { throw new Error('computed'); },
        }, 'radioWizardCardPlan')({ ok: true, modelFiles: [] });
        assert.equal(plan, null);
    });

    test('Load Model from File with an EdgeTX row chosen: a file naming an Ethos row is refused, nothing loaded', async () => {
        const file = JSON.stringify({
            format: MODEL_FILE_FORMAT, formatVersion: MODEL_FILE_VERSION, configurator: '10.0.0', name: 'Glider',
            transmitter: { id: 'x20', template: 'x20', radio: null }, model: { kind: 'custom', overrides: {}, channels: {} }, knobs: {}, videoSystem: null, linkChannels: 12, positions: null,
        });
        const h = { set: null, notices: [] };
        await evaluate([source('radioWizardEthosShown'), source('loadRadioWizardFromFile')], {
            isEthosRadio, radioWizardState: { transmitter: 'horus' }, radioWizardRadioEditor: { isOpen: () => false },
            readModelFile, parseModelFile, resolveModelFile, applyModelFile, lostChanges, radioWizardRadios: [], radioWizardShown: true,
            window: { electronAPI: { showOpenDialog: async () => ({ canceled: false, filePaths: ['/x/f.inavradio.json'] }), readFile: async () => ({ error: false, data: file }) } },
            radioWizardPlainMessage: text, radioWizardNotice: async (title, what) => { h.notices.push(what); },
            setRadioWizardAssignment: (s) => { h.set = s; },
        }, 'loadRadioWizardFromFile')('Load Model File from File');
        assert.deepEqual([h.set, h.notices], [null, [{ error: text('auxiliaryRadioWizardModelFile_ETHOS', ['x20']) }]]);
    });
});

test('Save Model in the tab: no file for an Ethos row even past the check (modelFileData() null)', async () => {
    const writes = [];
    const scope = {
        isEthosRadio, radioWizardState: { transmitter: 'horus' },   // the check passed, the model is an Ethos row's
        customNameText, planCustomSave: () => ({ ok: true, name: 'Glider', overwrites: null }), linkedModel: () => null, modelUnsaved: () => true, saveCustom,
        editKey: () => 'k', modelFileData, serializeModelFile, writeModelFile: async () => { writes.push('file'); return { status: 'saved', filePath: '/x' }; },
        radioWizardAssignment: () => saveCustom(state({ transmitter: 'x20', setup: { names: { x20: 'Glider' } } }), 'Glider'),
        radioWizardRadios: [], radioWizardLink: { channels: 12 }, radioWizardVideo: null, radioWizardOsdVideo: () => null,
        window: { electronAPI: { appGetVersion: () => '10.0.0' } }, radioWizardShown: true, radioWizardPlainMessage: text,
        radioWizardMovablePositions: () => ({}), radioWizardTemplateId: () => 'x20', setRadioWizardAssignment: () => { writes.push('set'); }, GUI: { log() {} },
    };
    await evaluate([source('radioWizardEthosShown'), source('saveRadioWizardCustom')], scope, 'saveRadioWizardCustom')('Save Model to File');
    assert.deepEqual(writes, []);
});
