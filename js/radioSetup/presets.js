'use strict';

// Channel-saving EdgeTX preset models for the Modes & Radio Wizard ("Maiden & Tuning" and
// "Flight & Navigation"), offered next to the switch-per-channel model of edgetxModel.js.
// Pure: no DOM, no file system, no MSP. Returns the model text and the INAV mode ranges that
// belong to it; nothing here touches the radio or the FC.
//
// Principle (after the IFWG OpenTX models, rebuilt, no file or text taken over): several modes
// share one channel; each switch combination gives the channel one fixed value ("level"), and a
// priority decides which combination wins. Built here WITHOUT global variables and special
// functions: every level is one mix line "MAX x weight", multiplex REPLACE, switched by a switch
// position or a logical switch AND. EdgeTX evaluates the lines of a channel in order, inactive
// lines are skipped, a REPLACE line overwrites everything before it (mixer.cpp:884-887, 945-986,
// 1070-1081), so the LAST active line wins = the highest priority sits at the bottom.
// The mixer is stateless: the value follows the switches from the first mixer run on, there is no
// remembered GVar that could start wrong (the IFWG model starts GV3 at a fixed value until a
// special function fires). Logical switches are evaluated at the start of the same mixer run
// from the same switch snapshot (mixer_task.cpp:246, mixer.cpp:770-775), so an AND line never
// sees half of a switch change.
//
// Fixed core on every preset: CH5 ARM (its own two-level switch: ELRS sends CH5 as one bit),
// CH6 the priority mode channel (stabilisation + navigation), CH7 RTH. RTH keeps its own channel
// at an outer level and, on CH6, forces the ANGLE level (so a pilot RTH that cannot engage, e.g.
// without home fix, leaves the aircraft in ANGLE and no CH6 navigation mode competes).
// Priority on CH6 = INAV's own order (inav navigation.c:6225-6270, maintenance-10.x):
// RTH > MANUAL > WP > POSHOLD > CRUISE > ANGLE / ACRO. Navigation levels carry ANGLE as well, so a
// navigation mode that cannot engage (no GPS) falls back to ANGLE instead of ACRO.
// Further channels (tuning, OSD, functions) take the lowest free channels from CH8 on that are not
// reserved by the Servo Wizard.
//
// Levels: at most 6 per channel, the 6 bins of ExpressLRS "Hybrid" 3-bit switch channels
// (elrs.js). The weights put every level in the middle of a bin, so the receiver outputs one of
// the fixed values 1000/1275/1425/1575/1725/2000 us (centre 1500 us for 3/5 levels); the INAV
// ranges keep >= MIN_MARGIN_US to every level in Hybrid, Wide and Full Res (checked on every call).
// The source is a constant (MAX), so there is no jitter at all: the margin only has to absorb the
// different quantisation of the ELRS modes (largest deviation 33 us, CH12 in Hybrid).

import { BOX, modeById } from './modes.js';
import { findElement } from './templates.js';
import { PROFILES } from './profiles.js';
import { resolveAssignment, cellModes } from './radioSetup.js';
import { validateRanges } from './validate.js';
import { MIN_MARGIN_US, FIRST_AUX_CHANNEL, RC_CHANNEL_COUNT, MAX_MODE_ACTIVATION_CONDITION_COUNT } from './ranges.js';
import {
    EDGETX_BOARDS, EDGETX_STICK_SOURCES, DEFAULT_MODEL_NAME, DEFAULT_RCMAP, nextModelPath, parseRcmap, cleanName,
    customSwitchesLines, knobMixes,
} from './edgetxModel.js';
import { ELRS_MODES, ELRS_SWITCH_LAST_CHANNEL, levelMicros } from './elrs.js';

export const PRESETS = Object.freeze(['maidenTuning', 'flightNav']);
export const PRESET_STAGE = Object.freeze({ maidenTuning: 'proving', flightNav: 'mission' });

// Mix weights (%) per level count. Received INAV us per ELRS mode, hand-checked in the tests:
//   -100: 1000 (Hybrid/Wide) / 988 (Full Res); -44: 1275 / 1270 (Wide) / 1275; -15: 1425 / 1428 / 1423;
//   0: 1500 / 1508 / 1500; 15: 1575 / 1571 / 1576; 44: 1725 / 1730 / 1725; 100: 2000 / 2000 / 2011.
export const LEVEL_WEIGHTS = Object.freeze({
    2: Object.freeze([-100, 100]),
    3: Object.freeze([-100, 0, 100]),
    4: Object.freeze([-100, -44, 44, 100]),
    5: Object.freeze([-100, -44, 0, 44, 100]),
    6: Object.freeze([-100, -44, -15, 15, 44, 100]),
});
// INAV range edges (25 us grid, 900..2100): level i owns [edges[i], edges[i + 1]). Between two
// levels the edge is the grid point nearest the middle of their Hybrid values.
// 2 and 3 levels are identical to positionEdges() of a plain 2-/3-position switch.
export const LEVEL_EDGES = Object.freeze({
    2: Object.freeze([900, 1500, 2100]),
    3: Object.freeze([900, 1250, 1750, 2100]),
    4: Object.freeze([900, 1150, 1500, 1875, 2100]),
    5: Object.freeze([900, 1150, 1400, 1625, 1875, 2100]),
    6: Object.freeze([900, 1150, 1350, 1500, 1650, 1875, 2100]),
});
export const MAX_LEVELS = 6;

