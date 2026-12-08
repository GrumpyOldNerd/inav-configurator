'use strict';

// Transmitter avatar of the Modes & Radio Wizard panel: view model and live state. Pure: no DOM,
// no FC, no MSP. The avatar is a second view of buildWizardView()'s data (same cells, channels and
// lock), so it can never show an assignment the table would not show. Live positions use the
// range edges of js/radioSetup/ranges.js (positionEdges), i.e. the same edges the mode ranges are
// built from; the markup is drawn by js/radioAvatarSvg.js, the tab only moves CSS classes.
// Shape and places come from the drawing of the dropdown row (js/radioSetup/drawings).

import { TEMPLATES, ACRO, isSwitch, positionEdges, isRangeActive, cellModes, radioById, CHANNEL_RANGE_MIN, CHANNEL_RANGE_MAX } from './radioSetup/index.js';
import { radioDrawing } from './radioSetup/drawings/index.js';
import { decodeCell } from './radioWizardPanel.js';

export const AVATAR_FACES = Object.freeze(['front', 'top']);

// Live signal of a switch with a channel:
//   'ok'          the channel value lies in the range of one position
//   'outOfRange'  the receiver delivers the channel, but no position owns its value (< 900,
//                 >= 2100, not a number: no FC data, failsafe value) - no position is active
//   'noSignal'    the receiver delivers fewer channels than the switch needs
export const LIVE_OK = 'ok';
export const LIVE_OUT_OF_RANGE = 'outOfRange';
export const LIVE_NO_SIGNAL = 'noSignal';

const KINDS = Object.freeze({ pot: 'pot', slider: 'slider' });

// Plausible values of a proportional channel, the span of the mode ranges.
const PROPORTIONAL_EDGES = Object.freeze([CHANNEL_RANGE_MIN, CHANNEL_RANGE_MAX]);

// Position index whose range [edges[p], edges[p + 1]) holds the value, as INAV tests a mode range
// (start inclusive, end exclusive, rc_modes.c:249-250). null when no position owns it.
function positionInEdges(edges, us) {
    if (typeof us !== 'number' || !Number.isFinite(us)) {
        return null;
    }
    for (let p = 0; p + 1 < edges.length; p++) {
        if (isRangeActive({ start: edges[p], end: edges[p + 1] }, us)) {
            return p;
        }
    }
    return null;
}

// Position of a switch element (template inventory) for an output value in microseconds.
export function switchPosition(element, us) {
    return isSwitch(element) ? positionInEdges(positionEdges(element), us) : null;
}

// ---- places ------------------------------------------------------------------------------------

const FUNCTION_BUTTON = /^SW(\d+)$/;

// Place of a control of the drawing on its face, in drawing units; null = unknown.
function placement(control) {
    if (!control || !AVATAR_FACES.includes(control.face)) {
        return null;
    }
    const out = { face: control.face, x: control.x, y: control.y };
    if (control.points) {
        // Anchor of a multi-button element: middle of its buttons.
        out.points = control.points.map((p) => [p[0], p[1]]);
        out.x = out.points.reduce((s, p) => s + p[0], 0) / out.points.length;
        out.y = out.points.reduce((s, p) => s + p[1], 0) / out.points.length;
    }
    out.side = control.side || (out.x < 50 ? 'left' : 'right');
    ['on', 'r', 'orient', 'len', 'form', 'size', 'rot', 'sym'].forEach((key) => { if (control[key] !== undefined) out[key] = control[key]; });
    return out;
}

// Function buttons [[number, control]] as one control with a point per button.
function buttonBlock(buttons) {
    if (!buttons.length || buttons.some(([, c]) => !c || !c.face)) return null;
    const first = buttons[0][1];
    const block = { face: first.face, points: buttons.map(([, c]) => [c.x, c.y]) };
    if (first.sym) block.sym = first.sym;
    if (first.side) block.side = first.side;
    if (buttons.some(([, c]) => c.verified === false)) block.verified = false;
    return block;
}

