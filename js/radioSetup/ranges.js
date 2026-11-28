'use strict';

// Range math for the Modes & Radio Wizard: EdgeTX switch position -> output microseconds ->
// INAV mode range. Pure, no DOM/FC dependencies.

// --- INAV firmware limits (inav maintenance-10.x) -------------------------------------------
// src/main/fc/rc_modes.h:100-103: CHANNEL_RANGE_MIN 900, CHANNEL_RANGE_MAX 2100, step width 25.
// src/main/fc/rc_modes.c:249-250: a range is active for start <= value < end (end EXCLUSIVE);
// the channel value is NOT constrained to 900..2100 there (only to 750..2250 in rx.c:484), so
// a value below 900 or at/above 2100 matches no range at all.
export const CHANNEL_RANGE_MIN = 900;
export const CHANNEL_RANGE_MAX = 2100;
export const CHANNEL_RANGE_STEP_WIDTH = 25;
// src/main/fc/rc_modes.h:98
export const MAX_MODE_ACTIVATION_CONDITION_COUNT = 40;
// src/main/rx/rx.h:90 - AUX index 0 is RC channel 5.
export const NON_AUX_CHANNEL_COUNT = 4;
// Owner's assumption for the wizard (firmware allows up to 34, rx.h:88).
export const RC_CHANNEL_COUNT = 16;
export const FIRST_AUX_CHANNEL = NON_AUX_CHANNEL_COUNT + 1;

// --- EdgeTX output (v2.12.5 source) ---------------------------------------------------------
// Switch source values: radio/src/mixer.cpp:335-344 (_switch_2pos_lookup -1024/+1024,
// _switch_3pos_lookup -1024/0/+1024); momentary (SWITCH_TOGGLE) uses the 2-pos table,
// mixer.cpp:452-454. RESX = 1024 (edgetx.h:90), PPM_CENTER = 1500 (edgetx.h:136).
// Output: PPM pulse = value + 2 * center in half-microseconds (pulses/ppm.cpp:45-53), i.e.
// us = 1500 + value / 2 -> 988 / 1500 / 2012 at mix weight 100 %, offset 0, default limits.
// INAV's CRSF decoder maps back onto the same 988..2012 span (inav src/main/rx/crsf.c:281-284).
export const EDGETX_PPM_CENTER_US = 1500;
export const EDGETX_RESX = 1024;
// 6-pos: UNVERIFIED. A multipos pot is not quantised to fixed steps in the mix source
// (hal/adc_driver.cpp:431-437 skips calibration for multipos inputs), so the real value per
// position depends on the hardware. Assumed: evenly spaced from -1024 to +1024.
export const EDGETX_6POS_VALUES_ASSUMED = Object.freeze([0, 1, 2, 3, 4, 5].map((i) => -EDGETX_RESX + (i * 2 * EDGETX_RESX) / 5));

// Custom function switch group as mix source ("GR1".."GR3", FUNCTION_SWITCHES radios like GX12):
// radio/src/mixer.cpp:460-481. With "always on" one switch of the group is always active, the
// step count is n-1 and stepsize = (2 * RESX) / (n-1) in integer math, values -RESX + i * stepsize.
// GX12 default (6 switches SW1..SW6 in group 1, always on, model_init.cpp:105-131):
// -1024, -615, -206, 203, 612, 1021.
export function edgetxFunctionGroupValues(count, alwaysOn = true) {
    const steps = alwaysOn ? count - 1 : count;
    const stepsize = Math.trunc((2 * EDGETX_RESX) / steps);
    const first = alwaysOn ? -EDGETX_RESX : -EDGETX_RESX + stepsize;
    return Object.freeze(Array.from({ length: count }, (_, i) => first + i * stepsize));
}

const EDGETX_SWITCH_VALUES = Object.freeze({
    '2pos': Object.freeze([-1024, 1024]),
    momentary: Object.freeze([-1024, 1024]),
    '3pos': Object.freeze([-1024, 0, 1024]),
    '6pos': EDGETX_6POS_VALUES_ASSUMED,
});

// Minimum distance between a position's output value and the edge of its range.
export const MIN_MARGIN_US = 50;

export function edgetxValueToMicros(value) {
    return Math.round(EDGETX_PPM_CENTER_US + value / 2);
}

// Output microseconds of every position of a switch element.
export function positionMicros(element) {
    // An element may carry its own verified values (e.g. a function switch group).
    const values = element.edgetxValues || EDGETX_SWITCH_VALUES[element.type];
    if (!values || values.length !== element.positions.length) {
        throw new Error(`No EdgeTX output values for ${element.name} (${element.type})`);
    }
    return values.map(edgetxValueToMicros);
}

export function snapToStep(us) {
    const step = Math.round((us - CHANNEL_RANGE_MIN) / CHANNEL_RANGE_STEP_WIDTH);
    return CHANNEL_RANGE_MIN + step * CHANNEL_RANGE_STEP_WIDTH;
}

// Range edges for n positions: 900, the step-snapped midpoints between neighbours, 2100.
// Position p owns [edges[p], edges[p + 1]).
export function positionEdges(element) {
    const us = positionMicros(element);
    const edges = [CHANNEL_RANGE_MIN];
    for (let p = 1; p < us.length; p++) {
        edges.push(snapToStep((us[p - 1] + us[p]) / 2));
    }
    edges.push(CHANNEL_RANGE_MAX);
    return edges;
}

export function positionRanges(element) {
    const edges = positionEdges(element);
    return edges.slice(0, -1).map((start, p) => ({ start, end: edges[p + 1] }));
}

// Mirrors rc_modes.c:240-250 (IS_RANGE_USABLE + half-open test).
export function isRangeActive(range, us) {
    return range.start < range.end && us >= range.start && us < range.end;
}

export function rangeToSteps(range) {
    return {
        startStep: (range.start - CHANNEL_RANGE_MIN) / CHANNEL_RANGE_STEP_WIDTH,
        endStep: (range.end - CHANNEL_RANGE_MIN) / CHANNEL_RANGE_STEP_WIDTH,
    };
}