// Files of the EdgeTX standard sound pack, English (edgetx-sdcard-sounds v2.12.3 voices/en-US.csv:
// manmod 303, acrmod 304, angmod 305, lncmod 307, navcrs 310, navpos 313, navrth 314, navwp 315,
// osd1-osd3 338-340). Played from SOUNDS/<language>/<name>.wav (functions.cpp:131-138), name max
// 8 characters (LEN_FUNCTION_NAME, dataconstants.h:115). The German pack (de-DE.csv, same tag)
// has none of them.
export const SOUND_FILES = Object.freeze({
    [BOX.MANUAL]: 'manmod',
    [BOX.ANGLE]: 'angmod',
    [BOX.NAV_CRUISE]: 'navcrs',
    [BOX.NAV_WP]: 'navwp',
    [BOX.NAV_POSHOLD]: 'navpos',
    [BOX.NAV_RTH]: 'navrth',
    [BOX.NAV_LAUNCH]: 'lncmod',
    [BOX.OSD_ALT_1]: 'osd1',
    [BOX.OSD_ALT_2]: 'osd2',
    [BOX.OSD_ALT_3]: 'osd3',
});
export const ACRO_SOUND = 'acrmod';

// YAML keys this generator may emit, per board schema (EdgeTX v2.12.5 radio/src/storage/yaml/):
//   x10:    header.name 463; mixData destCh 491 srcRaw 492 mltpx 495 weight 500 swtch 502;
//           limitData.name 521; logicalSw func 555 def 556 andsw 559; customFn swtch 320 func 321 def 322;
//           top level mixData 918 limitData 919 logicalSw 923 customFn 924
//   gx12:   header.name 420; mixData 446 447 450 455 457; limitData.name 476; logicalSw 510 511 514;
//           customFn 281 282 283; top level 869 870 874 875, customSwitches 909, cfsGroupOn 910
//   128x64: header.name 396; mixData 422 423 426 431 433; limitData.name 452; logicalSw 486 487 490;
//           customFn 268 269 270; top level 831 832 836 837
const COMMON_KEYS = Object.freeze({
    header: ['name'],
    mixData: ['destCh', 'srcRaw', 'mltpx', 'weight', 'swtch'],
    limitData: ['name'],
    logicalSw: ['func', 'def', 'andsw'],
    customFn: ['swtch', 'func', 'def'],
});
export const PRESET_SCHEMA_KEYS = Object.freeze({
    x10: Object.freeze({ ...COMMON_KEYS }),
    gx12: Object.freeze({ ...COMMON_KEYS, customSwitches: null, cfsGroupOn: null }),
    pocket: Object.freeze({ ...COMMON_KEYS }),
});

// EdgeTX limits (dataconstants.h): 64 mixes, 64 logical switches, 64 special functions per model
// (array sizes x10:918, 923, 924).
const MAX_MIXES = 64;
const MAX_LOGICAL_SWITCHES = 64;
const MAX_CUSTOM_FUNCTIONS = 64;
const FIRST_FREE_CHANNEL = 8;
const EOL = '\r\n';          // as edgetxModel.js (yaml_tree_walker.cpp:202)
const INDENT = '   ';        // as edgetxModel.js (yaml_tree_walker.cpp:610, 655)

// --- preset definitions ---------------------------------------------------------------------------
// Derived by hand from the stages in profiles.js (Maiden & Tuning = 'proving', Flight & Navigation =
// 'mission'): the same modes on the same switch positions, only packed onto fewer channels.
// Channel kinds:
//   direct: the switch itself is the mix source (weight 100); its levels are the switch positions
//           with the modes of the stage cells.
//   levels: levels low -> high (modes, optional say), base = level without any active line, lines
//           in rising priority; when = one or two switch positions [switch, positionIndex] (two =
//           logical switch AND). rth: the line of the core RTH position.
const lv = (modes, say) => Object.freeze({ modes: Object.freeze(modes), say });
const at = (sw, pos) => Object.freeze([sw, pos]);
const line = (when, level, rth = false) => Object.freeze({ when: Object.freeze(when), level, rth });

const LV_STAB = Object.freeze([lv([BOX.ANGLE]), lv([], ACRO_SOUND), lv([BOX.MANUAL])]);
const LV_NAV = Object.freeze([
    lv([BOX.MANUAL]), lv([], ACRO_SOUND), lv([BOX.ANGLE]),
    lv([BOX.NAV_CRUISE, BOX.ANGLE]), lv([BOX.NAV_POSHOLD, BOX.ANGLE]), lv([BOX.NAV_WP, BOX.ANGLE]),
]);
const LV_RTH_LAUNCH = Object.freeze([lv([]), lv([BOX.NAV_LAUNCH]), lv([BOX.NAV_RTH])]);