const functionButtons = (names, controls) => names.filter((name) => FUNCTION_BUTTON.test(name))
    .map((name) => [Number(FUNCTION_BUTTON.exec(name)[1]), controls[name]])
    .sort((a, b) => a[0] - b[0]);

// Place or name of a control is not proven: the drawing or the template's element says so. A drawing
// cannot clear the doubt of the template, because Apply and the model export are blocked by it.
const isUnverified = (control, element) => [control, element].some((c) => Boolean(c) && c.verified === false);

// Control of a template element: by the name printed on the radio (label), else by its EdgeTX name;
// a group GR<n> stands for all function buttons.
function templateControl(drawing, name) {
    const found = Object.entries(drawing.controls).find(([key, c]) => (c.label || key) === name);
    if (found) return found[1];
    return /^GR\d+$/.test(name) ? buttonBlock(functionButtons(Object.keys(drawing.controls), drawing.controls)) : null;
}

const GENERIC_FRONT = [['M', 5, 10], ['Q', 5, 2, 14, 2], ['L', 86, 2], ['Q', 95, 2, 95, 10], ['L', 99, 80], ['Q', 100, 98, 90, 98], ['L', 82, 98],
    ['Q', 75, 98, 72, 90], ['L', 28, 90], ['Q', 25, 98, 18, 98], ['L', 10, 98], ['Q', 0, 98, 1, 80]];

// Plain body for a template whose row has no drawing: the template's own layout (0..1 per face).
// Sticks are not part of it; one is drawn per side where a horizontal and a vertical trim exist:
// the horizontal trim sits below the stick, the vertical one beside it.
function genericDrawing(template) {
    const layout = template.layout || { aspect: 0.7, elements: {} };
    const height = Math.round(layout.aspect * 100);
    const depth = 35;
    const controls = {};
    const trims = [];
    Object.entries(layout.elements).forEach(([name, e]) => {
        if (!AVATAR_FACES.includes(e.face)) return;
        const scale = e.face === 'top' ? depth : height;
        const c = { face: e.face, side: e.side, x: e.x * 100, y: e.y * scale };
        if (e.points) c.points = e.points.map((p) => [p[0] * 100, p[1] * scale]);
        if (e.orient) c.orient = e.orient;
        if (e.len) c.len = e.len * (e.orient === 'v' ? scale : 100);
        const element = template.inventory.find((i) => i.name === name);
        if (element && element.type === 'trim') trims.push({ ...c, name });
        else controls[name] = c;
    });
    const sticks = ['left', 'right'].map((side) => {
        const h = trims.find((t) => t.side === side && t.orient === 'h');
        const v = trims.find((t) => t.side === side && t.orient === 'v');
        return h && v ? { x: h.x, y: v.y, r: 8.5 } : null;
    }).filter(Boolean);
    const body = `${GENERIC_FRONT.map(([cmd, ...v]) => cmd + v.map((n, i) => (i % 2 ? (n * height) / 100 : n)).join(' ')).join(' ')} Z`;
    return {
        front: { height, behind: [], body, details: [], sticks, trims },
        top: { depth, behind: [], body: `M1,-1 L3,${depth - 10} Q3,${depth} 12,${depth} L88,${depth} Q97,${depth} 97,${depth - 10} L99,-1 Z`, details: [] },
        controls,
    };
}

// What every avatar has beside its controls.
function avatarBase(drawing, elements) {
    const trims = drawing.front.trims.map((t) => ({
        name: t.name || '', type: 'trim', kind: 'trim', unverified: false, verifyNote: '',
        place: { face: 'front', side: t.x < 50 ? 'left' : 'right', x: t.x, y: t.y, orient: t.orient, len: t.len, rot: t.rot },
    }));
    return {
        drawing,
        faces: drawing.top ? AVATAR_FACES : ['front'],
        elements: elements.concat(trims),
        sticks: drawing.front.sticks.map((s) => ({ face: 'front', side: s.x < 50 ? 'left' : 'right', x: s.x, y: s.y, r: s.r })),
        unplaced: elements.filter((e) => !e.place).map((e) => e.name),
    };
}

