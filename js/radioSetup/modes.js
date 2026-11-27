'use strict';

// INAV flight-mode boxes referenced by the Modes & Radio Wizard, keyed by their PERMANENT id.
// The permanent id is what MSP_MODE_RANGES / MSP_SET_MODE_RANGE carry (firmware
// src/main/fc/fc_msp.c MSP_SET_MODE_RANGE -> findBoxByPermanentId), so profiles reference
// modes by these ids and never by display name. Source of every entry:
// inav/src/main/fc/fc_msp_box.c (maintenance-10.x), line given in `line`.
// Pure data, no DOM/FC dependencies (unit-tested in tests/radio-setup-*.test.mjs).

export const BOX = Object.freeze({
    ARM: 0,
    ANGLE: 1,
    HORIZON: 2,
    NAV_ALTHOLD: 3,
    NAV_RTH: 10,
    NAV_POSHOLD: 11,
    MANUAL: 12,
    BEEPER: 13,
    OSD_OFF: 19,
    AUTO_TUNE: 21,
    BLACKBOX: 26,
    FAILSAFE: 27,
    NAV_WP: 28,
    HOME_RESET: 30,
    TURN_ASSIST: 35,
    NAV_LAUNCH: 36,
    SERVO_AUTOTRIM: 37,
    CAMERA_CONTROL_1: 39,
    OSD_ALT_1: 42,
    OSD_ALT_2: 43,
    OSD_ALT_3: 44,
    NAV_COURSE_HOLD: 45,
    LOITER_CHANGE: 49,
    PREARM: 51,
    NAV_CRUISE: 53,
    AUTO_LEVEL_TRIM: 54,
    MISSION_CHANGE: 59,
    BEEPER_MUTE: 60,
    MULTI_FUNCTION: 61,
    ANGLE_HOLD: 64,
});

// ACRO is no box in INAV: it is the state without ANGLE/HORIZON/MANUAL. A cell holding ACRO
// is occupied (nothing else may be put there) but never produces a mode range.
export const ACRO = 'ACRO';

// group: UI grouping. exclusive: modes of the same exclusive group must never be active at
// the same time from one switch position (overlapping ranges on one channel).
export const MODES = Object.freeze([
    { id: BOX.ARM, name: 'ARM', group: 'core', line: 60 },
    { id: BOX.ANGLE, name: 'ANGLE', group: 'stab', exclusive: 'stab', line: 61 },
    { id: BOX.HORIZON, name: 'HORIZON', group: 'stab', exclusive: 'stab', line: 62 },
    { id: BOX.NAV_ALTHOLD, name: 'NAV ALTHOLD', group: 'nav', line: 63 },
    { id: BOX.NAV_RTH, name: 'NAV RTH', group: 'core', exclusive: 'nav', line: 68 },
    { id: BOX.NAV_POSHOLD, name: 'NAV POSHOLD', group: 'nav', exclusive: 'nav', line: 69 },
    { id: BOX.MANUAL, name: 'MANUAL', group: 'stab', exclusive: 'stab', line: 70 },
    { id: BOX.BEEPER, name: 'BEEPER', group: 'other', line: 71 },
    { id: BOX.OSD_OFF, name: 'OSD OFF', group: 'other', line: 74 },
    { id: BOX.AUTO_TUNE, name: 'AUTO TUNE', group: 'tune', line: 76 },
    { id: BOX.BLACKBOX, name: 'BLACKBOX', group: 'other', line: 77 },
    { id: BOX.FAILSAFE, name: 'FAILSAFE', group: 'core', line: 78 },
    { id: BOX.NAV_WP, name: 'NAV WP', group: 'nav', exclusive: 'nav', line: 79 },
    { id: BOX.HOME_RESET, name: 'HOME RESET', group: 'nav', line: 81 },
    { id: BOX.TURN_ASSIST, name: 'TURN ASSIST', group: 'stab', line: 86 },
    { id: BOX.NAV_LAUNCH, name: 'NAV LAUNCH', group: 'nav', line: 87 },
    { id: BOX.SERVO_AUTOTRIM, name: 'SERVO AUTOTRIM', group: 'tune', line: 88 },
    { id: BOX.CAMERA_CONTROL_1, name: 'CAMERA CONTROL 1', group: 'other', line: 89 },
    { id: BOX.OSD_ALT_1, name: 'OSD ALT 1', group: 'other', exclusive: 'osd', line: 92 },
    { id: BOX.OSD_ALT_2, name: 'OSD ALT 2', group: 'other', exclusive: 'osd', line: 93 },
    { id: BOX.OSD_ALT_3, name: 'OSD ALT 3', group: 'other', exclusive: 'osd', line: 94 },
    { id: BOX.NAV_COURSE_HOLD, name: 'NAV COURSE HOLD', group: 'nav', exclusive: 'nav', line: 95 },
    { id: BOX.LOITER_CHANGE, name: 'LOITER CHANGE', group: 'nav', line: 101 },
    { id: BOX.PREARM, name: 'PREARM', group: 'other', line: 103 },
    { id: BOX.NAV_CRUISE, name: 'NAV CRUISE', group: 'nav', exclusive: 'nav', line: 105 },
    { id: BOX.AUTO_LEVEL_TRIM, name: 'AUTO LEVEL TRIM', group: 'tune', line: 106 },
    { id: BOX.MISSION_CHANGE, name: 'MISSION CHANGE', group: 'nav', line: 109 },
    { id: BOX.BEEPER_MUTE, name: 'BEEPER MUTE', group: 'other', line: 110 },
    { id: BOX.MULTI_FUNCTION, name: 'MULTI FUNCTION', group: 'tune', line: 111 },
    { id: BOX.ANGLE_HOLD, name: 'ANGLE HOLD', group: 'stab', line: 114 },
].map(Object.freeze));

const BY_ID = new Map(MODES.map((m) => [m.id, m]));

export function modeById(id) {
    return BY_ID.get(id) || null;
}

// Modes that must hold their state: placing them on a momentary/6-pos element is a warning.
export const LATCH_REQUIRED = Object.freeze([BOX.ARM, BOX.NAV_RTH, BOX.FAILSAFE, BOX.MANUAL]);