export const PRESET_DEFS = Object.freeze({
    horus: Object.freeze({
        // proving: SC Up AUTO LEVEL TRIM / Down AUTO TUNE, SE Up NAV LAUNCH, SG Up SERVO AUTOTRIM
        maidenTuning: Object.freeze([
            { role: 'ARM', name: 'ARM', channel: 5, direct: 'SF' },
            { role: 'MODE', name: 'MODE', channel: 6, levels: LV_STAB, base: 0,
                lines: [line([at('SA', 1)], 1), line([at('SA', 2)], 2), line([at('SD', 2)], 0, true)] },
            { role: 'RTH', name: 'RTH', channel: 7, levels: LV_RTH_LAUNCH, base: 0,
                lines: [line([at('SE', 0)], 1), line([at('SD', 2)], 2, true)] },
            { role: 'TUNE', name: 'TUNE', base: 5,
                levels: [lv([BOX.AUTO_LEVEL_TRIM]), lv([BOX.AUTO_LEVEL_TRIM, BOX.SERVO_AUTOTRIM]), lv([BOX.SERVO_AUTOTRIM]),
                    lv([BOX.AUTO_TUNE, BOX.SERVO_AUTOTRIM]), lv([BOX.AUTO_TUNE]), lv([])],
                lines: [line([at('SC', 0)], 0), line([at('SC', 2)], 4), line([at('SG', 0)], 2),
                    line([at('SC', 0), at('SG', 0)], 1), line([at('SC', 2), at('SG', 0)], 3)] },
        ]),
        // mission: SB Up CRUISE / Down WP, SD Up POSHOLD, SC Up OSD ALT 1 / Down OSD ALT 2,
        // SE Up NAV LAUNCH, SH pressed MULTI FUNCTION
        flightNav: Object.freeze([
            { role: 'ARM', name: 'ARM', channel: 5, direct: 'SF' },
            { role: 'MODE', name: 'MODE', channel: 6, levels: LV_NAV, base: 2,
                lines: [line([at('SA', 1)], 1), line([at('SB', 0)], 3), line([at('SD', 0)], 4), line([at('SB', 2)], 5),
                    line([at('SA', 2)], 0), line([at('SD', 2)], 2, true)] },
            { role: 'RTH', name: 'RTH', channel: 7, levels: LV_RTH_LAUNCH, base: 0,
                lines: [line([at('SE', 0)], 1), line([at('SD', 2)], 2, true)] },
            { role: 'FUNC', name: 'FUNC', base: 5,
                levels: [lv([BOX.OSD_ALT_1]), lv([BOX.OSD_ALT_1, BOX.MULTI_FUNCTION]), lv([BOX.MULTI_FUNCTION]),
                    lv([BOX.OSD_ALT_2, BOX.MULTI_FUNCTION]), lv([BOX.OSD_ALT_2]), lv([])],
                lines: [line([at('SC', 0)], 0), line([at('SC', 2)], 4), line([at('SH', 1)], 2),
                    line([at('SC', 0), at('SH', 1)], 1), line([at('SC', 2), at('SH', 1)], 3)] },
        ]),
    }),
    gx12: Object.freeze({
        // proving: SC Up AUTO LEVEL TRIM / Down AUTO TUNE, SE Up NAV LAUNCH (SE Down = core RTH)
        maidenTuning: Object.freeze([
            { role: 'ARM', name: 'ARM', channel: 5, direct: 'SF' },
            { role: 'MODE', name: 'MODE', channel: 6, levels: LV_STAB, base: 0,
                lines: [line([at('SB', 1)], 1), line([at('SB', 2)], 2), line([at('SE', 2)], 0, true)] },
            { role: 'RTH', name: 'RTH', channel: 7, direct: 'SE' },
            { role: 'TUNE', name: 'TUNE', direct: 'SC' },
        ]),
        // mission: SC Up CRUISE / Mid POSHOLD / Down WP, SE Up NAV LAUNCH, SH MULTI FUNCTION,
        // SG MISSION CHANGE, front buttons 1-3 OSD ALT 1-3 (4-6 default layout)
        flightNav: Object.freeze([
            { role: 'ARM', name: 'ARM', channel: 5, direct: 'SF' },
            { role: 'MODE', name: 'MODE', channel: 6, levels: LV_NAV, base: 2,
                lines: [line([at('SB', 1)], 1), line([at('SC', 0)], 3), line([at('SC', 1)], 4), line([at('SC', 2)], 5),
                    line([at('SB', 2)], 0), line([at('SE', 2)], 2, true)] },
            { role: 'RTH', name: 'RTH', channel: 7, direct: 'SE' },
            { role: 'OSD', name: 'OSD', base: 0,
                levels: [lv([]), lv([BOX.OSD_ALT_1]), lv([BOX.OSD_ALT_2]), lv([BOX.OSD_ALT_3])],
                lines: [line([at('GR1', 0)], 1), line([at('GR1', 1)], 2), line([at('GR1', 2)], 3)] },
            { role: 'FUNC', name: 'FUNC', base: 0,
                levels: [lv([]), lv([BOX.MULTI_FUNCTION]), lv([BOX.MULTI_FUNCTION, BOX.MISSION_CHANGE]), lv([BOX.MISSION_CHANGE])],
                lines: [line([at('SH', 1)], 1), line([at('SG', 1)], 3), line([at('SH', 1), at('SG', 1)], 2)] },
        ]),
    }),
    pocket: Object.freeze({
        // proving: SC Up NAV LAUNCH (SC Down = core RTH), SD Down AUTO TUNE, SE pressed MULTI FUNCTION
        maidenTuning: Object.freeze([
            { role: 'ARM', name: 'ARM', channel: 5, direct: 'SA' },
            { role: 'MODE', name: 'MODE', channel: 6, levels: LV_STAB, base: 0,
                lines: [line([at('SB', 1)], 1), line([at('SB', 2)], 2), line([at('SC', 2)], 0, true)] },
            { role: 'RTH', name: 'RTH', channel: 7, direct: 'SC' },
            { role: 'FUNC', name: 'FUNC', base: 0,
                levels: [lv([]), lv([BOX.AUTO_TUNE]), lv([BOX.AUTO_TUNE, BOX.MULTI_FUNCTION]), lv([BOX.MULTI_FUNCTION])],
                lines: [line([at('SD', 1)], 1), line([at('SE', 1)], 3), line([at('SD', 1), at('SE', 1)], 2)] },
        ]),
        // mission: SC Up POSHOLD, SD Down NAV LAUNCH, SE pressed MULTI FUNCTION
        flightNav: Object.freeze([
            { role: 'ARM', name: 'ARM', channel: 5, direct: 'SA' },
            { role: 'MODE', name: 'MODE', channel: 6, base: 2,
                levels: [lv([BOX.MANUAL]), lv([], ACRO_SOUND), lv([BOX.ANGLE]), lv([BOX.NAV_POSHOLD, BOX.ANGLE])],
                lines: [line([at('SB', 1)], 1), line([at('SC', 0)], 3), line([at('SB', 2)], 0), line([at('SC', 2)], 2, true)] },
            { role: 'RTH', name: 'RTH', channel: 7, levels: LV_RTH_LAUNCH, base: 0,
                lines: [line([at('SD', 1)], 1), line([at('SC', 2)], 2, true)] },
            { role: 'FUNC', name: 'FUNC', direct: 'SE' },
        ]),
    }),
});

