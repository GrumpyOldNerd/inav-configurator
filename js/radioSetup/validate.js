'use strict';

// Findings for a wizard proposal. Each finding: { level: 'error' | 'warn' | 'info', code, text }.
// Pure, no DOM/FC dependencies.

import { BOX, modeById, LATCH_REQUIRED } from './modes.js';
import { isLatching, isSwitch } from './templates.js';
import {
    positionMicros, positionRanges, MIN_MARGIN_US, CHANNEL_RANGE_MIN, CHANNEL_RANGE_MAX,
    CHANNEL_RANGE_STEP_WIDTH, RC_CHANNEL_COUNT, FIRST_AUX_CHANNEL, MAX_MODE_ACTIVATION_CONDITION_COUNT,
} from './ranges.js';
import { buildModeRanges, cellModes } from './radioSetup.js';

const CORE_MODE_IDS = Object.freeze([BOX.ARM, BOX.NAV_RTH, BOX.ANGLE, BOX.MANUAL]);

const PROBLEM_LEVEL = Object.freeze({ STAGE_ON_CORE: 'warn' });

function name(id) {
    const m = modeById(id);
    return m ? m.name : `box #${id}`;
}

function overlaps(a, b) {
    return a.range.start < b.range.end && b.range.start < a.range.end;
}

// Overlapping ranges on one channel that must not overlap: ARM together with any other mode,
// two modes of the same exclusive group, or the same mode twice.
export function validateRanges(ranges) {
    const out = [];
    for (let i = 0; i < ranges.length; i++) {
        const a = ranges[i];
        const range = a.range;
        if (range.start >= range.end || range.start < CHANNEL_RANGE_MIN || range.end > CHANNEL_RANGE_MAX
            || (range.start - CHANNEL_RANGE_MIN) % CHANNEL_RANGE_STEP_WIDTH !== 0
            || (range.end - CHANNEL_RANGE_MIN) % CHANNEL_RANGE_STEP_WIDTH !== 0) {
            out.push({ level: 'error', code: 'BAD_RANGE', text: `${name(a.id)} range ${range.start}-${range.end} is not a usable 25 us step range within 900-2100` });
        }
        for (let j = i + 1; j < ranges.length; j++) {
            const b = ranges[j];
            if (a.auxChannelIndex !== b.auxChannelIndex || !overlaps(a, b)) continue;
            const where = `CH${a.auxChannelIndex + FIRST_AUX_CHANNEL}`;
            const ga = modeById(a.id)?.exclusive;
            const gb = modeById(b.id)?.exclusive;
            if (a.id === b.id) {
                out.push({ level: 'warn', code: 'OVERLAP_DUPLICATE', text: `${name(a.id)} has two overlapping ranges on ${where}` });
            } else if (a.id === BOX.ARM || b.id === BOX.ARM) {
                out.push({ level: 'error', code: 'OVERLAP_ARM', text: `ARM overlaps ${name(a.id === BOX.ARM ? b.id : a.id)} on ${where}: arming must not switch another mode` });
            } else if (ga && ga === gb) {
                out.push({ level: 'error', code: 'OVERLAP_EXCLUSIVE', text: `${name(a.id)} and ${name(b.id)} overlap on ${where}; they exclude each other` });
            }
        }
    }
    return out;
}