// ---- models ------------------------------------------------------------------------------------

// Avatar of the transmitter of a wizard view (buildWizardView). Per element:
//   name, type, kind ('switch' | 'pot' | 'slider' | 'trim'), place (null = place unknown),
//   unverified (+ verifyNote), and for switches: channel (null = not mixed), used (has a channel),
//   edges, positions [{ pos, label, value, text, modes, src, locked, editable }]; modes are box ids
//   or ACRO; channels: every channel the switch feeds (a preset model shares switches between
//   channels; a row may carry them as row.channels), else [channel].
// A knob or slider of a view with knobs (view.knobs, js/radioWizardKnobs.js) also has editable, used,
// value (its choice), functions and wanted (proportional channel, also when nothing reads it); once it
// is assigned, positions: its steps, or one position without a range for a proportional one
// (proportional: true). With positions it gets a callout like a switch.
// readOnly: the switch cells are only shown (a preset model is selected), no position of a switch is
// editable; its knobs are the pilot's own in every model.
// radio: row of the dropdown whose drawing is used, default the row named like the template; a row
// without a drawing gets a plain body with the places of the template's layout.
export function buildAvatarModel(view, { readOnly = false, radio = view && view.transmitter, drawing = radioDrawing(radio) } = {}) {
    const template = view && TEMPLATES[view.transmitter];
    if (!template) {
        throw new Error(`Unknown transmitter "${view && view.transmitter}"`);
    }
    const rows = new Map(view.rows.map((row) => [row.sw, row]));
    const used = drawing || genericDrawing(template);
    const elements = template.inventory.filter((element) => element.type !== 'trim').map((element) => {
        const control = templateControl(used, element.name);
        const unverified = isUnverified(control, element);
        const out = {
            name: element.name,
            type: element.type,
            kind: isSwitch(element) ? 'switch' : (KINDS[element.type] || 'other'),
            place: placement(control),
            unverified,
            verifyNote: unverified ? (element.verifyNote || '') : '',
        };
        if (out.kind !== 'switch') {
            const knob = (view.knobs || []).find((k) => k.sw === element.name);
            return knob ? { ...out, ...knobState(knob) } : out;
        }
        const row = rows.get(element.name);
        out.channel = row && row.channel ? row.channel : null;
        out.channels = row && Array.isArray(row.channels) ? row.channels.slice() : (out.channel ? [out.channel] : []);
        out.used = out.channel !== null;
        out.edges = positionEdges(element);
        out.positions = element.positions.map((label, pos) => {
            const cell = row && row.cells[pos];
            const value = cell ? cell.value : '';
            const decoded = decodeCell(value);
            return {
                pos,
                label,
                value,
                text: cell ? cell.text : '',
                modes: decoded === ACRO ? [ACRO] : cellModes(decoded),
                src: cell ? cell.src : null,
                locked: Boolean(cell && cell.locked),
                editable: !readOnly && !(cell && cell.locked),
            };
        });
        return out;
    });
    const row = radioById(radio);
    const base = avatarBase(used, elements);
    // Trims the template knows but the drawing does not: only without a drawing their place is open.
    const missingTrims = drawing ? [] : template.inventory.filter((e) => e.type === 'trim' && !used.front.trims.some((t) => t.name === e.name));
    return {
        ...base,
        unplaced: base.unplaced.concat(missingTrims.map((e) => e.name)),
        radio: row ? row.id : null,
        transmitter: template.id,
        name: row ? row.label : template.name,
        readOnly: Boolean(readOnly),
        displayOnly: false,
    };
}