// --- helpers --------------------------------------------------------------------------------------

function modeName(id) {
    const m = modeById(id);
    return m ? m.name : `box #${id}`;
}

function error(code, text) {
    return { level: 'error', code, text };
}

// EdgeTX switch-position name for a template position (r_swtchSrc, yaml_datastructs_funcs.cpp:1300-1330;
// getSwitch switches.cpp:686-713): 3-pos "SA0/1/2"; 2-pos and push buttons use 0 (up / released)
// and 2 (down / pressed, also matched for 2POS/TOGGLE in a 3POS slot, switches.cpp:702-708);
// a GX12 front button group position p = custom switch SW<n> of that group "on" = "SW<n>2"
// (custom switch state rem 2 = on, switches.cpp:688-693).
export function edgetxSwitchPosition(template, sw, pos) {
    const element = findElement(template, sw);
    if (!element || !Array.isArray(element.positions) || pos < 0 || pos >= element.positions.length) {
        throw new Error(`${sw} position ${pos} does not exist on ${template.id}`);
    }
    if (element.verified === false) {
        throw new Error(`${sw} on ${template.id} is not verified (${element.verifyNote || 'no note'})`);
    }
    if (element.type === '3pos') return `${sw}${pos}`;
    if (element.type === '2pos' || element.type === 'momentary') return `${sw}${pos === 0 ? 0 : 2}`;
    const group = /^GR(\d)$/.exec(sw);
    const board = EDGETX_BOARDS[template.edgetxBoard];
    if (group && board && board.customSwitches) {
        const members = board.customSwitches.filter((c) => c.group === Number(group[1])).map((c) => c.sw);
        if (members.length === element.positions.length) return `${members[pos]}2`;
    }
    throw new Error(`${sw} (${element.type}) on ${template.id} has no EdgeTX switch position`);
}

