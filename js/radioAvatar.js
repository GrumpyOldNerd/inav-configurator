'use strict';

// Transmitter avatar of the Modes & Radio Wizard panel: view model and live state. Pure: no DOM,
// no FC, no MSP. The avatar is a second view of buildWizardView()'s data (same cells, channels and
// lock), so it can never show an assignment the table would not show. Live positions use the
// range edges of js/radioSetup/ranges.js (positionEdges), i.e. the same edges the mode ranges are
// built from; the markup is drawn by js/radioAvatarSvg.js, the tab only moves CSS classes.

import { TEMPLATES, ACRO, isSwitch, positionEdges, isRangeActive, cellModes } from './radioSetup/index.js';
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

const KINDS = Object.freeze({ pot: 'pot', slider: 'slider', trim: 'trim' });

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

function placement(layout) {
    if (!layout || layout.position === null || !AVATAR_FACES.includes(layout.face)) {
        return null;
    }
    const out = { face: layout.face, side: layout.side === 'right' ? 'right' : 'left' };
    if (Array.isArray(layout.points) && layout.points.length > 0) {
        out.points = layout.points.map((p) => [p[0], p[1]]);
        // Anchor of a multi-button element: middle of its buttons.
        out.x = out.points.reduce((s, p) => s + p[0], 0) / out.points.length;
        out.y = out.points.reduce((s, p) => s + p[1], 0) / out.points.length;
    } else if (Number.isFinite(layout.x) && Number.isFinite(layout.y)) {
        out.x = layout.x;
        out.y = layout.y;
    } else {
        return null;
    }
    if (layout.orient === 'h' || layout.orient === 'v') out.orient = layout.orient;
    if (Number.isFinite(layout.len)) out.len = layout.len;
    return out;
}

// Stick gimbals are not part of the layout (only hardware with an EdgeTX name is). For orientation
// the avatar draws one per side where the layout holds a horizontal and a vertical trim on the
// front: the horizontal trim sits below the stick, the vertical one beside it, so the stick centre
// is (x of the horizontal trim, y of the vertical trim). Derived, no own coordinates.
function derivedSticks(elements) {
    const sticks = [];
    ['left', 'right'].forEach((side) => {
        const trims = elements.filter((e) => e.kind === 'trim' && e.place && e.place.face === 'front' && e.place.side === side);
        const h = trims.find((e) => e.place.orient === 'h');
        const v = trims.find((e) => e.place.orient === 'v');
        if (h && v) sticks.push({ face: 'front', side, x: h.place.x, y: v.place.y });
    });
    return sticks;
}

// Avatar of the transmitter of a wizard view (buildWizardView). Per element:
//   name, type, kind ('switch' | 'pot' | 'slider' | 'trim'), place (null = place unknown),
//   unverified (+ verifyNote), and for switches: channel (null = not mixed), used (has a channel),
//   edges, positions [{ pos, label, value, text, modes, src, locked, editable }]; modes are box ids
//   or ACRO; channels: every channel the switch feeds (a preset model shares switches between
//   channels; a row may carry them as row.channels), else [channel].
// readOnly: the cells are only shown (a preset model is selected), no position is editable.
export function buildAvatarModel(view, { readOnly = false } = {}) {
    const template = view && TEMPLATES[view.transmitter];
    if (!template) {
        throw new Error(`Unknown transmitter "${view && view.transmitter}"`);
    }
    const rows = new Map(view.rows.map((row) => [row.sw, row]));
    const layout = (template.layout && template.layout.elements) || {};
    const elements = template.inventory.map((element) => {
        const out = {
            name: element.name,
            type: element.type,
            kind: isSwitch(element) ? 'switch' : (KINDS[element.type] || 'other'),
            place: placement(layout[element.name]),
            unverified: element.verified === false,
            verifyNote: element.verified === false ? (element.verifyNote || '') : '',
        };
        if (out.kind !== 'switch') {
            return out;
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
    return {
        transmitter: template.id,
        name: template.name,
        readOnly: Boolean(readOnly),
        aspect: template.layout ? template.layout.aspect : 1,
        elements,
        sticks: derivedSticks(elements),
        unplaced: elements.filter((e) => !e.place).map((e) => e.name),
    };
}

export function avatarElement(model, name) {
    return (model && model.elements.find((e) => e.name === name)) || null;
}

// The cell a click on the avatar may change, or null: unknown switch or position (e.g. a click
// on markup of a transmitter that is no longer selected) or a locked core cell. The change itself
// goes through setCellOverride, which checks the lock again.
export function avatarPickTarget(model, sw, pos) {
    const element = avatarElement(model, sw);
    const p = Number(pos);
    if (!element || element.kind !== 'switch' || !Number.isInteger(p) || p < 0 || p >= element.positions.length) {
        return null;
    }
    const cell = element.positions[p];
    if (cell.locked || !cell.editable) {
        return null;
    }
    return { sw, pos: p, label: cell.label, value: cell.value, text: cell.text };
}

// Live state of every switch that has a channel.
//   channels:        FC.RC.channels (index 0 = CH1)
//   activeChannels:  FC.RC.active_channels
//   isModeActive(id) true when the FC reports the box as active (FC.isModeBitSet)
//   acroActive       the tab's own ACRO state (no box exists for ACRO)
// Per switch: { signal, us, pos, state, modes: [{ mode, state }] }. state of the active position:
// 'on' when a mode of it is active on the FC, 'inRange' when it holds modes but none is active
// (the value is inside the wizard's range, as the tab's inRange), 'free' when it holds none;
// null when no position is active.
export function avatarLiveState(model, { channels = [], activeChannels = 0, isModeActive = () => false, acroActive = false } = {}) {
    const out = {};
    const delivered = Number.isInteger(activeChannels) && activeChannels > 0 ? activeChannels : 0;
    model.elements.forEach((element) => {
        if (element.kind !== 'switch' || !element.channel) return;
        if (element.channel > delivered) {
            out[element.name] = { signal: LIVE_NO_SIGNAL, us: null, pos: null, state: null, modes: [] };
            return;
        }
        const raw = Array.isArray(channels) ? channels[element.channel - 1] : undefined;
        const us = typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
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