// What the avatar shows of an assignable knob (row of view.knobs); nothing is drawn differently until
// it is assigned.
function knobState(knob) {
    const out = { editable: true, used: knob.channel !== null, value: knob.value, functions: knob.functions, wanted: knob.wanted };
    if (!knob.cells.length) return out;
    return {
        ...out,
        channel: knob.channel,
        channels: knob.channel ? [knob.channel] : [],
        proportional: !knob.steps,
        edges: knob.edges || [],
        positions: knob.cells.map((cell) => ({ ...cell, modes: cell.modes.slice(), editable: true })),
    };
}

// Switch types of radios.js: wizard type and positions (as templates.js names them).
const ROW_SWITCHES = Object.freeze({
    '3POS': ['3pos', ['Up', 'Mid', 'Down']],
    '2POS': ['2pos', ['Up', 'Down']],
    TOGGLE: ['momentary', ['Released', 'Pressed']],
    MULTIPOS: ['6pos', ['1', '2', '3', '4', '5', '6']],
});
// Function buttons farther apart than this (drawing units) are two blocks with a callout each.
const BLOCK_GAP = 20;

function shownSwitch(name, type, labels, control) {
    return {
        name, type, kind: 'switch', place: placement(control), unverified: isUnverified(control), verifyNote: '',
        channel: null, channels: [], used: false, edges: [],
        positions: labels.map((label, pos) => ({ pos, label, value: '', text: '', modes: [], src: null, locked: false, editable: false })),
    };
}

// Avatar of a dropdown row without a wizard template, null without a drawing.
export function buildRadioAvatarModel(id, drawing = radioDrawing(id)) {
    const row = radioById(id);
    return row && drawing ? rowAvatarModel(row, drawing) : null;
}

// The controls of a row { id, label, switches, pots } (radios.js) at the places of the drawing,
// nothing assigned, nothing to click, no live state.
export function rowAvatarModel(row, drawing) {
    const { controls } = drawing;
    const elements = [];
    const inventory = row.switches.concat(row.pots).map((entry) => entry.split(':'));
    inventory.forEach(([name, type]) => {
        if (type === 'FS') return;
        const control = controls[name];
        const label = (control && control.label) || name;
        if (ROW_SWITCHES[type]) {
            elements.push(shownSwitch(label, ...ROW_SWITCHES[type], control));
            return;
        }
        const kind = type === 'SLIDER' || (control && control.orient) ? 'slider' : 'pot';
        elements.push({ name: label, type: kind, kind, place: placement(control), unverified: isUnverified(control), verifyNote: '' });
    });
    const blocks = [];
    functionButtons(inventory.filter(([, type]) => type === 'FS').map(([name]) => name), controls).forEach((button) => {
        const block = blocks[blocks.length - 1];
        const last = block && block[block.length - 1][1];
        const c = button[1];
        const near = block && (!c || !c.face || !last || !last.face || (c.face === last.face && Math.hypot(c.x - last.x, c.y - last.y) <= BLOCK_GAP));
        if (near) block.push(button);
        else blocks.push([button]);
    });
    blocks.forEach((block) => {
        const first = block[0][0];
        const last = block[block.length - 1][0];
        const name = first === last ? `SW${first}` : `SW${first}-SW${last}`;
        elements.push(shownSwitch(name, 'buttons', block.map(([number]) => String(number)), buttonBlock(block)));
    });
    return { ...avatarBase(drawing, elements), radio: row.id, transmitter: null, name: row.label, readOnly: true, displayOnly: true };
}

export function avatarElement(model, name) {
    return (model && model.elements.find((e) => e.name === name)) || null;
}