// Checks that the value of every level, as INAV receives it in every ELRS mode on this channel,
// lies in a range that activates exactly the modes of that level, at least MIN_MARGIN_US away
// from the nearest edge where the active modes change. modeSets (optional): modes per level;
// without it every level counts as different. Neighbouring levels with the same modes form one
// run (e.g. CH5 of a 3-position ARM switch: ELRS sends Mid as 1000 us, inside the also mode-less
// Up range). Returns problems { level, mode, us, margin } (margin null = wrong range).
export function checkLevelMargins(channel, weights, edges, modeSets = null) {
    const key = (i) => (modeSets ? modeSets[i].slice().sort((a, b) => a - b).join(',') : String(i));
    const problems = [];
    weights.forEach((weight, i) => {
        ELRS_MODES.forEach((mode) => {
            const us = levelMicros(weight, channel, mode);
            if (us === null) return;
            const j = edges.findIndex((e, k) => k < weights.length && us >= e && us < edges[k + 1]);
            if (j < 0 || key(j) !== key(i)) {
                problems.push({ level: i, mode, us, margin: null });
                return;
            }
            let a = j;
            let b = j;
            while (a > 0 && key(a - 1) === key(j)) a--;
            while (b < weights.length - 1 && key(b + 1) === key(j)) b++;
            const margin = Math.min(us - edges[a], edges[b + 1] - us);
            if (margin < MIN_MARGIN_US) problems.push({ level: i, mode, us, margin });
        });
    });
    return problems;
}

// Unknown keys per block for the board. blocks: { <topKey>: [ [key, ...], ... ] }.
export function checkSchemaKeys(board, blocks) {
    const schema = PRESET_SCHEMA_KEYS[board];
    const out = [];
    if (!schema) return [error('SCHEMA_KEY', `No schema for board "${board}"`)];
    Object.keys(blocks).forEach((top) => {
        if (!(top in schema)) {
            out.push(error('SCHEMA_KEY', `${top} is not a key of the ${board} model schema`));
            return;
        }
        if (schema[top] === null) return;
        blocks[top].forEach((keys) => keys.forEach((k) => {
            if (!schema[top].includes(k)) out.push(error('SCHEMA_KEY', `${top}.${k} is not a key of the ${board} model schema`));
        }));
    });
    return out;
}

function sayOf(level) {
    if (level.say !== undefined) return level.say;
    const id = level.modes.find((m) => SOUND_FILES[m]);
    return id === undefined ? null : SOUND_FILES[id];
}

function threshold(weights, i) {
    return Math.round((weights[i] + weights[i + 1]) / 2);
}

// --- generator ------------------------------------------------------------------------------------

