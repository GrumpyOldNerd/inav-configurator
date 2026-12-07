#!/usr/bin/env node
/**
 * Modes & Radio Wizard, tidy-up of 6.12.2026:
 *   - transmitter dropdown (js/radioSetup/radios.js): 46 EdgeTX radios, lookups by board and id,
 *     template rows only where the SD card check accepts every board of the row;
 *   - stored state: any dropdown row kept, fold-out parts and model choice normalized;
 *   - avatar: position dots three times the old size, no overlap, click targets, read-only view;
 *   - preset models: which switch feeds which channel (js/radioWizardPreset.js).
 *
 * Expected values written by hand, never computed with the code under test:
 *   ids and order from radio-setup/FUNKENLISTE.md (field notes), the X10 row keeps the id 'horus';
 *   boards of the template rows from js/radioSetup/radioSd.js TEMPLATE_RADIO_BOARDS
 *   (horus: x10, x10express, tx16s; gx12; pocket).
 *   Dot sizes: old r 2.4 (toggle) and 3 (6POS ring) times 3 = 7.2 and 9.
 *   Horus front: body 700 wide at x 300, top 20, height round(700 * 0.67) = 469.
 *   SA (0.08 | 0.20) -> (356 | 113.8); column at x + 10 = 366, step 15.4 -> y 98.4 / 113.8 / 129.2.
 *   6POS (0.50 | 0.09) -> (650 | 62.21); ring 21: position 0 at -150 deg -> (631.8 | 51.7),
 *   position 1 at -90 deg -> (650 | 41.2).
 *   Horus maidenTuning preset (js/radioSetup/presets.js PRESET_DEFS): CH5 SF; CH6 SA Mid/Down, SD Down;
 *   CH7 SE Up, SD Down; CH8 SC Up/Down, SG Up. GX12 flightNav: CH5 SF; CH6 SB, SC, SE; CH7 SE;
 *   CH8 front buttons SW1-SW3 (group GR1); CH9 SH, SG.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { RADIOS, DEFAULT_RADIO_ID, radioById, radioForBoard, radioTemplateId, TEMPLATES, PRESETS } from '../js/radioSetup/index.js';
import { TEMPLATE_RADIO_BOARDS } from '../js/radioSetup/radioSd.js';
import {
    normalizeWizardState, normalizeWizardExpanded, RADIO_WIZARD_EXPANDABLE,
    normalizeWizardModel, wizardModelPreset, RADIO_WIZARD_MODELS,
} from '../js/radioWizard.js';
import { buildAvatarModel, avatarPickTarget } from '../js/radioAvatar.js';
import { renderAvatarSvg, avatarGeometry, glyphBoxes, dotCentres, DOT_R, SIX_DOT_R } from '../js/radioAvatarSvg.js';
import { buildWizardView, presetExport } from '../js/radioWizardPanel.js';
import { presetElementName, presetSwitchChannels, presetUsedSwitches, presetAvatarView } from '../js/radioWizardPreset.js';

const TEXTS = { title: 'avatar', free: 'free', locked: 'locked', notMixed: 'no channel', unverified: 'not verified', unplaced: (list) => `Not drawn: ${list}` };
const model = (transmitter, stage = 'mission', options) => buildAvatarModel(buildWizardView({ transmitter, stage }), options);
const count = (text, needle) => text.split(needle).length - 1;

describe('transmitter dropdown (radios.js)', () => {
    const IDS = [
        'f16',
        'el18', 'nv14', 'pa01', 'pl18', 'pl18ev', 'pl18u', 'st16',
        'horus', 'x12s', 'xlites', 'x7', 'x9lite', 'x9lites', 'x9d', 'x9d+2019', 'x9e',
        'v12', 'v14', 'v15', 'v16',
        'c14',
        'bumblebee', 'tpro', 'tpros', 'tprov2', 't12', 't12max', 't14', 't15', 't15pro', 't15h7', 't16', 't18h7', 't20', 't22',
        'boxer', 'gx12', 'gx15', 'pocket', 'tx12', 'tx15', 'tx16s', 'tx16smk3', 'zorro',
        'h17',
    ];

    test('46 rows in the order of the field notes, ids unique', () => {
        assert.equal(RADIOS.length, 46);
        assert.deepEqual(RADIOS.map((r) => r.id), IDS);
        assert.equal(new Set(IDS).size, 46);
    });

    test('sorted by maker, then name (case-insensitive)', () => {
        for (let i = 1; i < RADIOS.length; i++) {
            const a = RADIOS[i - 1];
            const b = RADIOS[i];
            const key = (r) => [r.maker.toUpperCase(), r.label.toUpperCase()];
            const [am, al] = key(a);
            const [bm, bl] = key(b);
            assert.ok(am < bm || (am === bm && al < bl), `${a.id} before ${b.id}`);
            assert.ok(a.label.startsWith(a.maker), a.id);
        }
    });

    test('every board in one row only; surface and four-switch radios left out', () => {
        const boards = RADIOS.flatMap((r) => r.variants.map((v) => v.board));
        assert.equal(boards.length, 53);
        assert.equal(new Set(boards).size, 53);
        ['mt12', 'nb4p', 'commando8', 'lr3pro', 't8', 'tlite', 'tlitef4', 'xlite'].forEach((b) => {
            assert.equal(boards.includes(b), false, b);
            assert.equal(radioForBoard(b), null, b);
        });
    });

    test('variants of the grouped rows', () => {
        const variants = (id) => radioById(id).variants.map((v) => v.board);
        assert.deepEqual(variants('horus'), ['x10', 'x10express']);
        assert.deepEqual(variants('x7'), ['x7access', 'x7']);
        assert.deepEqual(variants('x9d'), ['x9d+', 'x9d']);
        assert.deepEqual(variants('t16'), ['t16', 't18']);
        assert.deepEqual(variants('t20'), ['t20', 't20v2']);
        assert.deepEqual(variants('tx12'), ['tx12mk2', 'tx12']);
        assert.deepEqual(variants('v14'), ['v14', 'v14lcd']);
    });

    test('labels are English product names (no note text of the field notes)', () => {
        assert.equal(radioById('x9e').label, 'FrSky Taranis X9E');
        RADIOS.forEach((r) => r.variants.forEach((v) => assert.doesNotMatch(v.label, /auch|Build/, r.id)));
    });

    test('template rows: X10 and TX16S on the Horus template, GX12, Pocket; nothing else', () => {
        const withTemplate = RADIOS.filter((r) => r.template).map((r) => [r.id, r.template]);
        assert.deepEqual(withTemplate, [['horus', 'horus'], ['gx12', 'gx12'], ['pocket', 'pocket'], ['tx16s', 'horus']]);
        assert.equal(DEFAULT_RADIO_ID, 'horus');
    });

    test('a template row only where the SD card check accepts every one of its boards', () => {
        RADIOS.filter((r) => r.template).forEach((r) => {
            assert.ok(TEMPLATES[r.template], r.id);
            r.variants.forEach((v) => assert.ok(TEMPLATE_RADIO_BOARDS[r.template].includes(v.board), `${r.id} ${v.board}`));
        });
        // and every board a template accepts has a row with that template
        Object.keys(TEMPLATE_RADIO_BOARDS).forEach((t) => TEMPLATE_RADIO_BOARDS[t].forEach((board) => {
            assert.equal(radioForBoard(board).template, t, board);
        }));
    });

    test('lookup by board as radio.yml names it: case and blanks ignored, unknown -> null', () => {
        assert.equal(radioForBoard('x10express').id, 'horus');
        assert.equal(radioForBoard('X9D+').id, 'x9d');
        assert.equal(radioForBoard(' tx12mk2 ').id, 'tx12');
        assert.equal(radioForBoard('x9d+2019').id, 'x9d+2019');
        assert.equal(radioForBoard(''), null);
        assert.equal(radioForBoard(undefined), null);
        assert.equal(radioForBoard('taranis'), null);
    });

    test('template of a row: id lookup, null without template or for an unknown id', () => {
        assert.equal(radioTemplateId('horus'), 'horus');
        assert.equal(radioTemplateId('tx16s'), 'horus');
        assert.equal(radioTemplateId('gx12'), 'gx12');
        assert.equal(radioTemplateId('boxer'), null);
        assert.equal(radioTemplateId('x10'), null);    // board, not a row id
        assert.equal(radioById('nope'), null);
    });

    test('data frozen', () => {
        assert.ok(Object.isFrozen(RADIOS) && Object.isFrozen(RADIOS[0]) && Object.isFrozen(RADIOS[0].variants[0]));
    });
});

describe('stored wizard state', () => {
    test('any dropdown row is kept, also without template; others fall back to the X10 row', () => {
        assert.equal(normalizeWizardState({ transmitter: 'tx16s' }).transmitter, 'tx16s');
        assert.equal(normalizeWizardState({ transmitter: 'boxer' }).transmitter, 'boxer');
        assert.equal(normalizeWizardState({ transmitter: 'xlite' }).transmitter, 'horus');   // four-switch radio
        assert.equal(normalizeWizardState({ transmitter: 'x10' }).transmitter, 'horus');     // board id
    });

    test('fold-out parts: all folded by default, only an explicit true unfolds, unknown keys dropped', () => {
        assert.deepEqual(RADIO_WIZARD_EXPANDABLE, ['assignment', 'findings', 'ranges', 'edgetx', 'sd']);
        const folded = { assignment: false, findings: false, ranges: false, edgetx: false, sd: false };
        assert.deepEqual(normalizeWizardExpanded(undefined), folded);
        assert.deepEqual(normalizeWizardExpanded('garbage'), folded);
        assert.deepEqual(normalizeWizardExpanded({ assignment: true, sd: 'yes', ranges: 1, bogus: true }),
            { ...folded, assignment: true });
    });

    test('model choice: own assignment by default, presets as js/radioSetup/presets.js names them', () => {
        assert.deepEqual(RADIO_WIZARD_MODELS, ['assignment', 'maidenTuning', 'flightNav']);
        assert.deepEqual(RADIO_WIZARD_MODELS.slice(1), [...PRESETS]);
        assert.equal(normalizeWizardModel(undefined), 'assignment');
        assert.equal(normalizeWizardModel('mission'), 'assignment');
        assert.equal(normalizeWizardModel('flightNav'), 'flightNav');
        assert.equal(wizardModelPreset('assignment'), null);
        assert.equal(wizardModelPreset('bogus'), null);
        assert.equal(wizardModelPreset('maidenTuning'), 'maidenTuning');
    });
});

describe('avatar: position dots three times the old size', () => {
    test('radii 7.2 (toggle switches, buttons) and 9 (6-position ring)', () => {
        assert.equal(DOT_R, 7.2);
        assert.equal(SIX_DOT_R, 9);
        const m = model('horus');
        const front = renderAvatarSvg(m, 'front', TEXTS);
        const top = renderAvatarSvg(m, 'top', TEXTS);
        assert.equal(count(front, 'r="7.2"'), 12);           // SA-SD, 3 each
        assert.equal(count(front, 'r="9"'), 6);              // 6POS
        assert.equal(count(top, 'r="7.2"'), 3 + 2 + 3 + 2);  // SE SF SG SH
        assert.equal(count(front, 'r="2.4"') + count(front, 'r="3"'), 0);
    });

    test('Horus SA column and 6POS ring at the hand-computed places', () => {
        const front = renderAvatarSvg(model('horus'), 'front', TEXTS);
        assert.match(front, /data-sw="SA" data-pos="0" cx="366" cy="98.4" r="7.2"/);
        assert.match(front, /data-sw="SA" data-pos="1" cx="366" cy="113.8" r="7.2"/);
        assert.match(front, /data-sw="SA" data-pos="2" cx="366" cy="129.2" r="7.2"/);
        assert.match(front, /data-sw="6POS" data-pos="0" cx="631.8" cy="51.7" r="9"/);
        assert.match(front, /data-sw="6POS" data-pos="1" cx="650" cy="41.2" r="9"/);
    });

    test('every view of every template: dots of a switch apart, inside its glyph box, clear of its name', () => {
        ['horus', 'gx12', 'pocket'].forEach((tx) => ['front', 'top'].forEach((face) => {
            const m = model(tx);
            const g = avatarGeometry(m, face);
            const boxes = new Map(glyphBoxes(m, face).map((b) => [b.name, b]));
            m.elements.filter((e) => e.kind === 'switch' && e.place && e.place.face === face && !e.place.points).forEach((e) => {
                const px = g.X(e.place.x);
                const py = g.Y(e.place.y);
                const d = dotCentres(e, px, py);
                assert.equal(d.length, e.positions.length);
                d.forEach((a, i) => d.slice(i + 1).forEach((b) => {
                    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r + 0.5, `${tx} ${e.name} dots ${i} overlap`);
                }));
                const box = boxes.get(e.name);
                const eps = 1e-9; // float sums such as 356 + 17.2 vs 366 + 7.2
                d.forEach((a) => assert.ok(a.x - a.r >= box.x0 - eps && a.x + a.r <= box.x1 + eps && a.y - a.r >= box.y0 - eps && a.y + a.r <= box.y1 + eps,
                    `${tx} ${face} ${e.name} dot outside its box`));
                if (e.type !== '6pos') {
                    // Name centred 6 left of the switch, bold, about 0.62 em per character.
                    const size = e.name.length > 2 ? 9 : 11;
                    const nameRight = px - 6 + (e.name.length * 0.62 * size) / 2;
                    d.forEach((a) => assert.ok(a.x - a.r > nameRight, `${tx} ${e.name} dot over its name`));
                }
            });
        }));
    });

    test('Pocket (not in the older geometry tests): glyphs apart, callouts apart, leaders free', () => {
        const crosses = (x1, y1, x2, y2, b) => {
            let t0 = 0;
            let t1 = 1;
            const dx = x2 - x1;
            const dy = y2 - y1;
            for (const [p, q] of [[-dx, x1 - b.x0], [dx, b.x1 - x1], [-dy, y1 - b.y0], [dy, b.y1 - y1]]) {
                if (p === 0) { if (q <= 0) return false; continue; }
                const r = q / p;
                if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
            }
            return t1 - t0 > 1e-6;
        };
        ['front', 'top'].forEach((face) => {
            const m = model('pocket');
            const boxes = glyphBoxes(m, face);
            boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
                assert.ok(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, `pocket ${face}: ${a.name} / ${b.name}`);
            }));
            const g = avatarGeometry(m, face);
            g.boxes.forEach((a, i) => g.boxes.slice(i + 1).forEach((b) => {
                assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `pocket ${face}: ${a.sw} / ${b.sw}`);
            }));
            g.boxes.forEach((b) => {
                const sx = b.side === 'left' ? b.x + b.w : b.x;
                boxes.filter((x) => x.name !== b.sw).forEach((x) => {
                    assert.equal(crosses(sx, b.y + b.h / 2, b.ex, b.ey, x), false, `pocket ${face}: ${b.sw} over ${x.name}`);
                });
            });
        });
    });

    test('dots are click targets like their rows: editable, core cells locked', () => {
        const front = renderAvatarSvg(model('horus'), 'front', TEXTS);
        assert.equal(count(front, 'class="radio-avatar-dot locked"'), 4);     // SA x3, SD Down, as the rows
        assert.equal(count(front, 'class="radio-avatar-dot editable"'), 18 - 4);
        assert.match(front, /class="radio-avatar-dot locked" data-sw="SD" data-pos="2"/);
    });
});

describe('avatar of a preset model: shown only, channels per switch', () => {
    test('read-only: no editable row, dot or button, no pick target; core lock stays', () => {
        const m = model('horus', 'mission', { readOnly: true });
        assert.equal(m.readOnly, true);
        const front = renderAvatarSvg(m, 'front', TEXTS);
        assert.equal(count(front, 'editable'), 0);
        assert.equal(count(front, 'class="radio-avatar-row locked"'), 4);
        assert.equal(count(front, 'class="radio-avatar-row fixed"'), 3 * 4 + 6 - 4);
        assert.equal(avatarPickTarget(m, 'SB', 0), null);
        assert.notEqual(avatarPickTarget(model('horus'), 'SB', 0), null);    // the same cell, editable view
        const gx12 = renderAvatarSvg(model('gx12', 'mission', { readOnly: true }), 'front', TEXTS);
        assert.equal(count(gx12, 'class="radio-avatar-btn fixed" data-sw="GR1"'), 6);
    });

    test('preset element names: switch position, custom function buttons as their group', () => {
        assert.equal(presetElementName(TEMPLATES.horus, 'SA1'), 'SA');
        assert.equal(presetElementName(TEMPLATES.horus, 'SD2'), 'SD');
        assert.equal(presetElementName(TEMPLATES.gx12, 'SW12'), 'GR1');
        assert.equal(presetElementName(TEMPLATES.gx12, 'SW32'), 'GR1');
        assert.equal(presetElementName(TEMPLATES.horus, 'SW12'), null);   // Horus has no function buttons
        assert.equal(presetElementName(TEMPLATES.horus, 'ZZ1'), null);
    });

    test('switch -> channels from direct sources and line conditions (hand-built channels)', () => {
        const channels = [
            { channel: 5, source: 'SF', lines: [] },
            { channel: 6, source: null, lines: [{ when: ['SA1'] }, { when: ['SA2'] }, { when: ['SD2'] }] },
            { channel: 7, source: null, lines: [{ when: ['SE0'] }, { when: ['SD2'] }] },
            { channel: 8, source: null, lines: [{ when: ['SC0'] }, { when: ['SC0', 'SG0'] }, { when: ['XX1'] }] },
        ];
        assert.deepEqual(presetSwitchChannels('horus', channels), { SF: [5], SA: [6], SD: [6, 7], SE: [7], SC: [8], SG: [8] });
        assert.deepEqual(presetUsedSwitches('horus', channels), ['SA', 'SC', 'SD', 'SE', 'SF', 'SG']);
        assert.deepEqual(presetSwitchChannels('horus', []), {});
        assert.deepEqual(presetSwitchChannels('horus', undefined), {});
    });

    test('real presets: Horus Maiden & Tuning, GX12 Flight & Navigation', () => {
        const horus = presetExport({ transmitter: 'horus', preset: 'maidenTuning' });
        assert.equal(horus.ok, true);
        assert.deepEqual(presetSwitchChannels('horus', horus.channels), { SF: [5], SA: [6], SD: [6, 7], SE: [7], SC: [8], SG: [8] });
        const gx12 = presetExport({ transmitter: 'gx12', preset: 'flightNav' });
        assert.equal(gx12.ok, true);
        assert.deepEqual(presetSwitchChannels('gx12', gx12.channels),
            { SF: [5], SB: [6], SC: [6], SE: [6, 7], GR1: [8], SH: [9], SG: [9] });
    });

    test('avatar view: rows get the preset channels, by channel, unused switches last without channel', () => {
        const preset = presetExport({ transmitter: 'horus', preset: 'maidenTuning' });
        const view = presetAvatarView(buildWizardView({ transmitter: 'horus', stage: 'proving' }), preset.channels);
        assert.deepEqual(view.rows.map((r) => [r.sw, r.channel, r.channels]), [
            ['SF', 5, [5]], ['SA', 6, [6]], ['SD', 6, [6, 7]], ['SE', 7, [7]], ['SC', 8, [8]], ['SG', 8, [8]],
            ['SB', null, []], ['SH', null, []], ['6POS', null, []],
        ]);
        const top = renderAvatarSvg(buildAvatarModel(view, { readOnly: true }), 'front', TEXTS);
        assert.match(top, />SD → CH6, CH7</);
        assert.match(top, />SA → CH6</);
    });
});
