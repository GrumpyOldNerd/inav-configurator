'use strict';

// Default proposals per transmitter. NOT part of the hardware template.
// core: fixed places that never move between stages - ARM (one position of a latching switch),
//   RTH (one position) and the 3-position stabilisation switch Up ANGLE / Mid ACRO / Down MANUAL.
//   pos = index into the template's positions (0 = first).
// stages: optional presets on top of the core. Per switch an array with one cell per position;
//   a cell is null (free), a BOX permanent id, ACRO, or an array of ids (several modes active at
//   that position). A stage only fills free cells, it never overwrites a core cell.
// Everything here is a PROPOSAL; the user can override every cell (see radioSetup.js).
// Ported from the owner-approved mockup (radio-setup/mockup/profiles.js, 26.11.).

import { BOX, ACRO } from './modes.js';

export const STAGES = Object.freeze(['none', 'proving', 'mission']);

const STAB_MODES = Object.freeze([BOX.ANGLE, ACRO, BOX.MANUAL]);

export const PROFILES = Object.freeze({
    horus: Object.freeze({
        core: Object.freeze({
            ARM: Object.freeze({ sw: 'SF', pos: 1 }),   // 2-pos, Down = armed
            RTH: Object.freeze({ sw: 'SD', pos: 2 }),   // 3-pos, Down = RTH
            STAB: Object.freeze({ sw: 'SA', modes: STAB_MODES }),
        }),
        stages: Object.freeze({
            none: Object.freeze({}),
            proving: Object.freeze({
                SC: [BOX.AUTO_LEVEL_TRIM, null, BOX.AUTO_TUNE],
                SE: [BOX.NAV_LAUNCH, null, null],
                SG: [BOX.SERVO_AUTOTRIM, null, null],
            }),
            mission: Object.freeze({
                SB: [BOX.NAV_CRUISE, null, BOX.NAV_WP],
                SD: [BOX.NAV_POSHOLD, null, null],
                SC: [BOX.OSD_ALT_1, null, BOX.OSD_ALT_2],
                SE: [BOX.NAV_LAUNCH, null, null],
                SH: [null, BOX.MULTI_FUNCTION],
            }),
        }),
        explain: 'Plenty of switches: every function gets its own place. SF Arm, SA stabilisation, SD RTH are the fixed core; the rest follows the stage.',
    }),
    gx12: Object.freeze({
        core: Object.freeze({
            ARM: Object.freeze({ sw: 'SF', pos: 2 }),   // 3-pos: only Down arms
            RTH: Object.freeze({ sw: 'SE', pos: 2 }),
            STAB: Object.freeze({ sw: 'SB', modes: STAB_MODES }),
        }),
        stages: Object.freeze({
            none: Object.freeze({}),
            proving: Object.freeze({
                SC: [BOX.AUTO_LEVEL_TRIM, null, BOX.AUTO_TUNE],
                SE: [BOX.NAV_LAUNCH, null, null],
            }),
            mission: Object.freeze({
                SC: [BOX.NAV_CRUISE, BOX.NAV_POSHOLD, BOX.NAV_WP],
                SE: [BOX.NAV_LAUNCH, null, null],
                SH: [null, BOX.MULTI_FUNCTION],
                SG: [null, BOX.MISSION_CHANGE],
                GR1: [BOX.OSD_ALT_1, BOX.OSD_ALT_2, BOX.OSD_ALT_3, null, null, null],
            }),
        }),
        explain: 'Only four latching switches (SB, SC, SE, SF), the four buttons cannot hold a state. So: SF Arm, SB stabilisation, SE RTH (+ Launch on the other end), SC carries three navigation modes or the tuning pair. Buttons SH/SG take pulse functions. The six front buttons (group GR1) switch the OSD layouts.',
    }),
    // Owner-approved 30.11.2026: core SA / SB / SC Down; SD and SC Up free for the stages, SE MULTI FUNCTION.
    pocket: Object.freeze({
        core: Object.freeze({
            ARM: Object.freeze({ sw: 'SA', pos: 1 }),   // 2-pos, Down = armed
            RTH: Object.freeze({ sw: 'SC', pos: 2 }),   // 3-pos, Down = RTH
            STAB: Object.freeze({ sw: 'SB', modes: STAB_MODES }),
        }),
        stages: Object.freeze({
            none: Object.freeze({}),
            proving: Object.freeze({
                SC: [BOX.NAV_LAUNCH, null, null],
                SD: [null, BOX.AUTO_TUNE],
                SE: [null, BOX.MULTI_FUNCTION],
            }),
            mission: Object.freeze({
                SC: [BOX.NAV_POSHOLD, null, null],
                SD: [null, BOX.NAV_LAUNCH],
                SE: [null, BOX.MULTI_FUNCTION],
            }),
        }),
        explain: 'Five switches: SA Arm, SB stabilisation, SC Down RTH are the fixed core. SC Up and SD follow the stage (Launch, Auto Tune, Poshold), the push button SE takes MULTI FUNCTION.',
    }),
});
