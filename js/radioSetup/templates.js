'use strict';

import { edgetxFunctionGroupValues } from './ranges.js';

// Transmitter templates for the Modes & Radio Wizard. HARDWARE ONLY: no mode assignments here
// (those live in profiles.js). Ported from the owner-approved mockup (radio-setup/mockup/templates).
//
// inventory: what EdgeTX knows - element name as EdgeTX names it, type, switch positions.
//   Switch types: '2pos', '3pos', 'momentary', '6pos'; other types: 'pot', 'slider', 'trim'.
//   verified: false + verifyNote marks an element whose existence/behaviour is NOT confirmed;
//   using it produces an info finding. Elements without the flag are confirmed by `sources`.
// layout: presentation-neutral physical placement only, so a 2D drawing or a 3D avatar can be
//   built on it. Per element: face ('front' or 'top' = shoulder), side ('left'/'right'), x/y
//   normalised 0..1 on that face as seen by the pilot, optional orient ('h'/'v') and len
//   (normalised travel of sliders/trims), points (multi-button elements), or position: null when
//   the physical place is unknown. All positions are ESTIMATES (see sources.layout).
//   The mockup's 2D outline, decor (screen, sticks) and colours were dropped on purpose.

const POS_2 = Object.freeze(['Up', 'Down']);
const POS_3 = Object.freeze(['Up', 'Mid', 'Down']);
const POS_BTN = Object.freeze(['Released', 'Pressed']);
const POS_6 = Object.freeze(['1', '2', '3', '4', '5', '6']);

function deepFreeze(o) {
    Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); });
    return Object.freeze(o);
}

const horus = {
    formatVersion: 1,
    id: 'horus',
    name: 'Horus-Style (X10S / TX16S)',
    edgetxBoard: 'x10',
    inventory: [
        { name: 'SA', type: '3pos', positions: POS_3 },
        { name: 'SB', type: '3pos', positions: POS_3 },
        { name: 'SC', type: '3pos', positions: POS_3 },
        { name: 'SD', type: '3pos', positions: POS_3 },
        { name: 'SE', type: '3pos', positions: POS_3 },
        { name: 'SF', type: '2pos', positions: POS_2 },
        { name: 'SG', type: '3pos', positions: POS_3 },
        { name: 'SH', type: 'momentary', positions: POS_BTN },
        { name: 'S1', type: 'pot' },
        { name: '6POS', type: '6pos', positions: POS_6, verified: false,
            verifyNote: 'EdgeTX knows a 6-step calibration for TX16S; presence on X10S not verified' },
        { name: 'S2', type: 'pot' },
        { name: 'LS', type: 'slider' },
        { name: 'RS', type: 'slider' },
        { name: 'T1', type: 'trim' }, { name: 'T2', type: 'trim' }, { name: 'T3', type: 'trim' },
        { name: 'T4', type: 'trim' }, { name: 'T5', type: 'trim' }, { name: 'T6', type: 'trim' },
    ],
    layout: {
        aspect: 0.67,
        elements: {
            // Shoulder after the owner's check on his X10S (1.12.): SE/SG outside at the front edge
            // of the top face, SF/SH inside near the rear (bottom side of the radio). Depth values
            // still estimated.
            SE: { face: 'top', side: 'left', x: 0.12, y: 0.15 },
            SF: { face: 'top', side: 'left', x: 0.22, y: 0.80 },
            SG: { face: 'top', side: 'right', x: 0.88, y: 0.15 },
            SH: { face: 'top', side: 'right', x: 0.78, y: 0.80 },
            SA: { face: 'front', side: 'left', x: 0.08, y: 0.20 },
            SB: { face: 'front', side: 'left', x: 0.18, y: 0.20 },
            SC: { face: 'front', side: 'right', x: 0.82, y: 0.20 },
            SD: { face: 'front', side: 'right', x: 0.92, y: 0.20 },
            S1: { face: 'front', side: 'left', x: 0.36, y: 0.09 },
            '6POS': { face: 'front', side: 'right', x: 0.50, y: 0.09 },
            S2: { face: 'front', side: 'right', x: 0.64, y: 0.09 },
            LS: { face: 'front', side: 'left', x: 0.02, y: 0.55, orient: 'v', len: 0.28 },
            RS: { face: 'front', side: 'right', x: 0.98, y: 0.55, orient: 'v', len: 0.28 },
            T1: { face: 'front', side: 'left', x: 0.24, y: 0.86, orient: 'h' },
            T2: { face: 'front', side: 'left', x: 0.08, y: 0.62, orient: 'v' },
            T3: { face: 'front', side: 'right', x: 0.92, y: 0.62, orient: 'v' },
            T4: { face: 'front', side: 'right', x: 0.76, y: 0.86, orient: 'h' },
            T5: { position: null },
            T6: { position: null },
        },
    },
    sources: {
        inventory: 'SA-SE, SG 3-pos, SF 2-pos, SH momentary: EdgeTX v2.12.5 radio/util/hw_defs/switch_config.py:708-719 (earlier research). Pots/sliders: targets/horus/hal.h:433-455,499-501 (POT1-3, SLIDER1-2). 6 trims: targets/horus/board.h:141 (NUM_TRIMS 6).',
        layout: 'ESTIMATED from the description of the IFWG X10S Express photo (shoulder SE/SF left, SG/SH right, front SA/SB left, SC/SD right, three knobs top centre, side sliders, trims at the sticks). No measurement. T1-T4 trim placement guessed (T1/T4 below sticks, T2/T3 beside). T5/T6 exist in EdgeTX, physical place unknown. Check against the real Horus.',
    },
};

