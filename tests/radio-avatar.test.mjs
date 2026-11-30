#!/usr/bin/env node
/**
 * Modes tab, Modes & Radio Wizard panel: transmitter avatar (js/radioAvatar.js model and live
 * state, js/radioAvatarSvg.js markup), including the five failure cases of the field rule
 * (brief etappe-2b).
 *
 * Expected values written by hand from the templates/profiles and the EdgeTX/INAV facts in
 * js/radioSetup/ranges.js, never computed with the code under test:
 *   us = round(1500 + value / 2); 2-pos/momentary -1024/+1024 -> 988 / 2012, 3-pos adds 0 -> 1500.
 *   GX12 GR1 (-1024, -615, -206, 203, 612, 1021) -> 988, 1193 (1192.5 up), 1397, 1602 (1601.5 up),
 *   1806, 2011 (2010.5 up). Horus 6POS assumed -1024 + i * 409.6 -> 988, 1193, 1398, 1602, 1807, 2012.
 *   Edges = midpoints snapped to 25 us: 3-pos 900/1250/1750/2100 (1244 -> 1250, 1756 -> 1750),
 *   2-pos 900/1500/2100, 6 positions 900/1100/1300/1500/1700/1900/2100 for both 6-step elements.
 *   INAV: start inclusive, end exclusive; < 900 and >= 2100 match no range.
 *   Channels Horus: SF CH5, SA CH6, SD CH7, SB CH8, SC CH9, SE CH10, SG CH11, SH CH12, 6POS none.
 *   Channels GX12: SF CH5 (ARM), SB CH6 (stab), SE CH7 (RTH), then in inventory order the switches
 *   used in any stage: SC CH8, SG CH9, SH CH10, GR1 CH11; SA and SD none.
 * Tilted shoulder view (75 deg, canvas units, body 700 wide at x 300, top 20, pad 24):
 *   sin 75 = 0.9659258, cos 75 = 0.2588190; shoulder depth 700 * 0.35 = 245 -> 236.652;
 *   front face height Horus round(700 * 0.67) = 469 -> 121.386 per layout unit,
 *   GX12 round(700 * 0.78) = 546 -> 141.315; front edge at 20 + 24 + 236.652 + 24 = 304.652.
 *   Marks of the front face: lowest front element with y <= 0.35 plus 0.06:
 *   Horus SA-SD 0.20 -> 0.26, GX12 SA/SD 0.08 -> 0.14; names at edge + that * scale + 8.
 *   Sticks (from the trims): Horus (0.24|0.62) (0.76|0.62), GX12 (0.25|0.55) (0.725|0.55); gimbal
 *   radius 0.085 * 700 = 59.5, flattened 59.5 * cos 75 = 15.400; stick 0.04 * 700 = 28 long,
 *   seen 28 * sin 75 = 27.046 lower; cap 59.5 * 0.35 = 20.825. Strip of the front face down to
 *   stick y + 59.5 / face height + 0.03: Horus 0.62 + 0.126866 + 0.03 = 0.776866,
 *   GX12 0.55 + 0.108974 + 0.03 = 0.688974.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    switchPosition, buildAvatarModel, avatarLiveState, avatarPickTarget, createAvatarLive, avatarElement,
    LIVE_OK, LIVE_OUT_OF_RANGE, LIVE_NO_SIGNAL,
} from '../js/radioAvatar.js';
import {
    renderAvatarSvg, avatarGeometry, escapeSvg, positionSymbols, tiltProjection, tiltGhosts, frontStripEnd, frontMarkEnd, glyphBoxes,
} from '../js/radioAvatarSvg.js';
import { buildWizardView, normalizeWizardSetup, setCellOverride } from '../js/radioWizardPanel.js';
import { TEMPLATES, PROFILES, BOX, ACRO, findElement, positionMicros } from '../js/radioSetup/index.js';

const TEXTS = { title: 'avatar', free: 'free', locked: 'locked', notMixed: 'no channel', unverified: 'not verified', unplaced: (list) => `Not drawn: ${list}` };
const model = (transmitter, stage = 'mission', overrides = {}) => buildAvatarModel(buildWizardView({ transmitter, stage, overrides }));
const el = (tx, name) => findElement(TEMPLATES[tx], name);
const count = (text, needle) => text.split(needle).length - 1;
// channels array as FC.RC.channels: index 0 = CH1. Sticks at 1500.
const rc = (byChannel) => {
    const ch = new Array(32).fill(undefined);
    for (let i = 0; i < 4; i++) ch[i] = 1500;
    Object.keys(byChannel).forEach((c) => { ch[Number(c) - 1] = byChannel[c]; });
    return ch;
};

describe('switch position from microseconds (same edges as the mode ranges)', () => {
    const cases = [
        { tx: 'horus', sw: 'SA', type: '3pos', us: [988, 1500, 2012],
            edges: [[900, 0], [1249, 0], [1250, 1], [1749, 1], [1750, 2], [2099, 2]] },
        { tx: 'horus', sw: 'SF', type: '2pos', us: [988, 2012], edges: [[900, 0], [1499, 0], [1500, 1], [2099, 1]] },
        { tx: 'horus', sw: 'SH', type: 'momentary', us: [988, 2012], edges: [[1499, 0], [1500, 1]] },
        { tx: 'gx12', sw: 'SA', type: 'momentary', us: [988, 2012], edges: [[1499, 0], [1500, 1]] },
        { tx: 'gx12', sw: 'GR1', type: '6pos', us: [988, 1193, 1397, 1602, 1806, 2011],
            edges: [[900, 0], [1099, 0], [1100, 1], [1299, 1], [1300, 2], [1499, 2], [1500, 3], [1699, 3], [1700, 4], [1899, 4], [1900, 5], [2099, 5]] },
        { tx: 'horus', sw: '6POS', type: '6pos', us: [988, 1193, 1398, 1602, 1807, 2012],
            edges: [[1099, 0], [1100, 1], [1300, 2], [1500, 3], [1700, 4], [1900, 5]] },
    ];
    cases.forEach(({ tx, sw, type, us, edges }) => {
        test(`${tx} ${sw} (${type}): every output value gives its own position, edges start-inclusive`, () => {
            const element = el(tx, sw);
            assert.equal(element.type, type);
            assert.deepEqual(positionMicros(element), us);
            us.forEach((value, pos) => assert.equal(switchPosition(element, value), pos, `${value} us`));
            edges.forEach(([value, pos]) => assert.equal(switchPosition(element, value), pos, `${value} us`));
            assert.equal(switchPosition(element, 899), null);
            assert.equal(switchPosition(element, 2100), null);
        });
    });

    test('no switch or no number: no position', () => {
        assert.equal(switchPosition(el('horus', 'S1'), 1500), null);
        assert.equal(switchPosition(null, 1500), null);
        assert.equal(switchPosition(el('horus', 'SA'), '1500'), null);
        assert.equal(switchPosition(el('horus', 'SA'), Number.NaN), null);
        assert.equal(switchPosition(el('horus', 'SA'), undefined), null);
    });
});

describe('avatar model', () => {
    test('Horus mission: faces, channels, cells and lock as in the table', () => {
        const m = model('horus');
        assert.equal(m.transmitter, 'horus');
        const front = m.elements.filter((e) => e.kind === 'switch' && e.place && e.place.face === 'front').map((e) => e.name);
        const top = m.elements.filter((e) => e.kind === 'switch' && e.place && e.place.face === 'top').map((e) => e.name);
        assert.deepEqual(front.sort(), ['6POS', 'SA', 'SB', 'SC', 'SD']);
        assert.deepEqual(top.sort(), ['SE', 'SF', 'SG', 'SH']);
        const channels = {};
        m.elements.filter((e) => e.kind === 'switch').forEach((e) => { channels[e.name] = e.channel; });
        assert.deepEqual(channels, { SA: 6, SB: 8, SC: 9, SD: 7, SE: 10, SF: 5, SG: 11, SH: 12, '6POS': null });

        const sa = avatarElement(m, 'SA');
        assert.deepEqual(sa.positions.map((p) => p.modes), [[BOX.ANGLE], [ACRO], [BOX.MANUAL]]);
        assert.deepEqual(sa.positions.map((p) => p.locked), [true, true, true]);
        const sd = avatarElement(m, 'SD');
        assert.deepEqual(sd.positions.map((p) => p.modes), [[BOX.NAV_POSHOLD], [], [BOX.NAV_RTH]]);
        assert.deepEqual(sd.positions.map((p) => p.locked), [false, false, true]);
        assert.deepEqual(sd.positions.map((p) => p.src), ['stage', null, 'core']);
        assert.deepEqual(avatarElement(m, 'SB').positions.map((p) => p.text), ['NAV CRUISE', '', 'NAV WP']);
        assert.deepEqual(avatarElement(m, 'SF').positions.map((p) => p.label), ['Up', 'Down']);
        assert.deepEqual(sd.edges, [900, 1250, 1750, 2100]);
    });

    test('status: used = has a channel; free switch, analog elements and unverified 6POS', () => {
        const m = model('horus', 'none');
        assert.equal(avatarElement(m, 'SG').used, true);    // channel from stage proving, free in none
        assert.equal(avatarElement(m, 'SG').channel, 11);
        const sixPos = avatarElement(m, '6POS');
        assert.equal(sixPos.used, false);
        assert.equal(sixPos.unverified, true);
        assert.match(sixPos.verifyNote, /X10S not verified/);
        assert.equal(avatarElement(m, 'SA').unverified, false);
        assert.equal(avatarElement(m, 'S1').kind, 'pot');
        assert.equal(avatarElement(m, 'LS').kind, 'slider');
        assert.equal(avatarElement(m, 'T1').kind, 'trim');
        assert.equal(avatarElement(m, 'S1').channel, undefined);
        assert.deepEqual(m.unplaced, ['T5', 'T6']);
        assert.equal(avatarElement(m, 'T5').place, null);
    });

    test('GX12: free buttons SA/SD, GR1 with six button points, anchor in the middle', () => {
        const m = model('gx12');
        const channels = {};
        m.elements.filter((e) => e.kind === 'switch').forEach((e) => { channels[e.name] = e.channel; });
        assert.deepEqual(channels, { SA: null, SB: 6, SC: 8, SD: null, SE: 7, SF: 5, SG: 9, SH: 10, GR1: 11 });
        const gr1 = avatarElement(m, 'GR1');
        assert.equal(gr1.place.points.length, 6);
        assert.ok(Math.abs(gr1.place.x - 0.51) < 1e-9);    // (0.39+0.43+0.47+0.55+0.59+0.63)/6
        assert.ok(Math.abs(gr1.place.y - 0.71) < 1e-9);
        assert.deepEqual(gr1.positions.map((p) => p.modes), [[BOX.OSD_ALT_1], [BOX.OSD_ALT_2], [BOX.OSD_ALT_3], [], [], []]);
        assert.deepEqual(gr1.edges, [900, 1100, 1300, 1500, 1700, 1900, 2100]);
        assert.deepEqual(m.unplaced, []);
    });

    test('sticks derived from the trims (horizontal trim x, vertical trim y)', () => {
        assert.deepEqual(model('horus').sticks, [
            { face: 'front', side: 'left', x: 0.24, y: 0.62 }, { face: 'front', side: 'right', x: 0.76, y: 0.62 }]);
        assert.deepEqual(model('gx12').sticks, [
            { face: 'front', side: 'left', x: 0.25, y: 0.55 }, { face: 'front', side: 'right', x: 0.725, y: 0.55 }]);
    });

    test('every position cell equals the table cell (one truth)', () => {
        ['horus', 'gx12'].forEach((tx) => ['none', 'proving', 'mission'].forEach((stage) => {
            const overrides = tx === 'horus' ? { SB: { 1: [BOX.BEEPER, BOX.BLACKBOX] } } : {};
            const view = buildWizardView({ transmitter: tx, stage, overrides });
            const m = buildAvatarModel(view);
            view.rows.forEach((row) => {
                const e = avatarElement(m, row.sw);
                assert.equal(e.channel, row.channel, `${tx} ${stage} ${row.sw}`);
                row.cells.forEach((cell) => {
                    const p = e.positions[cell.pos];
                    assert.deepEqual([p.value, p.text, p.src, p.locked], [cell.value, cell.text, cell.src, cell.locked]);
                });
            });
        }));
    });

    test('user override shows up with all its modes', () => {
        const overrides = setCellOverride(TEMPLATES.horus, PROFILES.horus, {}, 'SB', 1, `${BOX.BEEPER}+${BOX.BLACKBOX}`);
        const sb = avatarElement(model('horus', 'mission', overrides), 'SB');
        assert.deepEqual(sb.positions[1].modes, [BOX.BEEPER, BOX.BLACKBOX]);
        assert.equal(sb.positions[1].src, 'user');
        assert.equal(sb.positions[1].value, '13+26');
    });

    test('unknown transmitter throws', () => {
        assert.throws(() => buildAvatarModel({ transmitter: 'taranis', rows: [] }), /Unknown transmitter/);
    });
});

describe('click on a position: same override logic as the table', () => {
    test('editable cell: target with the cell, setCellOverride changes it', () => {
        const m = model('horus');
        assert.deepEqual(avatarPickTarget(m, 'SB', '1'), { sw: 'SB', pos: 1, label: 'Mid', value: '', text: '' });
        assert.deepEqual(avatarPickTarget(m, 'SD', 0), { sw: 'SD', pos: 0, label: 'Up', value: String(BOX.NAV_POSHOLD), text: 'NAV POSHOLD' });
        const next = setCellOverride(TEMPLATES.horus, PROFILES.horus, {}, 'SB', 1, String(BOX.BEEPER));
        assert.deepEqual(next, { SB: { 1: BOX.BEEPER } });
    });

    test('GX12 GR1 button and free button SA are editable', () => {
        const m = model('gx12');
        assert.equal(avatarPickTarget(m, 'GR1', 5).label, '6');
        assert.equal(avatarPickTarget(m, 'SA', 1).label, 'Pressed');
    });

    test('core cells, unknown switches and positions give no target', () => {
        const m = model('horus');
        assert.equal(avatarPickTarget(m, 'SF', 1), null);     // ARM
        assert.equal(avatarPickTarget(m, 'SD', 2), null);     // RTH
        assert.equal(avatarPickTarget(m, 'SA', 0), null);     // stabilisation
        assert.equal(avatarPickTarget(m, 'SA', 1), null);
        assert.equal(avatarPickTarget(m, 'GR1', 0), null);    // GX12 element, Horus model
        assert.equal(avatarPickTarget(m, 'SB', 3), null);
        assert.equal(avatarPickTarget(m, 'SB', -1), null);
        assert.equal(avatarPickTarget(m, 'SB', 'x'), null);
        assert.equal(avatarPickTarget(m, 'S1', 0), null);     // pot
        assert.equal(avatarPickTarget(null, 'SB', 0), null);
    });
});

describe('live state', () => {
    const armed = (id) => id === BOX.ARM;

    test('Horus mission: position, mode state on/inRange/free per switch', () => {
        const m = model('horus');
        const live = avatarLiveState(m, {
            channels: rc({ 5: 2012, 6: 1500, 7: 988, 8: 1250, 9: 1749, 10: 2099, 11: 2100, 12: 1500 }),
            activeChannels: 11, isModeActive: armed, acroActive: true,
        });
        assert.deepEqual(live, {
            SA: { signal: LIVE_OK, us: 1500, pos: 1, state: 'on', modes: [{ mode: ACRO, state: 'on' }] },
            SB: { signal: LIVE_OK, us: 1250, pos: 1, state: 'free', modes: [] },
            SC: { signal: LIVE_OK, us: 1749, pos: 1, state: 'free', modes: [] },
            SD: { signal: LIVE_OK, us: 988, pos: 0, state: 'inRange', modes: [{ mode: BOX.NAV_POSHOLD, state: 'inRange' }] },
            SE: { signal: LIVE_OK, us: 2099, pos: 2, state: 'free', modes: [] },
            SF: { signal: LIVE_OK, us: 2012, pos: 1, state: 'on', modes: [{ mode: BOX.ARM, state: 'on' }] },
            SG: { signal: LIVE_OUT_OF_RANGE, us: 2100, pos: null, state: null, modes: [] },
            SH: { signal: LIVE_NO_SIGNAL, us: null, pos: null, state: null, modes: [] },
        });
    });

    test('ACRO without the tab reporting ACRO: inRange; several modes: each its own state', () => {
        const overrides = { SB: { 1: [BOX.BEEPER, BOX.BLACKBOX] } };
        const m = model('horus', 'mission', overrides);
        const live = avatarLiveState(m, { channels: rc({ 6: 1500, 8: 1500 }), activeChannels: 16, isModeActive: (id) => id === BOX.BLACKBOX });
        assert.deepEqual(live.SA.modes, [{ mode: ACRO, state: 'inRange' }]);
        assert.equal(live.SA.state, 'inRange');
        assert.deepEqual(live.SB.modes, [{ mode: BOX.BEEPER, state: 'inRange' }, { mode: BOX.BLACKBOX, state: 'on' }]);
        assert.equal(live.SB.state, 'on');
    });

    test('free switches (no channel) and analog elements get no live state', () => {
        const live = avatarLiveState(model('gx12'), { channels: rc({}), activeChannels: 16 });
        assert.deepEqual(Object.keys(live).sort(), ['GR1', 'SB', 'SC', 'SE', 'SF', 'SG', 'SH']);
    });

    test('failure 1: value outside all ranges (failsafe, < 900, >= 2100, no number): no active position', () => {
        const m = model('horus');
        [[899, 899], [875, 875], [750, 750], [0, 0], [2100, 2100], [2250, 2250],
            [Number.NaN, null], [undefined, null], [null, null], ['1500', null]].forEach(([value, us]) => {
            const live = avatarLiveState(m, { channels: rc({ 5: value }), activeChannels: 16, isModeActive: () => true });
            assert.equal(live.SF.signal, LIVE_OUT_OF_RANGE, String(value));
            assert.equal(live.SF.us, us, String(value));
            assert.equal(live.SF.pos, null);
            assert.equal(live.SF.state, null);
            assert.deepEqual(live.SF.modes, []);
        });
    });

    test('failure 2: receiver delivers fewer channels than the switch needs: no signal', () => {
        const m = model('horus');
        const eight = avatarLiveState(m, { channels: rc({ 5: 2012, 8: 1500, 9: 1500, 12: 2012 }), activeChannels: 8 });
        assert.equal(eight.SF.signal, LIVE_OK);
        assert.equal(eight.SB.signal, LIVE_OK);      // CH8
        assert.equal(eight.SC.signal, LIVE_NO_SIGNAL); // CH9, value present but not delivered
        assert.equal(eight.SC.pos, null);
        assert.equal(eight.SH.signal, LIVE_NO_SIGNAL);
        [0, 4, undefined, Number.NaN, -1].forEach((activeChannels) => {
            const live = avatarLiveState(m, { channels: rc({ 5: 2012 }), activeChannels });
            Object.values(live).forEach((s) => assert.equal(s.signal, LIVE_NO_SIGNAL, String(activeChannels)));
        });
        assert.doesNotThrow(() => avatarLiveState(m, { channels: null, activeChannels: 16 }));
        assert.doesNotThrow(() => avatarLiveState(m));
    });

    test('failure 3: transmitter change while live data runs: new switches only, all reported changed', () => {
        const live = createAvatarLive();
        const input = { channels: rc({ 5: 2012, 6: 988, 7: 1500, 8: 1500, 9: 988, 10: 988, 11: 1500, 12: 988 }), activeChannels: 16 };
        live.attach(model('horus'));
        const horus = live.tick(input);
        assert.deepEqual(Object.keys(horus.state).sort(), ['SA', 'SB', 'SC', 'SD', 'SE', 'SF', 'SG', 'SH']);
        assert.deepEqual(live.tick(input).changed, []);
        const moved = live.tick({ ...input, channels: rc({ 5: 988, 6: 988, 7: 1500, 8: 1500, 9: 988, 10: 988, 11: 1500, 12: 988 }) });
        assert.deepEqual(moved.changed, ['SF']);
        assert.equal(moved.state.SF.pos, 0);

        live.attach(model('gx12'));
        const gx12 = live.tick(input);
        assert.deepEqual(Object.keys(gx12.state).sort(), ['GR1', 'SB', 'SC', 'SE', 'SF', 'SG', 'SH']);
        assert.deepEqual(gx12.changed.sort(), ['GR1', 'SB', 'SC', 'SE', 'SF', 'SG', 'SH']);
        assert.equal(gx12.state.SB.pos, 0);             // GX12 SB (stab) on CH6
        assert.deepEqual(gx12.state.SB.modes, [{ mode: BOX.ANGLE, state: 'inRange' }]);
        assert.equal(gx12.state.SE.pos, 1);             // GX12 SE (RTH) on CH7, Mid
        assert.equal(gx12.state.GR1.pos, 3);            // CH11 1500 = start of button 4 (inclusive)
        assert.equal(live.model.transmitter, 'gx12');

        const svg = renderAvatarSvg(live.model, 'front', TEXTS) + renderAvatarSvg(live.model, 'top', TEXTS);
        assert.equal(count(svg, 'data-sw="6POS"'), 0);
        assert.equal(count(svg, 'class="radio-avatar-row editable" data-sw="SD"'), 2);   // GX12 SD: 2-position button
    });

    test('failure 4: core cell override from a manipulated store is dropped; avatar keeps the lock', () => {
        const setup = normalizeWizardSetup({ stage: 'mission', overrides: { horus: { SF: { 1: BOX.BEEPER }, SA: { 1: BOX.HORIZON }, SD: { 2: null }, SB: { 1: BOX.BEEPER } } } });
        assert.deepEqual(setup.overrides.horus, { SB: { 1: BOX.BEEPER } });
        const m = model('horus', 'mission', setup.overrides.horus);
        assert.deepEqual(avatarElement(m, 'SF').positions[1].modes, [BOX.ARM]);
        assert.equal(avatarElement(m, 'SF').positions[1].locked, true);
        assert.deepEqual(avatarElement(m, 'SA').positions[1].modes, [ACRO]);
        assert.deepEqual(avatarElement(m, 'SD').positions[2].modes, [BOX.NAV_RTH]);
        assert.equal(avatarPickTarget(m, 'SF', 1), null);
        // Even when the click handler is bypassed, the override logic leaves the core alone.
        assert.deepEqual(setCellOverride(TEMPLATES.horus, PROFILES.horus, setup.overrides.horus, 'SF', 1, String(BOX.BEEPER)), { SB: { 1: BOX.BEEPER } });
        // Raw, unsanitised overrides reaching the view would change the core; the tab never passes those.
        const svg = renderAvatarSvg(m, 'top', TEXTS);
        assert.match(svg, /class="radio-avatar-row locked" data-sw="SF" data-pos="1"/);
    });

    test('failure 5: detached (tab left, wizard off): tick does nothing and never throws', () => {
        const live = createAvatarLive();
        assert.equal(live.tick({ channels: rc({ 5: 2012 }), activeChannels: 16 }), null);
        live.attach(model('horus'));
        assert.ok(live.tick({ channels: rc({ 5: 2012 }), activeChannels: 16 }));
        live.detach();
        assert.equal(live.model, null);
        assert.equal(live.tick({ channels: rc({ 5: 2012 }), activeChannels: 16 }), null);
        assert.equal(live.tick(undefined), null);
        live.attach(null);
        assert.equal(live.tick({ channels: rc({}), activeChannels: 16 }), null);
        // Re-attached after a detach: everything counts as changed again (no stale DOM state kept).
        live.attach(model('horus'));
        assert.equal(live.tick({ channels: rc({}), activeChannels: 16 }).changed.length, 8);
    });
});

describe('SVG markup', () => {
    test('escaping', () => {
        assert.equal(escapeSvg('<a&"b>'), '&lt;a&amp;&quot;b&gt;');
    });

    test('position symbols per type', () => {
        assert.deepEqual(positionSymbols(el('horus', 'SA')), ['↑', '–', '↓']);
        assert.deepEqual(positionSymbols(el('horus', 'SF')), ['↑', '↓']);
        assert.deepEqual(positionSymbols(el('horus', 'SH')), ['○', '●']);
        assert.deepEqual(positionSymbols(el('gx12', 'GR1')), ['1', '2', '3', '4', '5', '6']);
    });

    test('Horus mission: rows per face, locked rows, unverified 6POS, unplaced note, channel headers', () => {
        const m = model('horus');
        const front = renderAvatarSvg(m, 'front', TEXTS);
        const top = renderAvatarSvg(m, 'top', TEXTS);
        assert.equal(count(front, 'class="radio-avatar-row '), 3 * 4 + 6);
        assert.equal(count(top, 'class="radio-avatar-row '), 3 + 2 + 3 + 2);
        assert.equal(count(front, 'class="radio-avatar-row locked"'), 4);   // SA x3, SD Down
        assert.equal(count(top, 'class="radio-avatar-row locked"'), 1);     // SF Down
        assert.equal(count(front, 'class="radio-avatar-lock"'), 4);
        assert.match(front, /class="radio-avatar-callout free unverified" data-sw="6POS"/);
        assert.match(front, /class="radio-avatar-el radio-avatar-switch free unverified" data-sw="6POS"/);
        assert.match(front, /6POS \(not verified\)/);
        assert.match(front, /Not drawn: T5, T6/);
        assert.equal(count(top, 'Not drawn'), 0);
        assert.match(top, />SF → CH5</);
        assert.match(front, />SA → CH6</);
        assert.match(front, /<tspan data-mode="ACRO">ACRO<\/tspan>/);
        assert.equal(count(front, 'data-sw="SE"'), 0);
        assert.equal(count(front, 'class="radio-avatar-stick"'), 2);
        assert.equal(count(top, 'class="radio-avatar-stick"'), 0);
        assert.equal(count(front, 'class="radio-avatar-el radio-avatar-analog"'), 2 + 2 + 4);   // S1 S2, LS RS, T1-T4
    });

    test('GX12: GR1 buttons are click targets, free buttons labelled without channel', () => {
        const front = renderAvatarSvg(model('gx12'), 'front', TEXTS);
        assert.equal(count(front, 'class="radio-avatar-btn editable" data-sw="GR1"'), 6);
        assert.match(front, /class="radio-avatar-callout free" data-sw="SA"/);
        assert.match(front, />no channel</);
        assert.match(front, />GR1 → CH11</);
        assert.match(front, /<tspan data-mode="42">OSD ALT 1<\/tspan>/);
    });

    test('several modes in one row: one tspan per mode', () => {
        const front = renderAvatarSvg(model('horus', 'mission', { SB: { 1: [BOX.BEEPER, BOX.BLACKBOX] } }), 'front', TEXTS);
        assert.match(front, /<tspan data-mode="13">BEEPER<\/tspan> \+ <tspan data-mode="26">BLACKBOX<\/tspan>/);
    });

    test('glyphs of every view do not collide; shoulder glyphs inside the shoulder, marks inside the strip', () => {
        ['horus', 'gx12'].forEach((tx) => ['front', 'top'].forEach((face) => {
            const m = model(tx);
            const boxes = glyphBoxes(m, face);
            assert.ok(boxes.length > 0);
            boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
                const apart = a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;
                assert.ok(apart, `${tx} ${face}: ${a.name} collides with ${b.name}`);
            }));
            if (face !== 'top') return;
            const t = tiltProjection(m);
            boxes.forEach((b) => {
                if (b.name.startsWith('front:')) {
                    assert.ok(b.y0 >= t.edgeY && b.y1 <= t.stripBottom, `${tx} ${b.name} outside the strip`);
                } else if (b.name.startsWith('label:') || b.name.startsWith('stick-')) {
                    assert.ok(b.y0 >= t.edgeY, `${tx} ${b.name} above the front edge`);
                } else {
                    assert.ok(b.y0 >= 20 && b.y1 <= t.edgeY, `${tx} ${b.name} over the shoulder edge`);
                }
            });
        }));
    });

    test('callouts never overlap each other and stay on the canvas', () => {
        ['horus', 'gx12'].forEach((tx) => ['front', 'top'].forEach((face) => {
            const g = avatarGeometry(model(tx), face);
            assert.ok(g.boxes.length > 0);
            g.boxes.forEach((a, i) => {
                assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= g.width && a.y + a.h <= g.height, `${tx} ${face} ${a.sw}`);
                g.boxes.slice(i + 1).forEach((b) => {
                    const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
                    assert.ok(apart, `${tx} ${face}: ${a.sw} overlaps ${b.sw}`);
                });
            });
            const svg = renderAvatarSvg(model(tx), face, TEXTS);
            assert.match(svg, new RegExp(`viewBox="0 0 ${g.width} ${g.height}"`));
            assert.doesNotMatch(svg, /NaN|undefined/);
        }));
    });
});

describe('tilted shoulder view (75 deg)', () => {
    const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 0.01, `${label}: ${actual} != ${expected}`);

    test('foreshortening: shoulder by sin 75, front face by cos 75', () => {
        const h = tiltProjection(model('horus'));
        close(h.topDepth, 236.652, 'Horus shoulder depth');
        close(h.frontScale, 121.386, 'Horus front scale');
        close(h.edgeY, 304.652, 'Horus front edge');
        const g = tiltProjection(model('gx12'));
        close(g.topDepth, 236.652, 'GX12 shoulder depth');
        close(g.frontScale, 141.315, 'GX12 front scale');
        // Camera straight down: full depth, no front face; level: no shoulder.
        close(tiltProjection(model('horus'), 90).topDepth, 245, 'tilt 90');
        close(tiltProjection(model('horus'), 90).frontScale, 0, 'tilt 90 front');
        close(tiltProjection(model('horus'), 0).topDepth, 0, 'tilt 0');
    });

    test('points land where expected: rear edge on top, front edge meets the front face', () => {
        const t = tiltProjection(model('horus'));
        const se = t.project('top', 0.12, 0.035);          // Horus SE
        close(se.x, 384, 'SE x');
        close(se.y, 272.369, 'SE y');                       // 44 + 0.965 * 236.652
        close(t.project('top', 0.5, 1).y, 44, 'rear edge');
        close(t.project('top', 0.5, 0).y, 280.652, 'layout front edge, pad inside the body');
        const sa = t.project('front', 0.08, 0.20);         // Horus SA
        close(sa.x, 356, 'SA x');
        close(sa.y, 328.929, 'SA y');                       // 304.652 + 0.2 * 121.386
        close(t.project('front', 0.5, 0).y, 304.652, 'front face top edge');
        close(t.project('top', 0.3, 0.5).x, t.project('front', 0.3, 0.5).x, 'same x on both faces');
        assert.ok(se.y < t.edgeY && t.edgeY < sa.y);
    });

    test('front strip and orientation marks: upper front elements only, no callouts, no live hooks', () => {
        const horus = model('horus');
        close(frontMarkEnd(horus), 0.26, 'Horus marks');
        close(tiltProjection(horus).labelY, 344.212, 'Horus names');                 // 304.652 + 31.560 + 8
        assert.deepEqual(tiltGhosts(horus).map((e) => e.name).sort(), ['6POS', 'S1', 'S2', 'SA', 'SB', 'SC', 'SD']);
        const gx12 = model('gx12');
        close(frontMarkEnd(gx12), 0.14, 'GX12 marks');
        assert.deepEqual(tiltGhosts(gx12).map((e) => e.name).sort(), ['SA', 'SD']);

        const svg = renderAvatarSvg(horus, 'top', TEXTS);
        assert.equal(count(svg, 'class="radio-avatar-ghost '), 7);
        assert.match(svg, /class="radio-avatar-ghost used" data-el="SA"/);
        assert.match(svg, /class="radio-avatar-ghost free" data-el="6POS"/);
        assert.match(svg, /class="radio-avatar-ghost analog" data-el="S1"/);
        assert.equal(count(svg, 'data-sw="SA"'), 0);       // SA keeps its callout in the front view only
        assert.equal(count(svg, 'class="radio-avatar-callout '), 4);
        assert.equal(count(svg, 'class="radio-avatar-cut"'), 1);
        const front = renderAvatarSvg(horus, 'front', TEXTS);
        assert.equal(count(front, 'radio-avatar-ghost'), 0);
        assert.equal(count(renderAvatarSvg(gx12, 'top', TEXTS), 'class="radio-avatar-ghost '), 2);
    });

    test('sticks: strip reaches below the gimbals, gimbal flattened by cos, stick shifted down by sin', () => {
        const horus = model('horus');
        const t = tiltProjection(horus);
        close(frontStripEnd(horus), 0.776866, 'Horus strip');
        close(t.stripBottom, 398.952, 'Horus strip bottom');                         // 304.652 + 0.776866 * 121.386
        const left = t.stick(horus.sticks[0]);
        close(left.cx, 468, 'left stick x');
        close(left.cy, 379.911, 'left stick y');                                     // 304.652 + 0.62 * 121.386
        close(left.rx, 59.5, 'gimbal rx');
        close(left.ry, 15.4, 'gimbal ry');
        close(left.headX, 468, 'cap x');
        close(left.headY, 406.957, 'cap y');                                        // 379.911 + 27.046
        close(left.headR, 20.825, 'cap r');
        close(t.stick(horus.sticks[1]).cx, 832, 'right stick x');
        assert.ok(left.cy + left.ry < t.stripBottom, 'gimbal inside the strip');

        const gx12 = model('gx12');
        const tg = tiltProjection(gx12);
        close(frontStripEnd(gx12), 0.688974, 'GX12 strip');
        close(tg.stripBottom, 402.014, 'GX12 strip bottom');                         // 304.652 + 0.688974 * 141.315
        const g = tg.stick(gx12.sticks[1]);
        close(g.cx, 807.5, 'GX12 right stick x');
        close(g.cy, 382.375, 'GX12 right stick y');                                 // 304.652 + 0.55 * 141.315
        close(g.headY, 409.421, 'GX12 cap y');

        ['horus', 'gx12'].forEach((tx) => {
            const m = model(tx);
            const svg = renderAvatarSvg(m, 'top', TEXTS);
            assert.equal(count(svg, 'class="radio-avatar-stick radio-avatar-stick-tilt"'), 2);
            assert.equal(count(svg, 'data-sw="stick'), 0);
            const geo = avatarGeometry(m, 'top');
            m.sticks.forEach((st) => {
                const k = tiltProjection(m).stick(st);
                assert.ok(k.headY + k.headR <= geo.height, `${tx} cap on the canvas`);
            });
        });
    });

    test('leader lines do not cross other glyphs, marks, names or sticks', () => {
        // Segment against box: clip the segment to the box (Liang-Barsky); touching edges count as free.
        const crosses = (x1, y1, x2, y2, b) => {
            let t0 = 0;
            let t1 = 1;
            const dx = x2 - x1;
            const dy = y2 - y1;
            const edges = [[-dx, x1 - b.x0], [dx, b.x1 - x1], [-dy, y1 - b.y0], [dy, b.y1 - y1]];
            for (const [p, q] of edges) {
                if (p === 0) { if (q <= 0) return false; continue; }
                const r = q / p;
                if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
            }
            return t1 - t0 > 1e-6;
        };
        const found = [];
        ['horus', 'gx12'].forEach((tx) => ['front', 'top'].forEach((face) => {
            const m = model(tx);
            const g = avatarGeometry(m, face);
            const boxes = glyphBoxes(m, face);
            g.boxes.forEach((b) => {
                const sx = b.side === 'left' ? b.x + b.w : b.x;
                const sy = b.y + b.h / 2;
                boxes.filter((x) => x.name !== b.sw && !x.name.startsWith(`${b.sw}#`)).forEach((x) => {
                    if (crosses(sx, sy, b.ex, b.ey, x)) found.push(`${tx} ${face}: ${b.sw} over ${x.name}`);
                });
            });
        }));
        // Known in the front view (left as it is, reported): the leader runs under the element,
        // which is drawn on top of it. The tilted views must stay free.
        assert.deepEqual(found, ['horus front: 6POS over S2', 'gx12 front: GR1 over T4']);
    });
});