// generatePresetModel({ template, preset, reservedChannels?, modelName?, voice?, rcmap?, existingFiles? })
//   template:         TEMPLATES entry (horus, gx12, pocket)
//   preset:           'maidenTuning' | 'flightNav'
//   reservedChannels: RC channel numbers (1-based) of the Servo Wizard; never used. CH1-4 are ignored
//                     (sticks); CH5-7 reserved = error (fixed core).
//   modelName:        header name (craft name), default 'INAV'
//   voice:            true = announce the flight modes with files of the EdgeTX standard sound pack
//   rcmap:            INAV stick order (default 'AETR')
//   existingFiles:    file names already in MODELS/ (for the path)
//   knobs:            assigned knobs and sliders (knobs.js planKnobs().mixes), on channels the preset
//                     does not use
//   definitions:      for tests only, defaults to PRESET_DEFS
// Returns { yaml, path, name, modeRanges, channels, findings }. With an error finding yaml is null
// and modeRanges is empty: nothing may be written. modeRanges have the entry shape of
// buildModeRanges().ranges ({ id, auxChannelIndex, range: { start, end }, channel, sw, ... }), so
// toFcModeRanges() and the apply path take them as they are.
export function generatePresetModel({
    template, preset, reservedChannels = [], modelName = DEFAULT_MODEL_NAME, voice = false, rcmap = DEFAULT_RCMAP,
    existingFiles = [], knobs = [], definitions = PRESET_DEFS,
} = {}) {
    const findings = [];
    const fail = () => ({ yaml: null, path: null, name: null, modeRanges: [], channels: [], findings });

    const board = template && template.edgetxBoard;
    const boardDef = EDGETX_BOARDS[board];
    if (!template || !boardDef) {
        findings.push(error('UNKNOWN_BOARD', `No EdgeTX model schema for board "${board}"`));
        return fail();
    }
    const defs = definitions[template.id];
    const profile = PROFILES[template.id];
    if (!defs || !profile) {
        findings.push(error('NO_PRESET_SUPPORT', `Transmitter "${template.id}" has no preset models`));
        return fail();
    }
    const channelDefs = defs[preset];
    if (!channelDefs || !PRESET_STAGE[preset]) {
        findings.push(error('UNKNOWN_PRESET', `Preset "${preset}" does not exist for ${template.id}`));
        return fail();
    }
    let sticks;
    try {
        sticks = parseRcmap(rcmap);
    } catch (e) {
        findings.push(error('BAD_RCMAP', e.message));
        return fail();
    }
    const stage = PRESET_STAGE[preset];
    const cells = resolveAssignment(template, profile, stage).cells;
    const rthCore = profile.core.RTH;

    // --- channel allocation ---
    const reserved = new Set(reservedChannels.map(Number).filter((c) => Number.isInteger(c) && c > 4));
    channelDefs.filter((c) => c.channel).forEach((c) => {
        if (reserved.has(c.channel)) {
            findings.push(error('CORE_CHANNEL_RESERVED', `CH${c.channel} (${c.name}) is part of the fixed core but reserved by the Servo Wizard`));
        }
    });
    let next = FIRST_FREE_CHANNEL;
    const placed = channelDefs.map((c) => {
        if (c.channel) return { ...c };
        while (reserved.has(next)) next++;
        const channel = next <= RC_CHANNEL_COUNT ? next : null;
        next++;
        if (channel === null) {
            findings.push(error('NO_FREE_CHANNEL', `No free channel for ${c.name}: CH${FIRST_FREE_CHANNEL}-CH${RC_CHANNEL_COUNT} are reserved or taken`));
        }
        return { ...c, channel };
    });
    if (findings.some((f) => f.level === 'error')) return fail();

    // --- levels, weights, ranges ---
    let rthCondition;
    try {
        rthCondition = edgetxSwitchPosition(template, rthCore.sw, rthCore.pos);
    } catch (e) {
        findings.push(error('UNKNOWN_SWITCH', e.message));
        return fail();
    }
    const channels = [];
    for (const c of placed) {
        let levels;
        let source = null;
        let lines = [];
        try {
            if (c.direct) {
                const element = findElement(template, c.direct);
                if (!element || !cells[c.direct]) throw new Error(`${c.direct} is no switch on ${template.id}`);
                edgetxSwitchPosition(template, c.direct, 0);   // throws for unverified / unsupported elements
                source = c.direct;
                levels = cells[c.direct].map((cell) => lv(cell ? cellModes(cell.value) : []));
            } else {
                levels = c.levels;
                lines = c.lines.map((l) => ({
                    ...l, conditions: l.when.map(([sw, pos]) => edgetxSwitchPosition(template, sw, pos)),
                }));
            }
        } catch (e) {
            findings.push(error('UNKNOWN_SWITCH', `${c.name}: ${e.message}`));
            continue;
        }
        const n = levels.length;
        const weights = c.weights || LEVEL_WEIGHTS[n];
        const edges = c.edges || LEVEL_EDGES[n];
        if (!weights || !edges || n > MAX_LEVELS) {
            findings.push(error('TOO_MANY_LEVELS', `${c.name} has ${n} levels; ${MAX_LEVELS} at most fit one channel (ELRS Hybrid)`));
            continue;
        }
        lines.forEach((l) => {
            if (l.conditions.length > 2) findings.push(error('BAD_LINE', `${c.name}: a line may combine two switch positions at most`));
        });
        checkLevelMargins(c.channel, weights, edges, levels.map((l) => l.modes)).forEach((p) => {
            findings.push(error('MARGIN', p.margin === null
                ? `${c.name} (CH${c.channel}) level ${p.level}: ${p.us} us in ELRS ${p.mode} lands in the range of other modes`
                : `${c.name} (CH${c.channel}) level ${p.level}: ${p.us} us in ELRS ${p.mode} is ${p.margin} us from its range edge (${MIN_MARGIN_US} us needed)`));
        });
        channels.push({ ...c, source, levels, lines, weights, edges });
    }

    // Safety guards on the definitions: ARM alone on CH5, RTH as last (highest) line on its channels.
    const byChannel = new Map(channels.map((c) => [c.channel, c]));
    const arm = byChannel.get(FIRST_AUX_CHANNEL);
    if (!arm || !arm.levels.some((l) => l.modes.includes(BOX.ARM)) || arm.levels.some((l) => l.modes.some((m) => m !== BOX.ARM))) {
        findings.push(error('CORE_ARM', `ARM must sit alone on CH${FIRST_AUX_CHANNEL}`));
    }
    const rth = byChannel.get(FIRST_AUX_CHANNEL + 2);
    if (!rth || !rth.levels.some((l) => l.modes.includes(BOX.NAV_RTH))) {
        findings.push(error('CORE_RTH', `NAV RTH must sit on CH${FIRST_AUX_CHANNEL + 2}`));
    }
    channels.forEach((c) => {
        if (c.lines.length === 0) return;
        const rthLines = c.lines.filter((l) => l.conditions.includes(rthCondition));
        const last = c.lines[c.lines.length - 1];
        const carriesRth = c.levels.some((l) => l.modes.includes(BOX.NAV_RTH));
        if ((c.role === 'MODE' || carriesRth) && (!last.rth || last.conditions.length !== 1 || last.conditions[0] !== rthCondition)) {
            findings.push(error('RTH_PRIORITY', `${c.name}: the RTH position ${rthCondition} must be the last (highest priority) line`));
        } else if (rthLines.some((l) => l !== last)) {
            findings.push(error('RTH_PRIORITY', `${c.name}: ${rthCondition} is used below the top line`));
        }
    });

    const modeRanges = [];
    channels.forEach((c) => {
        const ids = [];
        c.levels.forEach((l) => l.modes.forEach((id) => { if (!ids.includes(id)) ids.push(id); }));
        ids.forEach((id) => {
            let p = 0;
            while (p < c.levels.length) {
                if (!c.levels[p].modes.includes(id)) { p++; continue; }
                let q = p;
                while (q + 1 < c.levels.length && c.levels[q + 1].modes.includes(id)) q++;
                modeRanges.push({
                    id, auxChannelIndex: c.channel - FIRST_AUX_CHANNEL, range: { start: c.edges[p], end: c.edges[q + 1] },
                    channel: c.channel, sw: c.name, role: c.role, fromLevel: p, toLevel: q,
                });
                p = q + 1;
            }
        });
        if (c.channel > ELRS_SWITCH_LAST_CHANNEL) {
            findings.push({ level: 'warn', code: 'ELRS_FULL_RES_16', text: `${c.name} sits on CH${c.channel}: ExpressLRS sends CH13-CH16 only in Full Res 16ch` });
        }
    });
    modeRanges.sort((a, b) => a.channel - b.channel || a.range.start - b.range.start || a.id - b.id);
    findings.push(...validateRanges(modeRanges));
    if (modeRanges.length > MAX_MODE_ACTIVATION_CONDITION_COUNT) {
        findings.push(error('TOO_MANY_RANGES', `${modeRanges.length} mode ranges, the FC holds ${MAX_MODE_ACTIVATION_CONDITION_COUNT}`));
    }

    // --- model text ---
    const mixes = [];
    const limits = [];
    const logical = [];
    const functions = [];
    const andSwitch = (a, b) => {
        logical.push([['func', 'FUNC_AND'], ['def', `"${a},${b}"`]]);
        return `L${logical.length}`;
    };
    sticks.forEach((letter, k) => {
        const src = EDGETX_STICK_SOURCES[letter];
        mixes.push([['destCh', k], ['srcRaw', `"${src}"`], ['weight', 100]]);
        limits.push([k, src]);
    });
    channels.slice().sort((a, b) => a.channel - b.channel).forEach((c) => {
        const destCh = c.channel - 1;
        if (c.source) {
            mixes.push([['destCh', destCh], ['srcRaw', `"${c.source}"`], ['weight', 100]]);
        } else {
            mixes.push([['destCh', destCh], ['srcRaw', '"MAX"'], ['weight', c.weights[c.base]]]);
            c.lines.forEach((l) => {
                const swtch = l.conditions.length === 1 ? l.conditions[0] : andSwitch(l.conditions[0], l.conditions[1]);
                mixes.push([['destCh', destCh], ['srcRaw', '"MAX"'], ['mltpx', 'REPL'], ['weight', c.weights[l.level]], ['swtch', `"${swtch}"`]]);
            });
        }
        limits.push([destCh, c.name]);
    });
    // Mix lines and channel names stay in channel order, the lines of a channel together.
    knobs.forEach((knob) => {
        const place = (list, channelOf) => { const i = list.findIndex((e) => channelOf(e) >= knob.channel); return i < 0 ? list.length : i; };
        mixes.splice(place(mixes, (m) => m[0][1] + 1), 0, ...knobMixes(knob, (entry) => `L${logical.push(entry)}`));
        limits.splice(place(limits, (l) => l[0] + 1), 0, [knob.channel - 1, knob.name]);
    });

    if (voice) {
        channels.filter((c) => c.role !== 'ARM').forEach((c) => {
            const mute = c.role === 'MODE' ? `!${rthCondition}` : null;
            const says = c.levels.map(sayOf);
            let p = 0;
            while (p < says.length) {
                if (!says[p]) { p++; continue; }
                let q = p;
                while (q + 1 < says.length && says[q + 1] === says[p]) q++;
                const src = `ch(${c.channel - 1})`;
                const lo = p > 0 ? threshold(c.weights, p - 1) : null;
                const hi = q < says.length - 1 ? threshold(c.weights, q) : null;
                const ls = (func, value, andsw) => {
                    logical.push([['func', func], ['def', `"${src},${value}"`], ...(andsw ? [['andsw', `"${andsw}"`]] : [])]);
                    return `L${logical.length}`;
                };
                let trigger;
                if (lo === null && hi === null) {
                    trigger = null;
                } else if (lo === null) {
                    trigger = ls('FUNC_VNEG', hi, mute);
                } else if (hi === null) {
                    trigger = ls('FUNC_VPOS', lo, mute);
                } else {
                    trigger = ls('FUNC_VPOS', lo, ls('FUNC_VNEG', hi, mute));
                }
                if (trigger) {
                    functions.push([['swtch', `"${trigger}"`], ['func', 'PLAY_TRACK'], ['def', `"${says[p]},1,!1x"`]]);
                }
                p = q + 1;
            }
        });
        // Modes that are never part of an announced level (ARM is not announced on purpose: the
        // radio cannot know whether INAV accepted the arming).
        const said = new Set();
        const silent = new Set();
        channels.filter((c) => c.role !== 'ARM').forEach((c) => c.levels.forEach((l) => {
            if (sayOf(l)) said.add(sayOf(l));
            l.modes.forEach((m) => silent.add(m));
        }));
        [...silent].forEach((m) => { if (said.has(SOUND_FILES[m])) silent.delete(m); });
        if (silent.size) {
            findings.push({ level: 'info', code: 'VOICE_NO_FILE', text: `No announcement for ${[...silent].map(modeName).join(', ')}: the EdgeTX standard sound pack has no file for it` });
        }
        findings.push({ level: 'info', code: 'VOICE_EN_PACK', text: 'Announcements use files of the English EdgeTX sound pack (SOUNDS/en); the German pack does not contain them' });
    }

    if (mixes.length > MAX_MIXES) findings.push(error('TOO_MANY_MIXES', `${mixes.length} mix lines, EdgeTX holds ${MAX_MIXES}`));
    if (logical.length > MAX_LOGICAL_SWITCHES) findings.push(error('TOO_MANY_LOGICAL_SWITCHES', `${logical.length} logical switches, EdgeTX holds ${MAX_LOGICAL_SWITCHES}`));
    if (functions.length > MAX_CUSTOM_FUNCTIONS) findings.push(error('TOO_MANY_FUNCTIONS', `${functions.length} special functions, EdgeTX holds ${MAX_CUSTOM_FUNCTIONS}`));

    const name = cleanName(modelName, boardDef.modelNameMax, 'Model name', findings);
    const limitEntries = limits.map(([idx, text]) => [idx, [['name', `"${cleanName(text, boardDef.channelNameMax, `CH${idx + 1} name`, findings)}"`]]]);
    const blocks = {
        header: [['name']],
        mixData: mixes.map((m) => m.map(([k]) => k)),
        limitData: limitEntries.map(([, kv]) => kv.map(([k]) => k)),
    };
    if (logical.length) blocks.logicalSw = logical.map((m) => m.map(([k]) => k));
    if (functions.length) blocks.customFn = functions.map((m) => m.map(([k]) => k));
    if (boardDef.customSwitches) {
        blocks.customSwitches = [];
        blocks.cfsGroupOn = [];
    }
    findings.push(...checkSchemaKeys(board, blocks));

    const text = ['header:', `${INDENT}name: "${name}"`, 'mixData:'];
    mixes.forEach((m) => { text.push(' -', ...m.map(([k, v]) => `${INDENT}${k}: ${v}`)); });
    text.push('limitData:');
    limitEntries.forEach(([idx, kv]) => { text.push(`${INDENT}${idx}:`, ...kv.map(([k, v]) => `${INDENT}${INDENT}${k}: ${v}`)); });
    const indexMap = (key, entries) => {
        if (!entries.length) return;
        text.push(`${key}:`);
        entries.forEach((kv, i) => { text.push(`${INDENT}${i}:`, ...kv.map(([k, v]) => `${INDENT}${INDENT}${k}: ${v}`)); });
    };
    indexMap('logicalSw', logical);
    indexMap('customFn', functions);
    text.push(...customSwitchesLines(boardDef));

    findings.push({ level: 'warn', code: 'MODULE_NOT_SET', text: 'No RF module settings in the file: the model transmits nothing until the module is set up (copy it from an existing model or set it on the radio)' });

    let path = null;
    try {
        path = nextModelPath(board, existingFiles);
    } catch (e) {
        findings.push(error('NO_FREE_SLOT', e.message));
    }

    const summary = channels.slice().sort((a, b) => a.channel - b.channel).map((c) => ({
        channel: c.channel,
        role: c.role,
        name: c.name,
        source: c.source,
        levels: c.levels.map((l, i) => ({
            modes: l.modes.slice(),
            weight: c.weights[i],
            range: { start: c.edges[i], end: c.edges[i + 1] },
            micros: Object.fromEntries(ELRS_MODES.map((mode) => [mode, levelMicros(c.weights[i], c.channel, mode)])),
            say: sayOf(l),
        })),
        lines: c.lines.map((l) => ({ when: l.conditions.slice(), level: l.level })),
    }));

    if (findings.some((f) => f.level === 'error')) {
        return { yaml: null, path: null, name: null, modeRanges: [], channels: summary, findings };
    }
    return { yaml: text.join(EOL) + EOL, path, name, modeRanges, channels: summary, findings };
}

// Every mode id of the stage that the preset must carry (ACRO excluded: it is no box).
export function stageModeIds(template, stage) {
    const { cells } = resolveAssignment(template, PROFILES[template.id], stage);
    const ids = new Set();
    Object.values(cells).forEach((list) => list.forEach((cell) => { if (cell) cellModes(cell.value).forEach((id) => ids.add(id)); }));
    return ids;
}