const gx12 = {
    formatVersion: 1,
    id: 'gx12',
    name: 'RadioMaster GX12',
    edgetxBoard: 'gx12',
    inventory: [
        { name: 'SA', type: 'momentary', positions: POS_BTN },
        { name: 'SB', type: '3pos', positions: POS_3 },
        { name: 'SC', type: '3pos', positions: POS_3 },
        { name: 'SD', type: 'momentary', positions: POS_BTN },
        { name: 'SE', type: '3pos', positions: POS_3 },
        { name: 'SF', type: '3pos', positions: POS_3 },
        { name: 'SG', type: 'momentary', positions: POS_BTN },
        { name: 'SH', type: 'momentary', positions: POS_BTN },
        { name: 'S1', type: 'slider' },
        { name: 'S2', type: 'slider' },
        { name: 'P1', type: 'pot' },
        { name: 'P2', type: 'pot' },
        // The six front buttons 1..6 are EdgeTX custom function switches SW1..SW6. In the EdgeTX
        // default they form group 1 with "always on" = a 6-position radio-button switch; the mix
        // source of the group is "GR1" (see sources.inventory).
        { name: 'GR1', type: '6pos', positions: POS_6, edgetxValues: edgetxFunctionGroupValues(6, true) },
        { name: 'T1', type: 'trim' }, { name: 'T2', type: 'trim' }, { name: 'T3', type: 'trim' }, { name: 'T4', type: 'trim' },
    ],
    layout: {
        aspect: 0.813,
        elements: {
            // Shoulder (face 'top', y 0 = front edge, 1 = rear edge): SB, SG next to the screen, SE at the rear.
            SB: { face: 'top', side: 'left', x: 0.205, y: 0.27 },
            SG: { face: 'top', side: 'left', x: 0.08, y: 0.31 },
            S1: { face: 'top', side: 'left', x: 0.19, y: 0.57, orient: 'h', len: 0.09 },
            SE: { face: 'top', side: 'left', x: 0.10, y: 0.72 },
            SC: { face: 'top', side: 'right', x: 0.795, y: 0.27 },
            SH: { face: 'top', side: 'right', x: 0.92, y: 0.31 },
            S2: { face: 'top', side: 'right', x: 0.81, y: 0.57, orient: 'h', len: 0.09 },
            SF: { face: 'top', side: 'right', x: 0.90, y: 0.72 },
            SA: { face: 'front', side: 'left', x: 0.122, y: 0.246 },
            SD: { face: 'front', side: 'right', x: 0.878, y: 0.246 },
            T3: { face: 'front', side: 'left', x: 0.40, y: 0.561, orient: 'v' },
            T2: { face: 'front', side: 'right', x: 0.60, y: 0.561, orient: 'v' },
            T4: { face: 'front', side: 'left', x: 0.266, y: 0.708, orient: 'h' },
            T1: { face: 'front', side: 'right', x: 0.734, y: 0.708, orient: 'h' },
            GR1: { face: 'front', side: 'left',
                points: [[0.354, 0.716], [0.399, 0.716], [0.444, 0.716], [0.556, 0.716], [0.601, 0.716], [0.646, 0.716]] },
            P1: { face: 'front', side: 'left', x: 0.398, y: 0.871 },
            P2: { face: 'front', side: 'right', x: 0.602, y: 0.871 },
        },
    },
    sources: {
        inventory: 'Manual A1.8 page 1 (labels: SB/SC/SE/SF 3-Position, SA/SD/SG/SH Button, S1/S2 Slider, P1/P2 Dial, T1-T4 Trim, 6 Pos Buttons). EdgeTX v2.12.5 targets/taranis/hal.h:1735-1750 confirms 2 pots + 2 sliders on GX12. The manual calls S1/S2 sliders, the bottom dials P1/P2; EdgeTX shows the same names (radio/util/hw_defs/legacy_names.py:683-710), its mix sources see knobs.js. 6 buttons: EdgeTX v2.12.5 targets/taranis/CMakeLists.txt:325 FUNCTION_SWITCHES on GX12, hal.h:1305-1340 pins SI..SN as custom switches 0..5, named SW1..SW6 (radio/util/hw_defs/hal_switches.py:131-137); SA/SD are custom switches 7/6 (hal.h:648, :906). Default per new model: SW1..SW6 2POS in group 1, group always on, SW1 starts on; SA/SD GLOBAL (model_init.cpp:105-131). Group mix source GR1 (yaml_datastructs_funcs.cpp:223-229, mixer.cpp:460-481).',
        layout: 'Read by eye from the maker\'s product photos (radiomasterrc.com, 8.12.2026), as in drawings/gx12.js: front from the straight front view; shoulder depth from the side view with the printed names SB, SG, SE, x from the view of the back, right side mirrored. Names checked against the manual figure. Trim assignment as labelled on the radio.',
    },
};

