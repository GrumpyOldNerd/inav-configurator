#!/usr/bin/env node
/**
 * Unit tests for the channel-saving EdgeTX preset models (js/radioSetup/presets.js) and the
 * signal chain model (js/radioSetup/elrs.js).
 *
 * Expected values are hand-derived, never produced with the code under test:
 *  - microseconds per mix weight and ELRS mode: worked through the C sources by hand
 *    (EdgeTX v2.12.5 mixer.cpp:1006-1007, 1056-1057, 267-335, pulses/crossfire.cpp:116;
 *    ExpressLRS 4.1.0 include/crsf_protocol.h:439-484, lib/OTA/OTA.cpp:81-85, 165-169, 186-190,
 *    306-331, 380-388, 418-421; INAV maintenance-10.x rx/crsf.c:284) and cross-checked with a
 *    separate throw-away script, see the tables below;
 *  - level/range tables and the mode priority: from the preset rules (CH5 ARM, CH6 priority
 *    channel RTH > MANUAL > WP > POSHOLD > CRUISE > ANGLE/ACRO as in inav navigation.c:6225-6270,
 *    CH7 RTH) and the stages in profiles.js;
 *  - YAML keys: hand-copied from the EdgeTX v2.12.5 schema files (line numbers next to them).
 * The switch simulation below re-implements the EdgeTX rules the files rely on (mix lines in order,
 * inactive lines skipped, REPLACE overwrites, first line of a channel sets; logical switch AND,
 * a>x, a<x with calc100toRESX; mixer.cpp:877-1081, switches.cpp:485-580) independently of the
 * generator and runs it on the generated text.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
    TEMPLATES, BOX, generatePresetModel, checkLevelMargins, checkSchemaKeys, stageModeIds, resolveAssignment,
    PROFILES, PRESET_DEFS, PRESET_STAGE, cellModes, ACRO, toFcModeRanges,
    edgetxOutput, edgetxToCrsf, elrsReceivedCrsf, crsfToInavMicros, levelMicros, edgetxChannelSourceValue,
} from '../js/radioSetup/index.js';
import { presetExport, planApply } from '../js/radioWizardPanel.js';

// --- hand tables (weight % -> value) --------------------------------------------------------------
const OUTPUT = { '-100': -1024, '-44': -450, '-15': -154, 0: 0, 15: 154, 44: 450, 100: 1024 };
const CRSF = { '-100': 173, '-44': 632, '-15': 869, 0: 992, 15: 1115, 44: 1352, 100: 1811 };
const US_HYBRID = { '-100': 1000, '-44': 1275, '-15': 1425, 0: 1500, 15: 1575, 44: 1725, 100: 2000 };
const US_HYBRID_CH12 = { '-100': 1000, '-44': 1266, '-15': 1400, 0: 1533, 15: 1600, 44: 1733, 100: 2000 };
const US_WIDE = { '-100': 1000, '-44': 1270, '-15': 1428, 0: 1508, 15: 1571, 44: 1730, 100: 2000 };
const US_FULL = { '-100': 988, '-44': 1275, '-15': 1423, 0: 1500, 15: 1576, 44: 1725, 100: 2011 };
const SOURCE_VALUE = { '-100': -1024, '-44': -450, '-15': -153, 0: 0, 15: 153, 44: 450, 100: 1024 };
const WEIGHTS = [-100, -44, -15, 0, 15, 44, 100];

function micros(weight, channel, mode) {
    if (channel === 5) return weight > 0 ? 2000 : 1000;      // ELRS AUX1 is one bit
    if (mode === 'fullRes') return US_FULL[weight];
    if (channel > 12) return null;
    if (mode === 'wide') return US_WIDE[weight];
    return channel === 12 ? US_HYBRID_CH12[weight] : US_HYBRID[weight];
}

// --- minimal reader for the generated subset of EdgeTX YAML -----------------------------------------
function parseModel(text) {
    assert.ok(text.endsWith('\r\n'), 'CRLF at the end');
    assert.ok(!/\t/.test(text), 'no tabs');
    const lines = text.slice(0, -2).split('\r\n');
    const root = {};
    let top = null;
    let item = null;
    let skip = false;
    const value = (raw) => {
        let m = /^"([^"\\]*)"$/.exec(raw);
        if (m) return m[1];
        if (/^-?\d+$/.test(raw)) return Number(raw);
        assert.match(raw, /^[A-Z][A-Z0-9_]*$/, `bad value ${raw}`);
        return raw;
    };
    lines.forEach((l, i) => {
        const where = `line ${i + 1} "${l}"`;
        assert.ok(!/ $/.test(l), `${where}: trailing space`);
        let m;
        if ((m = /^([A-Za-z]+):$/.exec(l))) {
            assert.ok(!(m[1] in root), `${where}: duplicate`);
            top = m[1];
            root[top] = null;
            item = null;
            skip = top === 'customSwitches' || top === 'cfsGroupOn';   // covered by radio-setup-edgetx tests
        } else if (skip) {
            // nested blocks of the shared GX12 custom switch writer
        } else if (l === ' -') {
            root[top] = root[top] || [];
            item = {};
            root[top].push(item);
        } else if ((m = /^ {3}(\d+):$/.exec(l))) {
            root[top] = root[top] || {};
            item = {};
            root[top][m[1]] = item;
        } else if ((m = /^ {3}([A-Za-z]+): (.+)$/.exec(l)) && top === 'header') {
            root.header = root.header || {};
            root.header[m[1]] = value(m[2]);
        } else if ((m = /^( {3}| {6})([A-Za-z]+): (.+)$/.exec(l))) {
            assert.ok(item, `${where}: attribute outside an entry`);
            assert.ok(!(m[2] in item), `${where}: duplicate attribute`);
            item[m[2]] = value(m[3]);
        } else {
            throw new Error(`${where}: not well formed`);
        }
    });
    return root;
}

// Keys hand-copied from the schema (EdgeTX v2.12.5 radio/src/storage/yaml/yaml_datastructs_*.cpp).
const SCHEMA = {
    x10: {   // struct_MixData 490-510, struct_LimitData 511-523, struct_LogicalSwitchData 553-566, struct_CustomFunctionData 318-327
        mixData: ['destCh', 'srcRaw', 'carryTrim', 'mixWarn', 'mltpx', 'delayPrec', 'speedPrec', 'flightModes', 'weight',
            'offset', 'swtch', 'curve', 'delayUp', 'delayDown', 'speedUp', 'speedDown', 'name'],
        limitData: ['min', 'max', 'ppmCenter', 'offset', 'symetrical', 'revert', 'curve', 'name'],
        logicalSw: ['func', 'def', 'andsw', 'lsPersist', 'lsState', 'delay', 'duration'],
        customFn: ['swtch', 'func', 'def'],
        top: ['header', 'mixData', 'limitData', 'logicalSw', 'customFn'],   // x10:898, 918, 919, 923, 924
    },
};
SCHEMA.gx12 = { ...SCHEMA.x10, top: [...SCHEMA.x10.top, 'customSwitches', 'cfsGroupOn'] };  // gx12:445-465, 508-521, 279-288, 909-910
SCHEMA.pocket = SCHEMA.x10;   // 128x64:421-441, 484-497, 266-275, 831-837
const BOARD = { horus: 'x10', gx12: 'gx12', pocket: 'pocket' };

// --- independent EdgeTX simulation ------------------------------------------------------------------
// state: { SA: 0|1|2, SF: 0|2, SH: 0|2, GR1: 0..5 (selected front button) }; missing = 0 (Up/released).
function switchOn(name, state, ls) {
    if (name.startsWith('!')) return !switchOn(name.slice(1), state, ls);
    let m;
    if ((m = /^L(\d+)$/.exec(name))) return ls[Number(m[1]) - 1];
    if ((m = /^SW(\d)2$/.exec(name))) return (state.GR1 || 0) === Number(m[1]) - 1;
    m = /^(S[A-Z])([0-2])$/.exec(name);
    assert.ok(m, `unknown switch ${name}`);
    return (state[m[1]] || 0) === Number(m[2]);
}

function switchSourceWeight(src, state, template) {
    const element = template.inventory.find((e) => e.name === src);
    const pos = state[src] || 0;
    if (element.type === '3pos') return [-100, 0, 100][pos];
    return pos === 0 ? -100 : 100;
}

// Returns { weights: {channel: weight}, ls: [bool] } after one mixer run.
function simulate(model, state, template) {
    const logical = model.logicalSw ? Object.keys(model.logicalSw).map(Number).sort((a, b) => a - b).map((k) => model.logicalSw[k]) : [];
    const ls = logical.map(() => false);
    // AND switches only depend on switches (evaluated first, like mixer.cpp:775).
    logical.forEach((l, i) => {
        if (l.func === 'FUNC_AND') {
            const [a, b] = l.def.split(',');
            ls[i] = switchOn(a, state, ls) && switchOn(b, state, ls);
        }
    });
    const chans = {};
    model.mixData.forEach((mix, i) => {
        const first = i === 0 || model.mixData[i - 1].destCh !== mix.destCh;
        if (first) chans[mix.destCh] = 0;
        if (mix.swtch && !switchOn(mix.swtch, state, ls)) return;
        if (mix.destCh < 4) return;   // sticks are not simulated
        const w = mix.srcRaw === 'MAX' ? mix.weight : switchSourceWeight(mix.srcRaw, state, template) * mix.weight / 100;
        if (first || mix.mltpx === 'REPL') chans[mix.destCh] = w;
        else chans[mix.destCh] += w;
    });
    const weights = {};
    Object.keys(chans).forEach((k) => { if (Number(k) >= 4) weights[Number(k) + 1] = chans[k]; });
    // Value comparisons on channels, read in the NEXT run (ex_chans): two passes are enough here.
    const resx = (p) => Math.round(p * 1024 / 100);
    const cmp = (l) => {
        const [src, v] = l.def.split(',');
        const ch = Number(/^ch\((\d+)\)$/.exec(src)[1]) + 1;
        const x = SOURCE_VALUE[weights[ch]];
        const y = resx(Number(v));
        return l.func === 'FUNC_VPOS' ? x > y : x < y;
    };
    for (let pass = 0; pass < 2; pass++) {
        logical.forEach((l, i) => {
            if (l.func === 'FUNC_AND') return;
            ls[i] = (!l.andsw || switchOn(l.andsw, state, ls)) && cmp(l);
        });
    }
    return { weights, ls };
}

function activeModes(result, weights, mode) {
    const ids = new Set();
    result.modeRanges.forEach((r) => {
        const us = micros(weights[r.channel], r.channel, mode);
        if (us !== null && us >= r.range.start && us < r.range.end) ids.add(r.id);
    });
    return [...ids].sort((a, b) => a - b);
}

function playing(model, sim) {
    const out = [];
    Object.values(model.customFn || {}).forEach((f) => {
        if (switchOn(f.swtch, {}, sim.ls)) out.push(f.def.split(',')[0]);
    });
    return out.sort();
}

const gen = (tpl, preset, extra = {}) => generatePresetModel({ template: TEMPLATES[tpl], preset, ...extra });
const codes = (findings) => findings.map((f) => f.code).sort();
const sorted = (ids) => ids.slice().sort((a, b) => a - b);
const ELRS = ['hybrid', 'wide', 'fullRes'];

// --- signal chain ------------------------------------------------------------------------------------
describe('signal chain EdgeTX -> CRSF -> ELRS -> INAV', () => {
    test('EdgeTX output and CRSF value per weight', () => {
        WEIGHTS.forEach((w) => {
            assert.equal(edgetxOutput(w), OUTPUT[w], `output ${w}`);
            assert.equal(edgetxToCrsf(OUTPUT[w]), CRSF[w], `crsf ${w}`);
            assert.equal(edgetxChannelSourceValue(w), SOURCE_VALUE[w], `source value ${w}`);
        });
    });

    test('INAV microseconds per ELRS mode and channel', () => {
        WEIGHTS.forEach((w) => {
            assert.equal(levelMicros(w, 6, 'hybrid'), US_HYBRID[w], `hybrid CH6 ${w}`);
            assert.equal(levelMicros(w, 11, 'hybrid'), US_HYBRID[w], `hybrid CH11 ${w}`);
            assert.equal(levelMicros(w, 12, 'hybrid'), US_HYBRID_CH12[w], `hybrid CH12 ${w}`);
            assert.equal(levelMicros(w, 6, 'wide'), US_WIDE[w], `wide CH6 ${w}`);
            assert.equal(levelMicros(w, 12, 'wide'), US_WIDE[w], `wide CH12 ${w}`);
            assert.equal(levelMicros(w, 8, 'fullRes'), US_FULL[w], `full CH8 ${w}`);
            assert.equal(levelMicros(w, 16, 'fullRes'), US_FULL[w], `full CH16 ${w}`);
            assert.equal(levelMicros(w, 13, 'hybrid'), null, 'CH13 not sent in hybrid');
            assert.equal(levelMicros(w, 13, 'wide'), null, 'CH13 not sent in wide');
            assert.equal(levelMicros(w, 5, 'hybrid'), w > 0 ? 2000 : 1000, `CH5 bit ${w}`);
        });
    });

    test('ELRS hybrid bin edges and INAV conversion', () => {
        // bins: (ch - 191) * 6 / 1602, centre window 992 +- 68 -> 1500 us
        assert.equal(elrsReceivedCrsf(457, 6, 'hybrid'), 191);
        assert.equal(elrsReceivedCrsf(458, 6, 'hybrid'), 631);
        assert.equal(elrsReceivedCrsf(923, 6, 'hybrid'), 871);
        assert.equal(elrsReceivedCrsf(924, 6, 'hybrid'), 992);
        assert.equal(elrsReceivedCrsf(1060, 6, 'hybrid'), 992);
        assert.equal(elrsReceivedCrsf(1061, 6, 'hybrid'), 1111);
        assert.equal(crsfToInavMicros(172), 988);
        assert.equal(crsfToInavMicros(992), 1500);
        assert.equal(crsfToInavMicros(1811), 2012);
        assert.deepEqual([191, 631, 871, 992, 1111, 1351, 1792].map(crsfToInavMicros), [1000, 1275, 1425, 1500, 1575, 1725, 2000]);
    });
});

// --- presets: tables ------------------------------------------------------------------------------------
const R = (id, channel, start, end) => ({ id, channel, start, end });
const EXPECTED_RANGES = {
    'horus/maidenTuning': [R(0, 5, 1500, 2100), R(1, 6, 900, 1250), R(12, 6, 1750, 2100), R(36, 7, 1250, 1750),
        R(10, 7, 1750, 2100), R(54, 8, 900, 1350), R(37, 8, 1150, 1650), R(21, 8, 1500, 1875)],
    'horus/flightNav': [R(0, 5, 1500, 2100), R(12, 6, 900, 1150), R(1, 6, 1350, 2100), R(53, 6, 1500, 1650),
        R(11, 6, 1650, 1875), R(28, 6, 1875, 2100), R(36, 7, 1250, 1750), R(10, 7, 1750, 2100),
        R(42, 8, 900, 1350), R(61, 8, 1150, 1650), R(43, 8, 1500, 1875)],
    'gx12/maidenTuning': [R(0, 5, 1750, 2100), R(1, 6, 900, 1250), R(12, 6, 1750, 2100), R(36, 7, 900, 1250),
        R(10, 7, 1750, 2100), R(54, 8, 900, 1250), R(21, 8, 1750, 2100)],
    'gx12/flightNav': [R(0, 5, 1750, 2100), R(12, 6, 900, 1150), R(1, 6, 1350, 2100), R(53, 6, 1500, 1650),
        R(11, 6, 1650, 1875), R(28, 6, 1875, 2100), R(36, 7, 900, 1250), R(10, 7, 1750, 2100),
        R(42, 8, 1150, 1500), R(43, 8, 1500, 1875), R(44, 8, 1875, 2100), R(61, 9, 1150, 1875), R(59, 9, 1500, 2100)],
    'pocket/maidenTuning': [R(0, 5, 1500, 2100), R(1, 6, 900, 1250), R(12, 6, 1750, 2100), R(36, 7, 900, 1250),
        R(10, 7, 1750, 2100), R(21, 8, 1150, 1875), R(61, 8, 1500, 2100)],
    'pocket/flightNav': [R(0, 5, 1500, 2100), R(12, 6, 900, 1150), R(1, 6, 1500, 2100), R(11, 6, 1875, 2100),
        R(36, 7, 1250, 1750), R(10, 7, 1750, 2100), R(61, 8, 1500, 2100)],
};
const EXPECTED_CHANNELS = {
    'horus/maidenTuning': [[5, 'ARM'], [6, 'MODE'], [7, 'RTH'], [8, 'TUNE']],
    'horus/flightNav': [[5, 'ARM'], [6, 'MODE'], [7, 'RTH'], [8, 'FUNC']],
    'gx12/maidenTuning': [[5, 'ARM'], [6, 'MODE'], [7, 'RTH'], [8, 'TUNE']],
    'gx12/flightNav': [[5, 'ARM'], [6, 'MODE'], [7, 'RTH'], [8, 'OSD'], [9, 'FUNC']],
    'pocket/maidenTuning': [[5, 'ARM'], [6, 'MODE'], [7, 'RTH'], [8, 'FUNC']],
    'pocket/flightNav': [[5, 'ARM'], [6, 'MODE'], [7, 'RTH'], [8, 'FUNC']],
};

describe('preset models: channels and mode ranges', () => {
    Object.keys(EXPECTED_RANGES).forEach((key) => {
        const [tpl, preset] = key.split('/');
        test(`${key}: hand-derived ranges, channels, findings`, () => {
            const result = gen(tpl, preset);
            assert.deepEqual(codes(result.findings), ['MODULE_NOT_SET']);
            assert.ok(result.yaml);
            assert.deepEqual(result.modeRanges.map((r) => R(r.id, r.channel, r.range.start, r.range.end)), EXPECTED_RANGES[key]);
            result.modeRanges.forEach((r) => assert.equal(r.auxChannelIndex, r.channel - 5));
            assert.deepEqual(result.channels.map((c) => [c.channel, c.name]), EXPECTED_CHANNELS[key]);
            // the same modes as the stage of profiles.js (ACRO is no box)
            const ids = new Set(result.modeRanges.map((r) => r.id));
            assert.deepEqual(sorted([...ids]), sorted([...stageModeIds(TEMPLATES[tpl], PRESET_STAGE[preset])]));
        });
    });

    test('every switch line carries the modes of its stage cells (RTH fallback excluded)', () => {
        Object.keys(PRESET_DEFS).forEach((tpl) => Object.keys(PRESET_DEFS[tpl]).forEach((preset) => {
            const { cells } = resolveAssignment(TEMPLATES[tpl], PROFILES[tpl], PRESET_STAGE[preset]);
            PRESET_DEFS[tpl][preset].filter((c) => c.lines).forEach((c) => c.lines.filter((l) => !l.rth).forEach((l) => {
                const level = c.levels[l.level].modes;
                l.when.forEach(([sw, pos]) => {
                    const cell = cells[sw][pos];
                    assert.ok(cell, `${tpl}/${preset} ${c.name}: ${sw}${pos} is free in the stage`);
                    cellModes(cell.value).forEach((id) => assert.ok(level.includes(id), `${tpl}/${preset} ${c.name}: ${sw}${pos} mode ${id} missing`));
                    if (cell.value === ACRO) assert.deepEqual([...level], [], `${tpl}/${preset}: ACRO level must be empty`);
                });
            }));
        }));
    });

    test('total channels: 4 AUX (5 on GX12 Flight & Navigation) instead of one per switch', () => {
        assert.equal(gen('horus', 'flightNav').channels.length, 4);
        assert.equal(gen('gx12', 'flightNav').channels.length, 5);
    });
});

// --- preset models: switch simulation --------------------------------------------------------------
describe('preset models: switch simulation', () => {
    // Independent statement of the CH6/CH7 rule for the Horus Flight & Navigation preset.
    function oracleHorusNav(s) {
        const nav = [];
        if (s.SD === 2) return [BOX.ANGLE, BOX.NAV_RTH];
        if (s.SA === 2) return [BOX.MANUAL];
        if (s.SB === 2) nav.push(BOX.NAV_WP);
        else if (s.SD === 0) nav.push(BOX.NAV_POSHOLD);
        else if (s.SB === 0) nav.push(BOX.NAV_CRUISE);
        if (nav.length) return [BOX.ANGLE, ...nav];
        return s.SA === 0 ? [BOX.ANGLE] : [];
    }

    test('Horus Flight & Navigation: all 27 SA/SB/SD combinations in every ELRS mode', () => {
        const result = gen('horus', 'flightNav');
        const model = parseModel(result.yaml);
        for (const SA of [0, 1, 2]) for (const SB of [0, 1, 2]) for (const SD of [0, 1, 2]) {
            const state = { SA, SB, SD, SE: 1, SC: 1 };
            const sim = simulate(model, state, TEMPLATES.horus);
            ELRS.forEach((mode) => {
                assert.deepEqual(activeModes(result, sim.weights, mode), sorted(oracleHorusNav(state)), `SA${SA} SB${SB} SD${SD} ${mode}`);
            });
        }
    });

    test('RTH wins over every other mode, also with LAUNCH and MANUAL selected', () => {
        const result = gen('horus', 'flightNav');
        const model = parseModel(result.yaml);
        const sim = simulate(model, { SA: 2, SB: 2, SD: 2, SE: 0, SF: 2, SC: 1 }, TEMPLATES.horus);
        assert.deepEqual(activeModes(result, sim.weights, 'hybrid'), sorted([BOX.ARM, BOX.ANGLE, BOX.NAV_RTH]));
        assert.equal(sim.weights[7], 100, 'CH7 at its outer level');
        const launch = simulate(model, { SA: 1, SB: 1, SD: 1, SE: 0, SC: 1 }, TEMPLATES.horus);
        assert.deepEqual(activeModes(result, launch.weights, 'hybrid'), [BOX.NAV_LAUNCH]);
    });

    test('power-up with every switch in the middle: ACRO, nothing else, from the first mixer run', () => {
        const result = gen('horus', 'flightNav');
        const model = parseModel(result.yaml);
        const sim = simulate(model, { SA: 1, SB: 1, SC: 1, SD: 1, SE: 1, SG: 1 }, TEMPLATES.horus);
        ELRS.forEach((mode) => assert.deepEqual(activeModes(result, sim.weights, mode), [], mode));
        // nothing with state: no GVar, no special function in the value path, no delay or slow
        model.mixData.forEach((m) => ['delayUp', 'delayDown', 'speedUp', 'speedDown', 'flightModes', 'offset', 'curve']
            .forEach((k) => assert.ok(!(k in m), `${k} in a mix line`)));
        assert.ok(!('customFn' in model) && !('gvars' in model), 'no special functions without voice');
    });

    test('Horus Flight & Navigation: OSD layouts with MULTI FUNCTION, Horus Maiden & Tuning: tuning pairs', () => {
        const nav = gen('horus', 'flightNav');
        const navModel = parseModel(nav.yaml);
        const cases = [[{ SC: 0, SH: 2 }, [BOX.OSD_ALT_1, BOX.MULTI_FUNCTION]], [{ SC: 0 }, [BOX.OSD_ALT_1]],
            [{ SC: 1, SH: 2 }, [BOX.MULTI_FUNCTION]], [{ SC: 2, SH: 2 }, [BOX.OSD_ALT_2, BOX.MULTI_FUNCTION]], [{ SC: 2 }, [BOX.OSD_ALT_2]], [{ SC: 1 }, []]];
        cases.forEach(([sw, want]) => {
            const sim = simulate(navModel, { SA: 1, SB: 1, SD: 1, SE: 1, ...sw }, TEMPLATES.horus);
            ELRS.forEach((mode) => assert.deepEqual(activeModes(nav, sim.weights, mode), sorted(want), `${JSON.stringify(sw)} ${mode}`));
        });
        const tune = gen('horus', 'maidenTuning');
        const tuneModel = parseModel(tune.yaml);
        [[{ SC: 0, SG: 0 }, [BOX.AUTO_LEVEL_TRIM, BOX.SERVO_AUTOTRIM]], [{ SC: 2, SG: 0 }, [BOX.AUTO_TUNE, BOX.SERVO_AUTOTRIM]],
            [{ SC: 2, SG: 1 }, [BOX.AUTO_TUNE]], [{ SC: 1, SG: 0 }, [BOX.SERVO_AUTOTRIM]], [{ SC: 0, SG: 2 }, [BOX.AUTO_LEVEL_TRIM]]].forEach(([sw, want]) => {
            const sim = simulate(tuneModel, { SA: 1, SD: 1, SE: 1, ...sw }, TEMPLATES.horus);
            ELRS.forEach((mode) => assert.deepEqual(activeModes(tune, sim.weights, mode), sorted(want), `${JSON.stringify(sw)} ${mode}`));
        });
    });

    test('GX12 Flight & Navigation: SC navigation, front buttons, SH/SG, RTH on SE', () => {
        const result = gen('gx12', 'flightNav');
        const model = parseModel(result.yaml);
        const cases = [
            [{ SB: 0, SC: 1, SE: 1, GR1: 4 }, [BOX.ANGLE, BOX.NAV_POSHOLD]],
            [{ SB: 2, SC: 2, SE: 1, GR1: 4 }, [BOX.MANUAL]],
            [{ SB: 2, SC: 0, SE: 2, SF: 2, GR1: 4 }, [BOX.ARM, BOX.ANGLE, BOX.NAV_RTH]],
            [{ SB: 1, SC: 0, SE: 0, GR1: 4 }, [BOX.ANGLE, BOX.NAV_CRUISE, BOX.NAV_LAUNCH]],
            [{ SB: 1, SC: 2, SE: 1, GR1: 1 }, [BOX.ANGLE, BOX.NAV_WP, BOX.OSD_ALT_2]],
            [{ SB: 1, SC: 2, SE: 1, GR1: 4, SH: 2, SG: 2 }, [BOX.ANGLE, BOX.NAV_WP, BOX.MULTI_FUNCTION, BOX.MISSION_CHANGE]],
            [{ SB: 1, SC: 2, SE: 1, GR1: 2, SG: 2 }, [BOX.ANGLE, BOX.NAV_WP, BOX.OSD_ALT_3, BOX.MISSION_CHANGE]],
            [{ SB: 1, SC: 2, SE: 1, SF: 1 }, [BOX.ANGLE, BOX.NAV_WP, BOX.OSD_ALT_1]],   // SF Mid: no ARM
        ];
        cases.forEach(([sw, want]) => {
            const sim = simulate(model, sw, TEMPLATES.gx12);
            ELRS.forEach((mode) => assert.deepEqual(activeModes(result, sim.weights, mode), sorted(want), `${JSON.stringify(sw)} ${mode}`));
        });
    });

    test('Pocket Flight & Navigation: POSHOLD, LAUNCH on SD, RTH beats LAUNCH', () => {
        const result = gen('pocket', 'flightNav');
        const model = parseModel(result.yaml);
        [[{ SB: 0, SC: 0 }, [BOX.ANGLE, BOX.NAV_POSHOLD]], [{ SB: 0, SC: 1, SD: 2 }, [BOX.ANGLE, BOX.NAV_LAUNCH]],
            [{ SB: 2, SC: 2, SD: 2, SA: 2 }, [BOX.ARM, BOX.ANGLE, BOX.NAV_RTH]], [{ SB: 1, SC: 1, SE: 2 }, [BOX.MULTI_FUNCTION]]].forEach(([sw, want]) => {
            const sim = simulate(model, sw, TEMPLATES.pocket);
            ELRS.forEach((mode) => assert.deepEqual(activeModes(result, sim.weights, mode), sorted(want), `${JSON.stringify(sw)} ${mode}`));
        });
    });
});

// --- YAML -------------------------------------------------------------------------------------------------
const crlf = (lines) => lines.join('\r\n') + '\r\n';
const mix = (ch, src, weight, extra = []) => [' -', `   destCh: ${ch}`, `   srcRaw: "${src}"`, ...extra.filter((e) => e.startsWith('   mltpx')), `   weight: ${weight}`, ...extra.filter((e) => e.startsWith('   swtch'))];
const repl = (ch, weight, sw) => mix(ch, 'MAX', weight, ['   mltpx: REPL', `   swtch: "${sw}"`]);
const lim = (ch, name) => [`   ${ch}:`, `      name: "${name}"`];

// Pocket Flight & Navigation, written by hand: 4 levels on CH6 (weights -100/-44/44/100, base ANGLE),
// 3 levels on CH7 (base none, SD Down LAUNCH, SC Down RTH last), SE direct on CH8.
const GOLDEN_POCKET_NAV = crlf([
    'header:', '   name: "MYPLANE"', 'mixData:',
    ...mix(0, 'Ail', 100), ...mix(1, 'Ele', 100), ...mix(2, 'Thr', 100), ...mix(3, 'Rud', 100),
    ...mix(4, 'SA', 100),
    ...mix(5, 'MAX', 44), ...repl(5, -44, 'SB1'), ...repl(5, 100, 'SC0'), ...repl(5, -100, 'SB2'), ...repl(5, 44, 'SC2'),
    ...mix(6, 'MAX', -100), ...repl(6, 0, 'SD2'), ...repl(6, 100, 'SC2'),
    ...mix(7, 'SE', 100),
    'limitData:', ...lim(0, 'Ail'), ...lim(1, 'Ele'), ...lim(2, 'Thr'), ...lim(3, 'Rud'),
    ...lim(4, 'ARM'), ...lim(5, 'MODE'), ...lim(6, 'RTH'), ...lim(7, 'FUNC'),
]);

describe('preset models: YAML', () => {
    test('golden file Pocket Flight & Navigation', () => {
        const result = gen('pocket', 'flightNav', { modelName: 'MYPLANE' });
        assert.equal(result.yaml, GOLDEN_POCKET_NAV);
        assert.equal(result.path, 'MODELS/model00.yml');
        assert.equal(result.name, 'MYPLANE');
    });

    test('every emitted key exists in the board schema, mixes sorted by channel', () => {
        Object.keys(PRESET_DEFS).forEach((tpl) => ['maidenTuning', 'flightNav'].forEach((preset) => [false, true].forEach((voice) => {
            const result = gen(tpl, preset, { voice });
            const model = parseModel(result.yaml);
            const schema = SCHEMA[BOARD[tpl]];
            Object.keys(model).forEach((k) => assert.ok(schema.top.includes(k), `${tpl}: top key ${k}`));
            model.mixData.forEach((m) => Object.keys(m).forEach((k) => assert.ok(schema.mixData.includes(k), `${tpl}: mixData.${k}`)));
            Object.values(model.limitData).forEach((m) => Object.keys(m).forEach((k) => assert.ok(schema.limitData.includes(k), `limitData.${k}`)));
            Object.values(model.logicalSw || {}).forEach((m) => Object.keys(m).forEach((k) => assert.ok(schema.logicalSw.includes(k), `logicalSw.${k}`)));
            Object.values(model.customFn || {}).forEach((m) => Object.keys(m).forEach((k) => assert.ok(schema.customFn.includes(k), `customFn.${k}`)));
            const dest = model.mixData.map((m) => m.destCh);
            assert.deepEqual(dest, dest.slice().sort((a, b) => a - b), 'mix lines grouped by channel');
            assert.equal('customSwitches' in model, tpl === 'gx12');
        })));
    });

    test('checkSchemaKeys rejects unknown keys and blocks', () => {
        assert.deepEqual(checkSchemaKeys('x10', { mixData: [['destCh', 'weight']], logicalSw: [['func', 'def', 'andsw']] }), []);
        assert.deepEqual(codes(checkSchemaKeys('x10', { mixData: [['destCh', 'gvar']] })), ['SCHEMA_KEY']);
        assert.deepEqual(codes(checkSchemaKeys('x10', { customSwitches: [] })), ['SCHEMA_KEY']);
        assert.deepEqual(codes(checkSchemaKeys('pocket', { cfsGroupOn: [] })), ['SCHEMA_KEY']);
        assert.deepEqual(checkSchemaKeys('gx12', { customSwitches: [], cfsGroupOn: [] }), []);
        assert.deepEqual(codes(checkSchemaKeys('x9d', { header: [['name']] })), ['SCHEMA_KEY']);
    });
});

// --- reserved channels and failure cases ---------------------------------------------------------------
describe('preset models: reserved channels and invalid input', () => {
    test('Servo Wizard channels are never used, the core stays on CH5-7', () => {
        const result = gen('horus', 'flightNav', { reservedChannels: [8, 9, 1, 2] });
        assert.deepEqual(result.channels.map((c) => c.channel), [5, 6, 7, 10]);
        const used = parseModel(result.yaml).mixData.map((m) => m.destCh + 1);
        assert.ok(!used.includes(8) && !used.includes(9), 'CH8/CH9 untouched');
        assert.ok(result.modeRanges.every((r) => r.channel !== 8 && r.channel !== 9));
    });

    test('too few free channels: error, no YAML, no ranges', () => {
        const result = gen('gx12', 'flightNav', { reservedChannels: [8, 9, 10, 11, 12, 13, 14, 15] });
        assert.ok(codes(result.findings).includes('NO_FREE_CHANNEL'));
        assert.equal(result.yaml, null);
        assert.deepEqual(result.modeRanges, []);
    });

    test('a reserved core channel is an error', () => {
        const result = gen('horus', 'maidenTuning', { reservedChannels: [7] });
        assert.deepEqual(codes(result.findings), ['CORE_CHANNEL_RESERVED']);
        assert.equal(result.yaml, null);
    });

    test('CH13 and up: allowed, but only ELRS Full Res 16ch sends them', () => {
        const result = gen('horus', 'flightNav', { reservedChannels: [8, 9, 10, 11, 12] });
        assert.deepEqual(result.channels.map((c) => c.channel), [5, 6, 7, 13]);
        assert.ok(codes(result.findings).includes('ELRS_FULL_RES_16'));
        assert.ok(result.yaml);
    });

    test('unknown board, transmitter without presets, unknown preset, bad rcmap', () => {
        const unknown = generatePresetModel({ template: { ...TEMPLATES.horus, edgetxBoard: 'x9d' }, preset: 'flightNav' });
        assert.deepEqual(codes(unknown.findings), ['UNKNOWN_BOARD']);
        assert.equal(unknown.yaml, null);
        const noPreset = generatePresetModel({ template: { ...TEMPLATES.horus, id: 'tx12' }, preset: 'flightNav' });
        assert.deepEqual(codes(noPreset.findings), ['NO_PRESET_SUPPORT']);
        assert.deepEqual(codes(gen('horus', 'racing').findings), ['UNKNOWN_PRESET']);
        assert.deepEqual(codes(gen('horus', 'flightNav', { rcmap: 'AETX' }).findings), ['BAD_RCMAP']);
        assert.deepEqual(codes(generatePresetModel({ template: null, preset: 'flightNav' }).findings), ['UNKNOWN_BOARD']);
    });

    test('a level too close to its range edge is refused', () => {
        // MODE edges moved: 1450 instead of 1500 -> level -15 (1423 / 1425 / 1428 us) is 22-27 us from it.
        const defs = { horus: { ...PRESET_DEFS.horus, flightNav: PRESET_DEFS.horus.flightNav.map((c) => (
            c.role === 'MODE' ? { ...c, edges: [900, 1150, 1350, 1450, 1650, 1875, 2100] } : c)) } };
        const result = generatePresetModel({ template: TEMPLATES.horus, preset: 'flightNav', definitions: defs });
        const margin = result.findings.filter((f) => f.code === 'MARGIN');
        assert.equal(margin.length, 3, 'one per ELRS mode');
        assert.equal(result.yaml, null);
        // direct check: hand values 1425 (hybrid) -> 25 us, 1428 (wide) -> 22 us, 1423 (full) -> 27 us
        assert.deepEqual(checkLevelMargins(6, [-100, -44, -15, 15, 44, 100], [900, 1150, 1350, 1450, 1650, 1875, 2100])
            .map((p) => [p.level, p.mode, p.us, p.margin]), [[2, 'hybrid', 1425, 25], [2, 'wide', 1428, 22], [2, 'fullRes', 1423, 27]]);
        // a value outside its own range
        assert.deepEqual(checkLevelMargins(6, [-100, 100], [900, 2050, 2100]).map((p) => [p.level, p.mode, p.margin]),
            [[1, 'hybrid', null], [1, 'wide', null], [1, 'fullRes', null]]);
        assert.deepEqual(checkLevelMargins(6, [-100, -44, -15, 15, 44, 100], [900, 1150, 1350, 1500, 1650, 1875, 2100]), []);
        assert.deepEqual(checkLevelMargins(12, [-100, -44, -15, 15, 44, 100], [900, 1150, 1350, 1500, 1650, 1875, 2100]), [],
            'CH12 (16 positions in Hybrid): 1400 / 1600 us keep exactly 50 us');
    });

    test('RTH must be the top line of the mode channel', () => {
        const defs = { horus: { ...PRESET_DEFS.horus, flightNav: PRESET_DEFS.horus.flightNav.map((c) => (
            c.role === 'MODE' ? { ...c, lines: [c.lines[5], ...c.lines.slice(0, 5)] } : c)) } };
        const result = generatePresetModel({ template: TEMPLATES.horus, preset: 'flightNav', definitions: defs });
        assert.ok(codes(result.findings).includes('RTH_PRIORITY'));
        assert.equal(result.yaml, null);
    });

    test('definition guards: ARM not alone on CH5, more than 6 levels', () => {
        const noArm = { pocket: { ...PRESET_DEFS.pocket, flightNav: PRESET_DEFS.pocket.flightNav.map((c) => (
            c.role === 'ARM' ? { ...c, direct: 'SD' } : c)) } };
        assert.ok(codes(generatePresetModel({ template: TEMPLATES.pocket, preset: 'flightNav', definitions: noArm }).findings).includes('CORE_ARM'));
        const seven = { pocket: { ...PRESET_DEFS.pocket, flightNav: PRESET_DEFS.pocket.flightNav.map((c) => (
            c.role === 'MODE' ? { ...c, levels: [...c.levels, ...c.levels.slice(0, 3)] } : c)) } };
        const result = generatePresetModel({ template: TEMPLATES.pocket, preset: 'flightNav', definitions: seven });
        assert.ok(codes(result.findings).includes('TOO_MANY_LEVELS'));
        assert.equal(result.yaml, null);
    });

    test('an unverified switch is refused', () => {
        const defs = { horus: { ...PRESET_DEFS.horus, flightNav: PRESET_DEFS.horus.flightNav.map((c) => (
            c.role === 'FUNC' ? { ...c, lines: [...c.lines.slice(0, 4), { when: [['6POS', 0]], level: 3, rth: false }] } : c)) } };
        const result = generatePresetModel({ template: TEMPLATES.horus, preset: 'flightNav', definitions: defs });
        assert.ok(codes(result.findings).includes('UNKNOWN_SWITCH'));
        assert.equal(result.yaml, null);
    });
});

// --- voice --------------------------------------------------------------------------------------------------
// Files of the EdgeTX standard sound pack (edgetx-sdcard-sounds v2.12.3 voices/en-US.csv lines
// 303 manmod, 304 acrmod, 305 angmod, 307 lncmod, 310 navcrs, 313 navpos, 314 navrth, 315 navwp, 338-340 osd1-3).
const PACK_EN = ['manmod', 'acrmod', 'angmod', 'lncmod', 'navcrs', 'navpos', 'navrth', 'navwp', 'osd1', 'osd2', 'osd3'];

describe('preset models: voice', () => {
    test('one announcement per flight mode, only files of the standard pack', () => {
        const result = gen('horus', 'flightNav', { voice: true });
        const model = parseModel(result.yaml);
        const files = Object.values(model.customFn).map((f) => f.def);
        assert.deepEqual(files.map((d) => d.split(',')[0]).sort(),
            ['acrmod', 'angmod', 'lncmod', 'manmod', 'navcrs', 'navpos', 'navrth', 'navwp', 'osd1', 'osd2']);
        files.forEach((d) => {
            assert.ok(PACK_EN.includes(d.split(',')[0]));
            assert.match(d, /^[a-z0-9]{1,8},1,!1x$/, 'enabled, once, not at power-up');
        });
        Object.values(model.customFn).forEach((f) => assert.equal(f.func, 'PLAY_TRACK'));
        assert.ok(codes(result.findings).includes('VOICE_EN_PACK'));
        assert.match(result.findings.find((f) => f.code === 'VOICE_NO_FILE').text, /MULTI FUNCTION/);
    });

    test('the announcement follows the channel value; CH6 is silent while RTH is on', () => {
        const result = gen('horus', 'flightNav', { voice: true });
        const model = parseModel(result.yaml);
        const play = (state) => playing(model, simulate(model, { SB: 1, SC: 1, SD: 1, SE: 1, ...state }, TEMPLATES.horus));
        assert.deepEqual(play({ SA: 2 }), ['manmod']);
        assert.deepEqual(play({ SA: 1 }), ['acrmod']);
        assert.deepEqual(play({ SA: 0 }), ['angmod']);
        assert.deepEqual(play({ SA: 0, SB: 0 }), ['navcrs']);
        assert.deepEqual(play({ SA: 1, SD: 0, SB: 0 }), ['navpos']);
        assert.deepEqual(play({ SA: 1, SB: 2 }), ['navwp']);
        assert.deepEqual(play({ SA: 2, SD: 2 }), ['navrth']);
        assert.deepEqual(play({ SA: 1, SE: 0, SC: 0, SH: 2 }), ['acrmod', 'lncmod', 'osd1']);
        assert.deepEqual(play({ SA: 1, SC: 2, SH: 2 }), ['acrmod', 'osd2']);
    });

    test('without voice: no special functions; GX12 reports the modes without a sound file', () => {
        const plain = parseModel(gen('gx12', 'flightNav').yaml);
        assert.ok(!('customFn' in plain));
        assert.equal(Object.keys(plain.logicalSw).length, 1, 'only the SH+SG AND');
        const voiced = gen('gx12', 'flightNav', { voice: true });
        assert.match(voiced.findings.find((f) => f.code === 'VOICE_NO_FILE').text, /^No announcement for MULTI FUNCTION, MISSION CHANGE:/);
        const model = parseModel(voiced.yaml);
        assert.deepEqual(playing(model, simulate(model, { SB: 1, SC: 1, SE: 2, GR1: 2 }, TEMPLATES.gx12)), ['navrth', 'osd3']);
    });
});

// --- panel export -----------------------------------------------------------------------------------------
describe('presetExport (radioWizardPanel.js)', () => {
    test('feeds planApply unchanged and carries the craft name', () => {
        const view = presetExport({ transmitter: 'horus', preset: 'flightNav', rcMap: [0, 1, 3, 2], modelName: ' Ka 8b ', reservedChannels: [8] });
        assert.equal(view.ok, true);
        assert.equal(view.stage, 'mission');
        assert.equal(view.modelName, 'Ka 8b');
        assert.equal(view.rcmap, 'AETR');
        assert.deepEqual(view.fcRanges, toFcModeRanges(gen('horus', 'flightNav', { reservedChannels: [8] }).modeRanges));
        assert.ok(view.fcRanges.every((r) => r.auxChannelIndex !== 3), 'CH8 reserved');
        const ids = [...new Set(view.fcRanges.map((r) => r.id))];
        const plan = planApply({ view, knownIds: ids, auxChannelCount: 12, slotCount: 40 });
        assert.equal(plan.ok, true);
        assert.equal(plan.ranges.length, 11);
        const bad = presetExport({ transmitter: 'horus', preset: 'flightNav', reservedChannels: [6] });
        assert.equal(bad.ok, false);
        assert.equal(bad.yaml, null);
        assert.equal(planApply({ view: bad, knownIds: ids, auxChannelCount: 12 }).ok, false);
    });
});