// The cell a click on the avatar may change, or null: unknown switch or position (e.g. a click
// on markup of a transmitter that is no longer selected) or a locked core cell. The change itself
// goes through setCellOverride, which checks the lock again.
// Knobs and sliders: without a position the choice of the knob itself ({ knob: true, pos: null }),
// with one the mode of a step ({ knob: true, pos }).
export function avatarPickTarget(model, sw, pos) {
    const element = avatarElement(model, sw);
    const p = Number(pos);
    if (element && element.editable) {
        if (pos === undefined || pos === null) return { knob: true, sw, pos: null, label: '', value: element.value };
        const step = !element.proportional && Number.isInteger(p) && element.positions ? element.positions[p] : null;
        return step ? { knob: true, sw, pos: p, label: step.label, value: step.value } : null;
    }
    if (!element || element.kind !== 'switch' || !Number.isInteger(p) || p < 0 || p >= element.positions.length) {
        return null;
    }
    const cell = element.positions[p];
    if (cell.locked || !cell.editable) {
        return null;
    }
    return { sw, pos: p, label: cell.label, value: cell.value, text: cell.text };
}

// Live state of every switch, knob and slider that has a channel. Switches of a read-only model have
// none: a preset channel carries several switches, so its value tells no single switch position.
//   channels:        FC.RC.channels (index 0 = CH1)
//   activeChannels:  FC.RC.active_channels
//   isModeActive(id) true when the FC reports the box as active (FC.isModeBitSet)
//   acroActive       the tab's own ACRO state (no box exists for ACRO)
// Per switch: { signal, us, pos, state, modes: [{ mode, state }] }. state of the active position:
// 'on' when a mode of it is active on the FC, 'inRange' when it holds modes but none is active
// (the value is inside the wizard's range, as the tab's inRange), 'free' when it holds none;
// null when no position is active. A proportional knob has no position, only its value.
export function avatarLiveState(model, { channels = [], activeChannels = 0, isModeActive = () => false, acroActive = false } = {}) {
    const out = {};
    const delivered = Number.isInteger(activeChannels) && activeChannels > 0 ? activeChannels : 0;
    model.elements.forEach((element) => {
        if (!element.channel || (model.readOnly && element.kind === 'switch')) return;
        if (element.channel > delivered) {
            out[element.name] = { signal: LIVE_NO_SIGNAL, us: null, pos: null, state: null, modes: [] };
            return;
        }
        const raw = Array.isArray(channels) ? channels[element.channel - 1] : undefined;
        const us = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
        if (element.proportional && positionInEdges(PROPORTIONAL_EDGES, us) !== null) {
            out[element.name] = { signal: LIVE_OK, us, pos: null, state: null, modes: [] };
            return;
        }
        const pos = positionInEdges(element.edges, us);
        if (pos === null) {
            out[element.name] = { signal: LIVE_OUT_OF_RANGE, us, pos: null, state: null, modes: [] };
            return;
        }
        const modes = element.positions[pos].modes.map((mode) => {
            const active = mode === ACRO ? Boolean(acroActive) : Boolean(isModeActive(mode));
            return { mode, state: active ? 'on' : 'inRange' };
        });
        let state = 'free';
        if (modes.some((m) => m.state === 'on')) state = 'on';
        else if (modes.length > 0) state = 'inRange';
        out[element.name] = { signal: LIVE_OK, us, pos, state, modes };
    });
    return out;
}

// Binds the live state to one avatar model. attach() on every render (transmitter, stage or cell
// changed), detach() when the panel is hidden or the tab is left; tick() then returns null, so a
// late timer or MSP callback touches nothing. tick() returns the full state and the names of the
// switches whose state changed since the last tick (all of them right after attach()).
export function createAvatarLive() {
    let model = null;
    let last = null;
    return {
        attach(next) {
            model = next || null;
            last = null;
        },
        detach() {
            model = null;
            last = null;
        },
        get model() {
            return model;
        },
        tick(input) {
            if (!model) return null;
            const state = avatarLiveState(model, input);
            const changed = Object.keys(state).filter((sw) => !last || JSON.stringify(last[sw]) !== JSON.stringify(state[sw]));
            last = state;
            return { state, changed };
        },
    };
}