const pocket = {
    formatVersion: 1,
    id: 'pocket',
    name: 'RadioMaster Pocket',
    edgetxBoard: 'pocket',
    inventory: [
        { name: 'SA', type: '2pos', positions: POS_2 },
        { name: 'SB', type: '3pos', positions: POS_3 },
        { name: 'SC', type: '3pos', positions: POS_3 },
        { name: 'SD', type: '2pos', positions: POS_2 },
        // EdgeTX type TOGGLE: a push button, -1024 released / +1024 pressed (ranges.js).
        { name: 'SE', type: 'momentary', positions: POS_BTN },
        { name: 'S1', type: 'pot' },
        { name: 'T1', type: 'trim' }, { name: 'T2', type: 'trim' }, { name: 'T3', type: 'trim' }, { name: 'T4', type: 'trim' },
    ],
    layout: {
        aspect: 0.62,
        elements: {
            // Shoulder (face 'top', y 0 = front edge, 1 = rear edge).
            SA: { face: 'top', side: 'left', x: 0.10, y: 0.45 },
            SB: { face: 'top', side: 'left', x: 0.21, y: 0.45 },
            SE: { face: 'top', side: 'left', x: 0.32, y: 0.45 },
            SC: { face: 'top', side: 'right', x: 0.79, y: 0.45 },
            SD: { face: 'top', side: 'right', x: 0.90, y: 0.45 },
            T1: { face: 'front', side: 'left', x: 0.25, y: 0.86, orient: 'h' },
            T2: { face: 'front', side: 'left', x: 0.41, y: 0.55, orient: 'v' },
            T3: { face: 'front', side: 'right', x: 0.59, y: 0.55, orient: 'v' },
            T4: { face: 'front', side: 'right', x: 0.75, y: 0.86, orient: 'h' },
            S1: { face: 'top', side: 'right', x: 0.844, y: 0.742 },
        },
    },
    sources: {
        inventory: 'EdgeTX v2.12.5: target PCB X7, PCBREV POCKET, no FUNCTION_SWITCHES (targets/taranis/CMakeLists.txt:99-108, 342-356, 563-565). Switch defaults SA 2POS, SB 3POS, SE TOGGLE, SD 2POS, SC 3POS (radio/util/hw_defs/switch_config.py:754-762, same in v2.12.6 :773-781). Pins: SA one pin PC13 (targets/taranis/hal.h:643-645), SB two pins PE15/PA5 via the PCBX7 branch (hal.h:759-763), SC two pins PE00/PD11 (hal.h:801-805), SD one pin PE08 (hal.h:879-881), SE one pin PE07 (hal.h:947-949); no SF/SG/SH (hal.h:1046, 1098, 1113). Pot: POT1 pin PB.00 defined, POT2 pin left out for the Pocket (hal.h:1797-1810), input P1 shown as S1, YAML name POT1 (radio/util/hw_defs/legacy_names.py:1177-1207, :1200-1206); on the radio a thumb wheel at the rear of the right shoulder, named S1 in the rear figure of the maker\'s quick start guide (Pocket_User_Manual.pdf page 3). 4 trims: targets/taranis/board.h:372-376 (NUM_TRIMS 4).',
        layout: 'ESTIMATED, used only without a drawing (js/radioSetup/drawings/pocket.js has the places read from photos and figures): all five switches on the shoulder, left SA/SB/SE, right SC/SD, after the EdgeTX display grid (switch_config.py:754-762, column 0 SA SB SE, column 1 SD SC); the grid is the order on the radio screen, not the physical order. Trims: horizontal below the sticks, vertical on the inner side, T1-T4 in EdgeTX stick order (Rud, Ele, Thr, Ail), guessed. Only S1 is read from a figure (quick start guide page 3, rear view). Check against the real Pocket.',
    },
};

export const TEMPLATES = deepFreeze({ horus, gx12, pocket });

export const SWITCH_TYPES = Object.freeze(['2pos', '3pos', 'momentary', '6pos']);

export function isSwitch(element) {
    return Boolean(element) && SWITCH_TYPES.includes(element.type);
}

// Latching = holds its position without the pilot holding it.
export function isLatching(element) {
    return Boolean(element) && (element.type === '2pos' || element.type === '3pos');
}

export function findElement(template, name) {
    return template.inventory.find((e) => e.name === name) || null;
}