// Findings for one stage. layout as in channelMap().
export function validateStage(template, profile, stage, overrides = {}, layout = null) {
    const built = buildModeRanges(template, profile, stage, overrides, layout);
    const { cells, problems } = built.assignment;
    const elements = new Map(template.inventory.map((e) => [e.name, e]));
    const out = problems.map((p) => ({ level: PROBLEM_LEVEL[p.code] || 'error', code: p.code, text: p.text }));

    const stabElement = elements.get(profile.core.STAB.sw);
    if (!stabElement || stabElement.type !== '3pos') {
        out.push({ level: 'error', code: 'STAB_NOT_3POS', text: `Stabilisation switch ${profile.core.STAB.sw} must be a 3-position switch` });
    }

    let armPositions = 0;
    const unverified = new Set();
    for (const sw of Object.keys(cells)) {
        const element = elements.get(sw);
        cells[sw].forEach((cell) => {
            const ids = cell ? cellModes(cell.value) : [];
            if (ids.length && element.verified === false) unverified.add(sw);
            ids.forEach((id) => {
                if (!modeById(id)) {
                    out.push({ level: 'error', code: 'UNKNOWN_MODE', text: `${sw}: unknown box permanent id ${id}` });
                }
                if (id === BOX.ARM) {
                    armPositions++;
                    if (!isLatching(element)) {
                        out.push({ level: 'error', code: 'ARM_NOT_LATCHING', text: `ARM on ${sw} (${element.type}): ARM must sit on a latching 2- or 3-position switch` });
                    }
                } else if (LATCH_REQUIRED.includes(id) && !isLatching(element)) {
                    out.push({ level: 'warn', code: 'NEEDS_LATCHING', text: `${name(id)} on ${sw} (${element.type}) does not hold its state; use a latching switch` });
                }
            });
        });
    }
    if (armPositions !== 1) {
        out.push({ level: 'error', code: 'ARM_COUNT', text: `ARM is assigned to ${armPositions} positions; it must be exactly one` });
    }

    const armRange = built.ranges.find((r) => r.id === BOX.ARM);
    if (armRange && armRange.channel !== FIRST_AUX_CHANNEL) {
        out.push({ level: 'warn', code: 'ARM_NOT_FIRST_AUX', text: `ARM sits on CH${armRange.channel}, expected CH${FIRST_AUX_CHANNEL}` });
    }

    const maxChannel = Math.max(0, ...Object.values(built.channels));
    if (maxChannel > RC_CHANNEL_COUNT) {
        out.push({ level: 'error', code: 'TOO_MANY_CHANNELS', text: `Needs CH${maxChannel}, only ${RC_CHANNEL_COUNT} RC channels (${RC_CHANNEL_COUNT - FIRST_AUX_CHANNEL + 1} AUX) available` });
    }
    if (built.ranges.length > MAX_MODE_ACTIVATION_CONDITION_COUNT) {
        out.push({ level: 'error', code: 'TOO_MANY_RANGES', text: `${built.ranges.length} mode ranges, the FC holds ${MAX_MODE_ACTIVATION_CONDITION_COUNT}` });
    }

    // Every position's output must sit inside its own range with a margin.
    for (const sw of new Set(built.ranges.map((r) => r.sw))) {
        const element = elements.get(sw);
        const us = positionMicros(element);
        positionRanges(element).forEach((r, p) => {
            if (us[p] - r.start < MIN_MARGIN_US || r.end - us[p] < MIN_MARGIN_US) {
                out.push({ level: 'error', code: 'MARGIN', text: `${sw} position ${p} (${us[p]} us) is closer than ${MIN_MARGIN_US} us to its range ${r.start}-${r.end}` });
            }
        });
    }

    out.push(...validateRanges(built.ranges));

    unverified.forEach((sw) => {
        out.push({ level: 'info', code: 'UNVERIFIED', text: `${sw} is used but not verified: ${elements.get(sw).verifyNote || 'no note'}` });
    });
    return out;
}

function coreSignature(ranges) {
    return ranges.filter((r) => CORE_MODE_IDS.includes(r.id))
        .map((r) => `${r.id}@${r.auxChannelIndex}:${r.range.start}-${r.range.end}`)
        .sort()
        .join('|');
}

// Findings over all stages of a profile: per-stage findings (with stage), plus CORE_DIFFERS when
// the ranges of the core modes (ARM, NAV RTH, ANGLE, MANUAL) are not identical in every stage.
export function validateProfile(template, profile, overrides = {}, layout = null) {
    const out = [];
    const stages = Object.keys(profile.stages);
    let reference = null;
    for (const stage of stages) {
        validateStage(template, profile, stage, overrides, layout).forEach((f) => out.push({ ...f, stage }));
        const sig = coreSignature(buildModeRanges(template, profile, stage, overrides, layout).ranges);
        if (reference === null) {
            reference = { stage, sig };
        } else if (sig !== reference.sig) {
            out.push({ level: 'error', code: 'CORE_DIFFERS', stage, text: `Core modes in stage "${stage}" differ from stage "${reference.stage}"` });
        }
    }
    if (!template.inventory.some(isSwitch)) {
        out.push({ level: 'error', code: 'NO_SWITCHES', text: `${template.id} has no switches` });
    }
    return out;
}
