#!/usr/bin/env node
/**
 * Transmitter avatar with the RadioMaster Pocket layout, checked only through the public
 * functions of js/radioAvatar.js and js/radioAvatarSvg.js (those files belong to the avatar work
 * and are not changed for the Pocket).
 *
 * Expected values written by hand from js/radioSetup/templates.js (pocket layout, an estimate):
 *   shoulder (face 'top'): SA 0.10, SB 0.21, SE 0.32 left; SC 0.79, SD 0.90 right, all y 0.45.
 *   front: T1 h (0.25, 0.86), T2 v (0.41, 0.55), T3 v (0.59, 0.55), T4 h (0.75, 0.86);
 *   derived sticks (x of the horizontal trim, y of the vertical trim): left (0.25, 0.55),
 *   right (0.75, 0.55). S1 has no place -> listed as unplaced.
 *   Channels: SA CH5, SB CH6, SC CH7, SD CH8, SE CH9 (core first, then inventory order).
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildAvatarModel, avatarElement } from '../js/radioAvatar.js';
import { renderAvatarSvg, avatarGeometry, glyphBoxes, tiltProjection } from '../js/radioAvatarSvg.js';
import { buildWizardView } from '../js/radioWizardPanel.js';

const TEXTS = { title: 'avatar', free: 'free', locked: 'locked', notMixed: 'no channel', unverified: 'not verified', unplaced: (list) => `Not drawn: ${list}` };
const model = (stage = 'mission') => buildAvatarModel(buildWizardView({ transmitter: 'pocket', stage }));

describe('Pocket avatar', () => {
    test('model: places, channels, derived sticks, unplaced pot', () => {
        const m = model();
        assert.equal(m.transmitter, 'pocket');
        assert.deepEqual(['SA', 'SB', 'SC', 'SD', 'SE'].map((sw) => avatarElement(m, sw).channel), [5, 6, 7, 8, 9]);
        assert.deepEqual(['SA', 'SB', 'SE', 'SC', 'SD'].map((sw) => avatarElement(m, sw).place.face), ['top', 'top', 'top', 'top', 'top']);
        assert.deepEqual(m.sticks.map((s) => [s.side, s.x, s.y]), [['left', 0.25, 0.55], ['right', 0.75, 0.55]]);
        assert.deepEqual(m.unplaced, ['S1']);
        assert.equal(avatarElement(m, 'S1').unverified, true);
    });

    test('glyphs do not collide in either view; shoulder glyphs inside the shoulder', () => {
        for (const stage of ['none', 'proving', 'mission']) {
            const m = model(stage);
            ['front', 'top'].forEach((face) => {
                const boxes = glyphBoxes(m, face);
                assert.ok(boxes.length > 0, `${stage} ${face}`);
                boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
                    const apart = a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;
                    assert.ok(apart, `${stage} ${face}: ${a.name} collides with ${b.name}`);
                }));
            });
            const t = tiltProjection(m);
            const SWITCHES = ['SA', 'SB', 'SC', 'SD', 'SE'];
            const top = glyphBoxes(m, 'top').filter((b) => SWITCHES.includes(b.name));
            assert.deepEqual(top.map((b) => b.name).sort(), SWITCHES);
            top.forEach((b) => assert.ok(b.y0 >= 20 && b.y1 <= t.edgeY, `${b.name} over the shoulder edge`));
        }
    });

    test('callouts: five on the shoulder, none on the front, no overlap, on the canvas', () => {
        const m = model();
        assert.equal(avatarGeometry(m, 'front').boxes.length, 0);
        const g = avatarGeometry(m, 'top');
        assert.deepEqual(g.boxes.map((b) => [b.sw, b.side]).sort(), [['SA', 'left'], ['SB', 'left'], ['SC', 'right'], ['SD', 'right'], ['SE', 'left']]);
        g.boxes.forEach((a, i) => {
            assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= g.width && a.y + a.h <= g.height, a.sw);
            g.boxes.slice(i + 1).forEach((b) => {
                const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
                assert.ok(apart, `${a.sw} overlaps ${b.sw}`);
            });
        });
    });

    test('SVG of both faces renders without NaN; front names the unplaced pot', () => {
        const m = model();
        ['front', 'top'].forEach((face) => {
            const g = avatarGeometry(m, face);
            const svg = renderAvatarSvg(m, face, TEXTS);
            assert.match(svg, new RegExp(`viewBox="0 0 ${g.width} ${g.height}"`), face);
            assert.doesNotMatch(svg, /NaN|undefined/, face);
        });
        assert.match(renderAvatarSvg(m, 'front', TEXTS), /Not drawn: S1/);
        const top = renderAvatarSvg(m, 'top', TEXTS);
        ['SA', 'SB', 'SC', 'SD', 'SE'].forEach((sw) => assert.match(top, new RegExp(`data-sw="${sw}"`), sw));
    });
});
