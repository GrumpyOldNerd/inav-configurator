'use strict';

// Modes & Radio Wizard core: (template, profile, stage, user overrides) -> switch assignment,
// RC channel map and INAV mode ranges. Pure, no DOM/FC/MSP dependencies.
//
// Output ranges use the configurator's own representation (FC.MODE_RANGES entries as decoded
// in js/msp/MSPHelper.js MSP_MODE_RANGES and encoded in sendModeRanges):
//   { id: <box permanent id>, auxChannelIndex: <0 = CH5>, range: { start: us, end: us } }
// with start/end on the 25 us grid within 900..2100.

import { ACRO, BOX } from './modes.js';
import { isSwitch } from './templates.js';
import { positionEdges, FIRST_AUX_CHANNEL } from './ranges.js';

// Mode ids of a cell value (number | ACRO | number[] | null). ACRO yields none.
export function cellModes(value) {
    if (value === null || value === undefined || value === ACRO) {
        return [];
    }
    return (Array.isArray(value) ? value : [value]).filter((v) => v !== null && v !== ACRO);
}

function switchMap(template) {
    const map = new Map();
    template.inventory.forEach((e) => { map.set(e.name, e); });
    return map;
}

// Builds the cell grid. overrides: { [switch]: { [positionIndex]: value } }, applied last and
// to every cell (core included); value null clears a cell. Returns problems for references to
// unknown switches/positions and for stage cells that collide with the core (ignored).
export function resolveAssignment(template, profile, stage, overrides = {}) {
    const elements = switchMap(template);
    const cells = {};
    const problems = [];
    template.inventory.filter(isSwitch).forEach((e) => { cells[e.name] = e.positions.map(() => null); });

    const target = (sw, pos, origin) => {
        if (!cells[sw]) {
            const e = elements.get(sw);
            problems.push({ code: 'UNKNOWN_SWITCH', sw, origin, text: e ? `${sw} (${e.type}) is no switch` : `${sw} does not exist on ${template.id}` });
            return false;
        }
        if (!Number.isInteger(pos) || pos < 0 || pos >= cells[sw].length) {
            problems.push({ code: 'BAD_POSITION', sw, pos, origin, text: `${sw} has no position ${pos}` });
            return false;
        }
        return true;
    };

    const { ARM, RTH, STAB } = profile.core;
    if (target(ARM.sw, ARM.pos, 'core')) cells[ARM.sw][ARM.pos] = { value: BOX.ARM, src: 'core' };
    if (target(RTH.sw, RTH.pos, 'core')) cells[RTH.sw][RTH.pos] = { value: BOX.NAV_RTH, src: 'core' };
    STAB.modes.forEach((value, pos) => {
        if (target(STAB.sw, pos, 'core')) cells[STAB.sw][pos] = { value, src: 'core' };
    });

    const stageDef = profile.stages[stage];
    if (!stageDef) {
        problems.push({ code: 'UNKNOWN_STAGE', origin: 'stage', text: `Stage "${stage}" does not exist` });
    } else {
        for (const sw of Object.keys(stageDef)) {
            stageDef[sw].forEach((value, pos) => {
                if (value === null || value === undefined || !target(sw, pos, 'stage')) return;
                if (cells[sw][pos]) {
                    problems.push({ code: 'STAGE_ON_CORE', sw, pos, origin: 'stage', text: `Stage "${stage}" tries to change core cell ${sw} position ${pos}; ignored` });
                    return;
                }
                cells[sw][pos] = { value, src: 'stage' };
            });
        }
    }

    for (const sw of Object.keys(overrides)) {
        for (const key of Object.keys(overrides[sw])) {
            const pos = Number(key);
            if (!target(sw, pos, 'user')) continue;
            const value = overrides[sw][key];
            cells[sw][pos] = value === null ? null : { value, src: 'user' };
        }
    }
    return { stage, cells, problems };
}

function switchHasMode(cells, sw) {
    return (cells[sw] || []).some((c) => c && cellModes(c.value).length > 0);
}

// RC channel per switch (1-based). The core switches are fixed for every stage: ARM switch =
// first AUX channel (CH5), then the stabilisation switch, then the RTH switch (a switch shared
// by two core roles keeps its first channel). After them every other switch that carries a mode
// in ANY stage of the profile (or in the overrides), in template inventory order - so a switch
// keeps its channel when the stage changes and the radio's mixer never has to move.
// layout (knobs.js knobLayout, null = as above): { stage, avoid } of a model with knobs or sliders.
// Channels are short then, so only switches that carry a mode in that stage get one, and they leave
// the channels in avoid free. The core never moves.
export function channelMap(template, profile, overrides = {}, layout = null) {
    const order = [];
    const add = (sw) => { if (!order.includes(sw)) order.push(sw); };
    const { ARM, STAB, RTH } = profile.core;
    [ARM.sw, STAB.sw, RTH.sw].forEach(add);

    const used = new Set();
    for (const stage of (layout ? [layout.stage] : Object.keys(profile.stages))) {
        const { cells } = resolveAssignment(template, profile, stage, overrides);
        Object.keys(cells).forEach((sw) => { if (switchHasMode(cells, sw)) used.add(sw); });
    }
    template.inventory.filter((e) => isSwitch(e) && used.has(e.name)).forEach((e) => add(e.name));

    const core = new Set([ARM.sw, STAB.sw, RTH.sw]);
    const map = {};
    let next = FIRST_AUX_CHANNEL;
    order.forEach((sw) => {
        while (layout && !core.has(sw) && layout.avoid.includes(next)) next++;
        map[sw] = next++;
    });
    return map;
}

// Mode ranges for one stage. Per switch and mode, consecutive positions holding that mode merge
// into one range; outermost positions reach 900 / 2100. Sorted by channel, start, id.
export function buildModeRanges(template, profile, stage, overrides = {}, layout = null) {
    const assignment = resolveAssignment(template, profile, stage, overrides);
    const channels = channelMap(template, profile, overrides, layout);
    const elements = switchMap(template);
    const ranges = [];

    for (const sw of Object.keys(channels)) {
        const cells = assignment.cells[sw];
        if (!cells) continue;
        const element = elements.get(sw);
        const edges = positionEdges(element);
        const ids = [];
        cells.forEach((c) => { if (c) cellModes(c.value).forEach((id) => { if (!ids.includes(id)) ids.push(id); }); });

        for (const id of ids) {
            let p = 0;
            while (p < cells.length) {
                if (!cells[p] || !cellModes(cells[p].value).includes(id)) { p++; continue; }
                let q = p;
                while (q + 1 < cells.length && cells[q + 1] && cellModes(cells[q + 1].value).includes(id)) q++;
                ranges.push({
                    id,
                    auxChannelIndex: channels[sw] - FIRST_AUX_CHANNEL,
                    range: { start: edges[p], end: edges[q + 1] },
                    channel: channels[sw],
                    sw,
                    fromPos: p,
                    toPos: q,
                });
                p = q + 1;
            }
        }
    }
    ranges.sort((a, b) => a.channel - b.channel || a.range.start - b.range.start || a.id - b.id);
    return { stage, channels, assignment, ranges };
}

// Strip to exactly the FC.MODE_RANGES entry shape used by MSPHelper.
export function toFcModeRanges(ranges) {
    return ranges.map((r) => ({ id: r.id, auxChannelIndex: r.auxChannelIndex, range: { start: r.range.start, end: r.range.end } }));
}
