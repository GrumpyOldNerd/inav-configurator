#!/usr/bin/env node
/**
 * Servo wizard: differential thrust as logic operation 65, OVERRIDE_DIFF_THRUST (operand A =
 * percent, clamped 0..100, value 1 while it runs): the slider's fixed value, or an RC channel
 * whose 1000..2000 us are 0..100 %. Older firmware computes an unknown operation as false
 * (logic_condition.c, default), which the probe tells apart from the 1 of the new one.
 * The numbers of the other operations and the operands are written out from logic_condition.h.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../js/servoWizardGenerator.js';
import * as S from '../js/servoWizardSession.js';
import { lcOwners, applyWizardLcOwners } from '../js/servoWizardLcOwners.js';
import { fcKey } from '../js/fcIdentity.js';
import { LOGIC_OPERATORS } from '../js/logicConditionOperators.js';

const { normalizeBuild, generate, planLogicConditions, radioChannelPlan, skipElements } = G;

const OP = { SUB: 15, DIV: 17, NOT: 12, DIFF: G.LC.OP_OVERRIDE_DIFF_THRUST };
const E = { enabled: 0, activatorId: -1, operation: 0, operandAType: 0, operandAValue: 0, operandBType: 0, operandBValue: 0, flags: 0 };
const empty = (n = 64) => Array.from({ length: n }, () => ({ ...E }));
const lc = (operation, aType, aValue, bValue = 0, activatorId = -1) => ({ ...E, enabled: 1, activatorId, operation, operandAType: aType, operandAValue: aValue, operandBValue: bValue });

// diffThrustOp: percent of the slider when the firmware knows the operation (planFinal), else null
const TWIN = { tail: 'conventional', drive: 'twin', ailerons: 1, flaps: 0, diffThrust: 30 };
const FIXED = { ...TWIN, diffThrustOp: 30 };
const ADJUST = { ...TWIN, diffThrustAdjust: true };
const CHANNEL = { ...ADJUST, diffThrustOp: 30 };

const codes = (g) => g.problems.map((p) => `${p.code}:${p.severity}`);
const pick = (c) => [c.index, c.activatorId, c.operation, c.operandAType, c.operandAValue, c.operandBType, c.operandBValue];
const plain = ({ index, role, ...c }) => c;
const apply = (fc, plan) => { [...plan.conditions, ...plan.clears].forEach((c) => { fc[c.index] = plain(c); }); return fc; };
const previous = (plan) => ({ lc: plan.all, roles: plan.roles });
// fc after a first run of build
const ran = (build, fc = empty()) => {
    const first = planLogicConditions(build, fc, null);
    assert.deepEqual(first.problems, []);
    return { first, fc: apply(fc, first) };
};
const overrides = (fc) => fc.flatMap((c, i) => (c.enabled && c.operation === OP.DIFF ? [i] : []));

describe('build', () => {
    test('only with two wing motors; gets its own RC channel from CH8 on', () => {
        assert.equal(normalizeBuild({ drive: 'nose', diffThrustAdjust: true }).diffThrustAdjust, false);
        assert.equal(normalizeBuild(TWIN).diffThrustAdjust, false);
        assert.deepEqual(normalizeBuild(ADJUST).channels, { diffThrust: 8 });
        assert.deepEqual(normalizeBuild(TWIN).channels, {});
    });

    test('the channel is never shared with another function or a mode: errors, other functions keep their warnings', () => {
        const shared = generate({ ...ADJUST, gear: true, channels: { diffThrust: 9, gear: 9 } });
        assert.ok(codes(shared).includes('CHANNEL_SHARED:error'));
        const free = generate({ ...ADJUST, free: [{ name: 'Light', channel: 8 }], channels: { diffThrust: 8 } });
        assert.ok(codes(free).includes('CHANNEL_SHARED:error'));
        const mode = generate(ADJUST, { modeRanges: [{ channel: 8, permanentId: 27, name: 'FLAPERON' }] });
        assert.ok(codes(mode).includes('CHANNEL_USED_BY_MODE:error'));
        const other = generate({ ...TWIN, gear: true, spoilers: 'center', channels: { gear: 9, spoiler: 9 } }, { modeRanges: [{ channel: 9, permanentId: 27, name: 'FLAPERON' }] });
        assert.ok(codes(other).includes('CHANNEL_SHARED:warning'));
        assert.ok(codes(other).includes('CHANNEL_USED_BY_MODE:warning'));
    });

    test('the radio wizard gets it as a proportional channel with its name', () => {
        const plan = radioChannelPlan(ADJUST);
        assert.deepEqual(plan.find((c) => c.function === 'diffThrust'), { channel: 8, function: 'diffThrust', control: 'proportional', high: 'more' });
        assert.ok(skipElements(generate(ADJUST), []).functions.includes('diffThrust'));
    });
});

describe('logic conditions', () => {
    test('fixed value: one condition, always on', () => {
        const plan = planLogicConditions(FIXED, empty(), null);
        assert.deepEqual(plan.problems, []);
        assert.deepEqual(plan.conditions.map(pick), [[0, -1, OP.DIFF, 0, 30, 0, 0]]);
        assert.deepEqual(plan.conditions.map((c) => [c.enabled, c.flags]), [[1, 0]]);
    });

    test('RC channel: minus 1000, divided by 10, into the operation, in ascending slots around a taken one', () => {
        const fc = empty();
        fc[1] = lc(1, 0, 5);
        const plan = planLogicConditions(CHANNEL, fc, null);
        assert.deepEqual(plan.problems, []);
        assert.deepEqual(plan.conditions.map(pick), [
            [0, -1, 15, 1, 8, 0, 1000],
            [2, -1, 17, 4, 0, 0, 10],
            [3, -1, OP.DIFF, 4, 2, 0, 0],
        ]);
    });

    test('1000 us = 0 %, 1500 = 50 %, 2000 = 100 %, beyond that clamped by the operation', () => {
        const [a, b, c] = planLogicConditions(CHANNEL, empty(), null).conditions;
        const percent = (us) => {
            const v = { [a.index]: us - a.operandBValue };
            v[b.index] = Math.trunc(v[b.operandAValue] / b.operandBValue);
            return Math.min(100, Math.max(0, v[c.operandAValue])) + 0;
        };
        assert.deepEqual([988, 1000, 1009, 1010, 1500, 2000, 2012].map(percent), [0, 0, 0, 1, 50, 100, 100]);
    });

    test('0 % without the channel: no operation; with it the channel gives the value', () => {
        assert.deepEqual(planLogicConditions({ ...FIXED, diffThrustOp: 0 }, empty(), null).conditions, []);
        assert.equal(planLogicConditions({ ...CHANNEL, diffThrustOp: 0 }, empty(), null).conditions.length, 3);
    });

    test('firmware without the operation (or not known): nothing written, whatever the build says', () => {
        for (const build of [TWIN, ADJUST, { ...FIXED, diffThrustOp: null }, { ...CHANNEL, diffThrustOp: null }]) {
            const plan = planLogicConditions(build, empty(), null);
            assert.deepEqual([plan.conditions, plan.all, plan.clears, plan.problems], [[], [], [], []]);
        }
    });

    test('one motor: no operation; a yaw weight above 1 is 100 %', () => {
        assert.deepEqual(planLogicConditions({ ...FIXED, drive: 'nose' }, empty(), null).conditions, []);
        assert.deepEqual(planLogicConditions({ ...FIXED, diffThrustOp: 150 }, empty(), null).conditions.map(pick), [[0, -1, OP.DIFF, 0, 100, 0, 0]]);
    });

    test('next to camber and butterfly: after their slots, never on the failsafe gate', () => {
        const FLAPS = { ...TWIN, flaps: 1, camberFlaps: true, butterfly: true };
        const without = planLogicConditions(FLAPS, empty(), null);
        for (const [op, count] of [[{ diffThrustOp: 30 }, 1], [{ diffThrustOp: 30, diffThrustAdjust: true }, 3]]) {
            // the same channels for camber and butterfly with and without the adjustment
            const channels = { ...normalizeBuild(FLAPS).channels, diffThrust: 12 };
            const plan = planLogicConditions({ ...FLAPS, ...op, channels }, empty(), null);
            assert.deepEqual(plan.conditions.slice(0, -count), without.conditions);
            assert.deepEqual(plan.ruleConditions, without.ruleConditions);
            assert.ok(plan.conditions.slice(-count).every((c) => c.activatorId === -1));
            assert.ok(Math.max(...without.conditions.map((c) => c.index)) < plan.conditions.at(-count).index);
        }
    });
});

describe('together with the spoilers\' failsafe conditions', () => {
    const ALL = { ...CHANNEL, flaps: 1, camberFlaps: false, butterfly: true, spoilers: 'wing', channels: { butterfly: 9, spoiler: 10, diffThrust: 11 } };

    test('role, gate, the spoilers\' two, then the thrust; each belongs to its owner', () => {
        const { first, fc } = ran(ALL);
        assert.deepEqual([...first.conditions].sort((a, b) => a.index - b.index).map(pick), [
            [0, 1, 2, 1, 9, 0, 1666],            // butterfly
            [1, -1, OP.NOT, 2, 24, 0, 0],        // failsafe gate
            [2, -1, 1, 2, 24, 0, 1],             // in failsafe
            [3, 2, 38, 0, 10, 0, 1000],          // the spoiler channel at 1000 us
            [4, -1, OP.SUB, 1, 11, 0, 1000],
            [5, -1, OP.DIV, 4, 4, 0, 10],
            [6, -1, OP.DIFF, 4, 5, 0, 0],
        ]);
        const owners = lcOwners({ lc: first.all, lcRoles: first.roles, lcRules: first.ruleConditions }, (i) => fc[i]);
        assert.deepEqual([2, 3, 4, 5, 6].map((i) => owners.get(i).kind), ['spoilerFailsafe', 'spoilerFailsafe', 'diffThrust', 'diffThrust', 'diffThrust']);
        assert.deepEqual([first.overrides, first.spoilerOverrides, first.readers, first.diffThrustOther], [[], [], [], []]);
    });

    test('next run the same; one of the two dropped: only its slots are cleared', () => {
        const { first, fc } = ran(ALL);
        const again = planLogicConditions(ALL, fc, previous(first));
        assert.deepEqual([again.clears, again.all.map(pick)], [[], first.all.map(pick)]);
        const cleared = (change) => {
            const p = planLogicConditions({ ...ALL, ...change }, fc, previous(first));
            return [p.problems, p.clears.map((c) => c.index)];
        };
        assert.deepEqual(cleared({ spoilers: 'none' }), [[], [2, 3]]);
        assert.deepEqual(cleared({ diffThrustOp: 0, diffThrustAdjust: false }), [[], [4, 5, 6]]);
    });

    test('one slot too few: refused with both numbers', () => {
        const fc = empty().map((c, i) => (i < 6 ? c : lc(1, 0, i, 1)));
        assert.deepEqual(planLogicConditions(ALL, fc, null).problems.map((p) => [p.code, p.needed, p.free]), [['NO_FREE_LOGIC_CONDITIONS', 7, 6]]);
    });
});

describe('over several runs', () => {
    test('nothing changed: recognised, the same slots and conditions, nothing cleared', () => {
        for (const build of [FIXED, CHANNEL]) {
            const { first, fc } = ran(build);
            const again = planLogicConditions(build, fc, previous(first));
            assert.deepEqual([again.clears, again.problems], [[], []]);
            assert.deepEqual(again.conditions, first.conditions);
            assert.deepEqual(again.all, first.all);
            assert.deepEqual(again.diffThrustOther, []);
        }
    });

    test('latched since (flags): written again without', () => {
        const { first, fc } = ran(FIXED);
        fc[0].flags = 1;
        assert.deepEqual(planLogicConditions(FIXED, fc, previous(first)).conditions.map((c) => [c.index, c.flags]), [[0, 0]]);
    });

    test('it stays in its slots when lower ones have become free since', () => {
        const fc = empty();
        fc[0] = lc(1, 0, 5);
        const { first } = ran(CHANNEL, fc);
        fc[0] = { ...E };
        const again = planLogicConditions(CHANNEL, fc, previous(first));
        assert.deepEqual([again.conditions.map((c) => c.index), again.clears], [[1, 2, 3], []]);
    });

    test('another value or channel: the same slots', () => {
        const fixed = ran(FIXED);
        const value = planLogicConditions({ ...FIXED, diffThrustOp: 45 }, fixed.fc, previous(fixed.first));
        assert.deepEqual([value.conditions.map(pick), value.clears], [[[0, -1, OP.DIFF, 0, 45, 0, 0]], []]);
        const channel = ran(CHANNEL);
        const other = planLogicConditions({ ...CHANNEL, channels: { diffThrust: 11 } }, channel.fc, previous(channel.first));
        assert.deepEqual([other.conditions.map(pick), other.clears], [[[0, -1, 15, 1, 11, 0, 1000], [1, -1, 17, 4, 0, 0, 10], [2, -1, OP.DIFF, 4, 1, 0, 0]], []]);
    });

    test('fixed <-> channel: exactly one operation on the FC, slots reused, the rest cleared', () => {
        const fc = empty();
        fc[1] = lc(1, 0, 5); // the user's
        let run = ran(FIXED, fc).first;
        assert.deepEqual(overrides(fc), [0]);
        run = planLogicConditions(CHANNEL, fc, previous(run));
        apply(fc, run);
        assert.deepEqual(fc.map((c, i) => (c.enabled ? i : -1)).filter((i) => i >= 0), [0, 1, 2, 3]);
        assert.deepEqual(overrides(fc), [3]);
        run = planLogicConditions(FIXED, fc, previous(run));
        assert.deepEqual(run.clears.map((c) => c.index), [2, 3]);
        apply(fc, run);
        assert.deepEqual(overrides(fc), [0]);
        assert.deepEqual(fc.map((c) => c.enabled).filter(Boolean).length, 2);
        assert.deepEqual(fc[1], lc(1, 0, 5));
    });

    test('0 % or older firmware meanwhile: the wizard\'s operation goes; above 0 it comes back', () => {
        for (const off of [{ ...FIXED, diffThrustOp: 0 }, TWIN]) {
            const { first, fc } = ran(FIXED);
            const none = planLogicConditions(off, fc, previous(first));
            assert.deepEqual([none.conditions, none.clears.map((c) => c.index)], [[], [0]]);
            apply(fc, none);
            assert.deepEqual(fc, empty());
            assert.deepEqual(planLogicConditions(FIXED, fc, previous(none)).conditions.map(pick), [[0, -1, OP.DIFF, 0, 30, 0, 0]]);
        }
    });

    test('a user condition that reads the percent: a repeat run keeps the slots', () => {
        const { first, fc } = ran(CHANNEL);
        fc[20] = { ...lc(2, 4, 1, 50) };
        const again = planLogicConditions(CHANNEL, fc, previous(first));
        assert.deepEqual([again.conditions, again.clears], [first.conditions, []]);
    });

    test('a former wizard slot something refers to never gets another part of it (the operation is always true)', () => {
        const { first, fc } = ran(CHANNEL);
        fc[20] = lc(1, 0, 5, 5, 0); // the user's, activated by the wizard's slot 0
        const fixed = planLogicConditions(FIXED, fc, previous(first), [{ target: 3, input: 0, rate: 100, speed: 0, condition: 1 }]);
        assert.deepEqual(fixed.conditions.map((c) => c.index), [2]);
        assert.deepEqual(fixed.clears.map((c) => c.index), [0, 1]);
        // nor an empty slot something refers to on the first run
        const user = empty();
        user[20] = lc(1, 0, 5, 5, 0);
        assert.deepEqual(planLogicConditions(FIXED, user, null).conditions.map((c) => c.index), [1]);
    });

    test('changed by hand since: left alone, new slots, and told', () => {
        const { first, fc } = ran(FIXED);
        fc[0].operandAValue = 77;
        const again = planLogicConditions(FIXED, fc, previous(first));
        assert.deepEqual([again.conditions.map((c) => c.index), again.clears], [[1], []]);
        assert.deepEqual(again.diffThrustOther, [0], 'told, though the wizard\'s runs later and wins');
    });

    test('another operation on the FC: the wizard\'s goes above it, so its value wins', () => {
        const fc = empty(16);
        fc[4] = lc(OP.DIFF, 0, 77);
        fc[9] = lc(OP.DIFF, 0, 78, 0, 3); // switched: may be on
        fc[12] = { ...lc(OP.DIFF, 0, 20), enabled: 0 }; // does nothing
        const at = (build, on = fc, prev = null) => { const p = planLogicConditions(build, on, prev); return [p.conditions.map((c) => c.index), p.diffThrustOther]; };
        // the slider was moved: told that others are there, switched ones too
        assert.deepEqual(at(FIXED), [[10], [4, 9]]);
        // only the operation has to stand above; its parts take the lowest slots, in order
        assert.deepEqual(at(CHANNEL), [[0, 1, 10], [4, 9]]);
        // no free slot above
        const top = fc.map((c, i) => (i > 9 ? lc(1, 0, i, 1) : c));
        assert.deepEqual(at(FIXED, top), [[0], [4, 9]]);
        assert.deepEqual(at(CHANNEL, top), [[0, 1, 2], [4, 9]]);
        // no operation of the wizard's own (0 %): every other one counts
        assert.deepEqual(at({ ...FIXED, diffThrustOp: 0 }), [[], [4, 9]]);
    });

    test('slider not touched next to another operation: no fixed value of the wizard\'s; with the tick its channel form', () => {
        const UNTOUCHED = { ...FIXED, diffThrust: null };
        const user = lc(OP.DIFF, 0, 77);
        const fc = empty(16);
        fc[4] = { ...user };
        const at = (build, on, prev = null) => {
            const p = planLogicConditions(build, on, prev);
            return [p.problems, p.conditions.map((c) => c.index), p.clears.map((c) => c.index), p.diffThrustOther];
        };
        assert.deepEqual(at(UNTOUCHED, fc), [[], [], [], [4]]);
        assert.deepEqual(at({ ...CHANNEL, diffThrust: null }, fc), [[], [0, 1, 5], [], [4]]);
        // nor when it has no slot for one
        const full = fc.map((c, i) => (i === 4 ? c : lc(1, 0, i, 1)));
        assert.deepEqual(at(UNTOUCHED, full), [[], [], [], [4]]);
        // a disabled one does nothing: written as without it
        const off = fc.map((c) => ({ ...c, enabled: 0 }));
        assert.deepEqual(at(UNTOUCHED, off), [[], [0], [], []]);
        // the wizard's own of the last run is not another one, but goes next to one
        const { first, fc: own } = ran(FIXED);
        assert.deepEqual(at(UNTOUCHED, own, previous(first)), [[], [0], [], []]);
        own[4] = { ...user };
        assert.deepEqual(at(UNTOUCHED, own, previous(first)), [[], [], [0], [4]]);
    });

    test('another operation added above since: the wizard\'s moves above it, unless something refers to its slots', () => {
        const { first, fc } = ran(CHANNEL);
        fc[7] = lc(OP.DIFF, 0, 77);
        const moved = planLogicConditions(CHANNEL, fc, previous(first));
        assert.deepEqual([moved.conditions.map((c) => c.index), moved.clears.map((c) => c.index), moved.diffThrustOther], [[0, 1, 8], [2], [7]]);
        fc[20] = lc(2, 4, 1, 50); // reads the percent
        const kept = planLogicConditions(CHANNEL, fc, previous(first));
        assert.deepEqual([kept.conditions.map((c) => c.index), kept.clears, kept.diffThrustOther], [[0, 1, 2], [], [7]]);
    });

    test('slots needed: one for the fixed value, three for the channel, on top of the others', () => {
        const full = (free) => empty().map((c, i) => (i < free ? c : lc(1, 0, i, 1)));
        const counts = (build, free) => planLogicConditions(build, full(free), null).problems.map((p) => [p.code, p.needed, p.free]);
        assert.deepEqual(counts(FIXED, 0), [['NO_FREE_LOGIC_CONDITIONS', 1, 0]]);
        assert.deepEqual(counts(FIXED, 1), []);
        assert.deepEqual(counts(CHANNEL, 2), [['NO_FREE_LOGIC_CONDITIONS', 3, 2]]);
        assert.deepEqual(counts(CHANNEL, 3), []);
        // butterfly alone: its role and the failsafe gate
        const BUTTERFLY = { ...TWIN, flaps: 1, camberFlaps: false, butterfly: true };
        assert.deepEqual(counts({ ...BUTTERFLY, diffThrustOp: 30 }, 2), [['NO_FREE_LOGIC_CONDITIONS', 3, 2]]);
        assert.deepEqual(counts({ ...BUTTERFLY, diffThrustOp: 30 }, 3), []);
        assert.deepEqual(counts({ ...BUTTERFLY, diffThrustOp: 30, diffThrustAdjust: true }, 4), [['NO_FREE_LOGIC_CONDITIONS', 5, 4]]);
        // a full FC with the wizard's own operation: a repeat run needs nothing more
        const { first, fc } = ran(CHANNEL, full(3));
        assert.deepEqual(planLogicConditions(CHANNEL, fc, previous(first)).problems, []);
    });
});

describe('the channel is not read by anything else on the FC', () => {
    const problems = (build, fc, prev = null, rules = []) => planLogicConditions(build, fc, prev, rules).problems.map(({ code, severity, channel, positions }) => [code, severity, channel, positions]);

    test('a condition that reads it, in either operand: an error with its slots, nothing planned', () => {
        const fc = empty();
        fc[3] = lc(2, 1, 8, 1700);
        fc[5] = { ...lc(3, 0, 1300, 8), operandBType: 1 };
        fc[6] = lc(2, 1, 9, 1700);                       // another channel
        fc[7] = lc(2, 0, 8, 8);                          // the number 8
        fc[8] = { ...lc(2, 1, 8, 1700), enabled: 0 };    // off
        assert.deepEqual(problems(CHANNEL, fc), [['DIFF_THRUST_CHANNEL_LOGIC', 'error', 8, [3, 5]]]);
        assert.deepEqual(planLogicConditions(CHANNEL, fc, null).conditions, []);
        assert.deepEqual(problems({ ...CHANNEL, channels: { diffThrust: 10 } }, fc), []);
        assert.deepEqual(problems(FIXED, fc), [], 'the fixed value has no channel');
        assert.deepEqual(problems({ ...CHANNEL, diffThrustOp: null }, fc), [], 'nothing is written without the operation');
    });

    test('a servo rule of the other mixer profile that reads it (RC channel 8 = input 11)', () => {
        const rule = (input, rate = 100) => [{ target: 3, input, rate, speed: 0, condition: -1 }];
        const input = G.rcChannelInput(8);
        assert.deepEqual(problems(CHANNEL, empty(), null, rule(input)), [['DIFF_THRUST_CHANNEL_RULES', 'error', 8, undefined]]);
        assert.deepEqual(problems(CHANNEL, empty(), null, rule(input + 1)), []);
        assert.deepEqual(problems(CHANNEL, empty(), null, rule(input, 0)), []);
        assert.deepEqual(problems(FIXED, empty(), null, rule(input)), []);
    });

    test('the RC channels of the adjustments: an error on its own, also if they could not be read', () => {
        const found = (build, channels) => planLogicConditions(build, empty(), null, [], undefined, channels).problems.map(({ code, severity, channel }) => [code, severity, channel]);
        assert.deepEqual(found(CHANNEL, [6, 8]), [['DIFF_THRUST_CHANNEL_ADJUSTMENTS', 'error', 8]]);
        assert.deepEqual(found(CHANNEL, [6, 9]), []);
        assert.deepEqual(found(CHANNEL, null), [['DIFF_THRUST_CHANNEL_ADJUSTMENTS_UNKNOWN', 'error', 8]]);
        for (const channels of [[8], null]) {
            assert.deepEqual(found(FIXED, channels), [], 'the fixed value has no channel');
            assert.deepEqual(found({ ...CHANNEL, diffThrustOp: null }, channels), [], 'nothing is written without the operation');
        }
    });

    test('the wizard\'s own conditions of the last run do not count, a camber switch moved onto it in the Modes tab does', () => {
        const { first, fc } = ran(CHANNEL);
        assert.deepEqual(problems(CHANNEL, fc, previous(first)), []);
        const FLAPS = { ...CHANNEL, flaps: 1, camberFlaps: true, channels: { ...normalizeBuild({ ...TWIN, flaps: 1, camberFlaps: true }).channels, diffThrust: 12 } };
        const flaps = ran(FLAPS);
        const camber = flaps.first.roles.camberSpeed;
        flaps.fc[camber].operandAValue = 12;
        assert.deepEqual(problems(FLAPS, flaps.fc, previous(flaps.first)), [['DIFF_THRUST_CHANNEL_LOGIC', 'error', 12, [camber]]]);
    });
});

describe('differentialThrustChannel', () => {
    const at = (slots) => { const fc = empty(); Object.entries(slots).forEach(([i, c]) => { fc[i] = c; }); return fc; };
    const channel = G.differentialThrustChannel;
    const chain = (patch = {}) => at({ 5: lc(OP.SUB, 1, 11, 1000), 6: lc(OP.DIV, 4, 5, 10), 9: lc(OP.DIFF, 4, 6), ...patch });

    test('the wizard\'s channel form: its RC channel', () => {
        assert.deepEqual(channel(ran(CHANNEL).fc), { channel: 8 });
        assert.deepEqual(channel(chain()), { channel: 11 });
        // enabled as the FC state gives it (true), flags not read
        assert.deepEqual(channel(chain().map(({ flags, ...c }) => ({ ...c, enabled: !!c.enabled }))), { channel: 11 });
    });

    test('none, a disabled one or the wizard\'s fixed value: null', () => {
        assert.equal(channel(empty()), null);
        assert.equal(channel([]), null);
        assert.equal(channel(undefined), null);
        assert.equal(channel(at({ 3: { ...lc(OP.DIFF, 4, 2), enabled: 0 } })), null);
        assert.equal(channel(ran(FIXED).fc), null);
    });

    test('changed by hand: { channel: null }', () => {
        const changed = {
            'another low end': { 5: lc(OP.SUB, 1, 11, 1100) },
            'another divisor': { 6: lc(OP.DIV, 4, 5, 20) },
            'another operation': { 6: lc(18, 4, 5, 10) },
            'a stick': { 5: lc(OP.SUB, 1, 4, 1000) },
            'no channel': { 5: lc(OP.SUB, 0, 1500, 1000) },
            'a link disabled': { 6: { ...lc(OP.DIV, 4, 5, 10), enabled: 0 } },
            'the link empty': { 6: E },
            'an activator on the operation': { 9: lc(OP.DIFF, 4, 6, 0, 2) },
            'an activator on a link': { 5: lc(OP.SUB, 1, 11, 1000, 2) },
            'latched': { 9: { ...lc(OP.DIFF, 4, 6), flags: 1 } },
            'straight from the channel': { 9: lc(OP.DIFF, 1, 11) },
            'a link out of range': { 9: lc(OP.DIFF, 4, 99) },
        };
        for (const [name, patch] of Object.entries(changed)) assert.deepEqual(channel(chain(patch)), { channel: null }, name);
        assert.deepEqual(channel(at({ 3: lc(OP.DIFF, 0, 40, 0, 2) })), { channel: null }, 'a fixed value on an activator');
    });

    test('several: the last one wins on the FC (evaluated in index order)', () => {
        assert.equal(channel(chain({ 20: lc(OP.DIFF, 0, 40) })), null);
        assert.deepEqual(channel(chain({ 2: lc(OP.DIFF, 0, 40) })), { channel: 11 });
    });
});

// A simulated FC: firmware with (newFw) or without the operation; status as the logic condition
// task computes it (an unknown operation is false), only while disarmed. stall: cycles the task
// misses before it runs again
function simFc({ newFw = true, armed = false, failStatus = false, slots = empty(8), stall = 0 } = {}) {
    const f = { lc: slots.map((c) => ({ ...c })), writes: [], armed, marks: [], reads: 0, slept: 0 };
    f.value = (i) => {
        const c = f.lc[i];
        if (!c.enabled) return 0;
        if (c.activatorId >= 0 && !f.value(c.activatorId)) return 0;
        if (c.operation === OP.NOT) return c.operandAType === 2 && c.operandAValue === 17 ? Number(!f.armed) : 0;
        if (c.operation === OP.DIFF) return newFw ? 1 : 0;
        return 0;
    };
    // the values of the last cycle (10 Hz)
    f.cycle = () => { f.state = f.lc.map((c, i) => f.value(i)); };
    f.cycle();
    f.io = {
        isArmed: async () => f.armed,
        write: async (list) => list.forEach(({ index, ...c }) => { f.writes.push([index, c.operation, c.activatorId, c.operandAValue]); f.lc[index] = c; }),
        status: async () => {
            f.reads++;
            if (failStatus) throw new Error('No answer');
            return f.state;
        },
        sleep: async (ms) => { f.slept += ms; if (f.slept > 100 * stall) f.cycle(); },
        mark: (probe) => { f.marks.push(probe && { ...probe, written: f.writes.length }); },
    };
    return f;
}

describe('firmware probe', () => {
    const probe = (f, rules) => S.probeDiffThrustOperation(f.io, f.lc.map((c) => ({ ...c })), rules);

    test('new firmware: true; old: false; both slots empty again, the override first', async () => {
        for (const newFw of [true, false]) {
            const f = simFc({ newFw });
            assert.equal(await probe(f), newFw);
            // the operation at 0 % active on slot 0, then NOT(FLIGHT IS_ARMED = 17) in slot 0: a cycle
            // in between computes neither, so a 1 of the NOT means the operation was computed too
            assert.deepEqual(f.writes, [[1, OP.DIFF, 0, 0], [0, 12, -1, 17], [1, 0, -1, 0], [0, 0, -1, 0]]);
            assert.deepEqual(f.lc, empty(8));
            assert.equal(f.reads, 1);
        }
    });

    test('a slow task: asked again until it has run, both answers', async () => {
        for (const newFw of [true, false]) {
            const f = simFc({ newFw, stall: 9 });
            assert.equal(await probe(f), newFw);
            assert.deepEqual([f.reads, f.slept], [10, 1000]);
        }
    });

    test('a cycle between the two writes is no answer yet', async () => {
        const between = (stall) => {
            const f = simFc({ stall });
            const write = f.io.write;
            f.io.write = async (list) => { await write(list.slice(0, 1)); f.cycle(); await write(list.slice(1)); f.io.write = write; };
            return f;
        };
        assert.equal(await probe(between(2)), true, 'the next cycle answers');
        await assert.rejects(probe(between(99)), /NO_LC_CYCLE/);
    });

    test('no answer is an error, never "no operation": the task did not run, or armed meanwhile', async () => {
        const stalled = simFc({ stall: 99 });
        await assert.rejects(probe(stalled), /NO_LC_CYCLE/);
        assert.equal(stalled.reads, 10);
        const armed = simFc();
        const write = armed.io.write;
        armed.io.write = async (list) => { await write(list); armed.armed = true; };
        await assert.rejects(probe(armed), /NO_LC_CYCLE/);
        for (const f of [stalled, armed]) assert.deepEqual([f.lc, f.marks.at(-1)], [empty(8), null], 'both slots are back');
    });

    test('free slots only, around taken ones and around what a condition or a servo rule refers to', async () => {
        const slots = empty(9);
        slots[0] = lc(1, 0, 5);
        slots[6] = { ...lc(1, 4, 2), activatorId: 1 };
        slots[7] = { ...E, activatorId: 3, operation: 1 }; // disabled: does not count
        const f = simFc({ slots });
        await probe(f, [{ target: 3, input: 0, rate: 100, speed: 0, condition: 3 }, { target: 4, input: 0, rate: 0, speed: 0, condition: 4 }]);
        assert.deepEqual([...new Set(f.writes.map((w) => w[0]))], [5, 4]);
        assert.deepEqual(f.lc, slots);
    });

    test('the slots get back what they held: a free slot may keep an activator or flags', async () => {
        const slots = empty(8);
        slots[1] = { ...E, activatorId: 5, flags: 1 };
        const f = simFc({ slots });
        await probe(f);
        assert.deepEqual(f.lc, slots);
    });

    test('an operation already on the FC and always on answers by its own value: nothing written, no free slot needed', async () => {
        for (const newFw of [true, false]) {
            const f = simFc({ newFw, slots: [lc(1, 0, 5), lc(OP.DIFF, 0, 30)] });
            assert.equal(await probe(f), newFw);
            assert.deepEqual([f.writes, f.marks], [[], []]);
        }
        // one that is switched may just be off: probed
        const f = simFc({ slots: [lc(OP.DIFF, 0, 30, 0, 3), ...empty(5)] });
        assert.equal(await probe(f), true);
        assert.equal(f.writes.length, 4);
    });

    test('a failed read still empties both slots', async () => {
        const f = simFc({ failStatus: true });
        await assert.rejects(probe(f), /No answer/);
        assert.deepEqual(f.lc, empty(8));
    });

    test('armed or without two free slots: refused, nothing written', async () => {
        const armed = simFc({ armed: true });
        await assert.rejects(probe(armed), /ARMED/);
        const full = simFc({ slots: empty(1) });
        await assert.rejects(probe(full), /NO_FREE_LOGIC_CONDITIONS/);
        assert.deepEqual([armed.writes, full.writes, armed.marks, full.marks], [[], [], [], []]);
    });

    test('recovery record before the first write, cleared only once both slots are back', async () => {
        const f = simFc();
        await probe(f);
        assert.deepEqual(f.marks, [{ slots: [0, 1], before: [E, E], written: 0 }, null]);
        assert.equal(f.writes.length, 4);
    });

    test('link lost during the probe: the record stays, the next connection empties exactly the probe\'s slots', async () => {
        for (const cutAt of [1, 2, 3]) { // after the override, after the NOT, after clearing the override
            const f = simFc();
            const write = f.io.write;
            let n = 0;
            f.io.write = async (list) => { for (const c of list) { if (n++ >= cutAt) throw new Error('lost'); await write([c]); } };
            await assert.rejects(probe(f), /lost/);
            assert.equal(f.marks.length, 1, `cut ${cutAt}: record kept`);
            const plan = S.holdRecoveryPlan({ record: { probe: f.marks[0] }, logicConditions: f.lc });
            assert.deepEqual(plan.lcWrites, [[1], [1, 0], [0]][cutAt - 1].map((index) => ({ ...E, index })), `cut ${cutAt}`);
        }
    });

    test('recovery: what a slot held comes back; a foreign condition written meanwhile is not touched', () => {
        const held = { ...E, activatorId: 3, flags: 1 };
        const left = empty(4);
        left[0] = lc(OP.NOT, 2, 17);
        assert.deepEqual(S.holdRecoveryPlan({ record: { probe: { slots: [0, 1], before: [held, held] } }, logicConditions: left }).lcWrites, [{ ...held, index: 0 }]);
        left[0] = lc(2, 1, 9, 1500);
        left[1] = lc(OP.DIFF, 0, 55, 0, 0);
        assert.deepEqual(S.holdRecoveryPlan({ record: { probe: { slots: [0, 1], before: [E, E] } }, logicConditions: left }).lcWrites, []);
        assert.deepEqual(S.holdRecoveryPlan({ record: { slot: null, servos: {} } }).lcWrites, []);
    });
});

/* ---------------- the tab: functions cut out of its source (the module needs the browser) ---------------- */

const tab = readFileSync(new URL('../tabs/servoWizard.js', import.meta.url), 'utf8');
function cut(start, end = '\n}') {
    const from = tab.indexOf(start);
    assert.ok(from >= 0, start);
    return tab.slice(from, tab.indexOf(end, from) + end.length);
}
const copy = (x) => JSON.parse(JSON.stringify(x));
const m = (yaw) => ({ throttle: 1, roll: 0, pitch: 0, yaw });

/*
 * The page on a simulated FC, on the review page with every surface identified. rules: the FC's
 * motor rules; other: those of its other mixer profile; slots: its logic conditions; record: recovery
 * record in the store; result: of the last run; adjustments: as MSPHelper reads them, null: no answer.
 */
function wizard(build, { newFw = true, rules = [m(0.3), m(-0.3)], other = [], slots = empty(), record = null, result = null, known, armed = false, stall = 0, adjustments = [] } = {}) {
    const f = simFc({ newFw, slots, armed, stall });
    const gen = generate(build);
    const s = { f, record, msp: [], log: [], probes: 0, asLoaded: copy(f.lc) };
    const W = { build: gen.build, gen, skipped: [], page: 'review', diffThrustLc: known, otherRules: [], otherMotorRules: other, lcTouched: [], lcWrites: [], motorSlots: 0,
        assignment: gen.surfaces.map((x) => ({ surface: x.id, seen: 1, measured: 1 })),
        backup: { servoConfig: [], logicConditions: copy(f.lc), servoRules: [], motorRules: rules }, session: { restore: async () => true } };
    const noop = async () => {};
    const env = { ...G, ...S, W, FIRST_SERVO: 1, FC: { MIXER_CONFIG: {}, MODE_RANGES: [{ id: 12, auxChannelIndex: 0, range: { start: 900, end: 2100 } }],
        LOGIC_CONDITIONS_STATUS: { getAll: () => f.state } },
    MSPCodes: { MSP_MODE_RANGES: 'ranges', MSP_ADJUSTMENT_RANGES: 'adjustments', MSP_SET_MODE_RANGE: 'setRange', MSP2_INAV_LOGIC_CONDITIONS_STATUS: 'status', MSP2_INAV_SET_LOGIC_CONDITIONS: 'setLc' },
    GUI: { connected_to: 'tcp', log: (x) => s.log.push(x) }, t: (k, a) => `${k}${a ? ` ${a}` : ''}`, plain: (k, a) => `${k} ${a}`, logError: () => {}, errorText: String,
    savedEntry: () => ({ build: gen.build, result }), helpIcon: (h) => (h ? `<tip ${h}>` : ''), problemText: (p) => p.code,
    recoveryRecord: () => s.record, writePerFc: (store, key, fc, value) => { s.record = value; }, store: {}, STORE_RECOVERY: 'r',
    recordedSlot: () => (s.record && Number.isInteger(s.record.slot) ? s.record.slot : null), recordedServos: () => Object.keys((s.record || {}).servos || {}),
    mspCall: async (code, data) => {
        s.msp.push(code);
        if (code === 'status') {
            s.probes++;
            s.probedHeld = !!s.held;
        }
        if (code === 'adjustments') {
            if (!adjustments) throw new Error('No answer');
            env.FC.ADJUSTMENT_RANGES = adjustments;
        }
        if (code === 'setLc') await f.io.write([data]);
    },
    logicConditionPayload: ({ role, ...c }) => c,
    loadLogicConditions: async () => { s.asLoaded = copy(f.lc); }, readLogicConditionsPlain: () => copy(s.asLoaded),
    readMotorRulesPlain: () => rules, motorRulesBefore: () => rules, readServoRulesPlain: () => [], motorPlanFor: () => ({ write: false, rules }),
    requireRunProfile: noop, readBeforeRun: noop, requirePlanned: noop, tuningKind: () => null, sharedMotors: () => [], freshTwins: () => false, motorProblems: () => [],
    fcIo: { mixerProfile: async () => 0, isArmed: async () => f.armed, readServoConfig: async () => [], writeServoConfig: noop }, ControlPose: function Pose() {},
    setTimeout: (fn, ms) => f.io.sleep(ms).then(fn), noteP: (x) => `<note ${x}>`, warningP: (x) => `<warning ${x}>`, button: () => '', abortButton: () => '', cliBlock: () => '', twinWarning: () => '',
    mixerSetLines: () => [], WIZARD_HAS_FLAPS: false, putServoRules: () => {} };
    for (const name of ['saveMixerConfig', 'writeMotorRules', 'sendServoRules', 'writeRunServoConfigs', 'setMixerConfigForBuild', 'stopWatchdog', 'startWatchdog', 'saveRun', 'showCheck', 'requireLogicConditions']) env[name] = noop;
    // the build page: its boxes but the drive as they are, the problems by their code
    Object.assign(env, { inputRow: (input) => input, options: () => '', selectRow: () => '', DRIVE_NAMES: {}, plainRule: Object, plainMotorRule: Object,
        box: (step, html) => html, errorHtml: () => '', airframeRows: () => '', optionRows: () => '', channelRows: () => '', preflightProblems: () => [],
        resultRows: (g, plan, errors) => errors.map((p) => `<error ${p.code}>`).join('') });
    // the build page's handlers by event and element, and the FC state the wizard loads on opening
    s.handlers = {};
    const view = { off: () => {}, on: (event, element, fn) => { s.handlers[`${event} ${element}`] = fn; } };
    const none = { getInactive: () => [], getServoRulesCount: () => 72 };
    // no VTOL build, no motor step
    W.vtol = {};
    Object.assign(env, { isVtol: () => false, hasMotorStep: () => false, bindVtol: () => {}, bindMotors: () => {}, endSession: noop, compensationNotes: () => '' });
    Object.assign(env, { $: () => view, userAction: (fn) => { s.action = fn(); }, writing: async (fn) => { s.held = true; await fn(); s.held = false; }, withTimeout: async () => null, mspHelper: { getSetting: () => null, logicConditionsComplete: () => true },
        MSP_TIMEOUT_MS: 1, SERVO_PROTOCOL_SBUS: [] });
    Object.assign(env.FC, { isMotorOutputEnabled: () => true, SERVO_RULES: none, MOTOR_RULES: none });
    Object.assign(env, { takeMotorMixer: () => { W.otherMotorRules = other; }, twinWarning: () => '', onAirplane: () => true, lostMotorsNote: () => '' });
    // opening the wizard again: the stored build, the motor rules on the FC
    Object.assign(W, { recovery: true });
    Object.assign(env, { fcKey: () => 'fc', resetRun: () => { W.backup = null; }, buildPageBuild: () => W.build, showView: () => {}, guarded: (fn) => fn(),
        generateForFc: (b) => generate(b), withFcWiring: (b) => b, fcWiring: () => ({}), skipServoPages: () => {} });
    const from = tab.indexOf('    without(fn) {');
    const source = [...['function lastLogic(', 'function takeFinal() {', 'function planLogic(', 'function spoilerWarnings(', 'function buildLogicWarnings(', 'function planFinal() {', 'async function writeLogicConditionSlots(', 'async function writeFinalToRam() {', 'function toggleRow(',
        'function diffThrustAdjustRow(', 'function diffThrustOpFor(', 'async function checkDiffThrust() {', 'async function probeDiffThrust() {', 'async function recoverNow(',
        'function updateRecovery(', 'function contentApply() {', 'function channelReadProblems(', 'function diffThrustRow(',
        'function driveRows(', 'function contentBuild(', 'function bindView() {', 'async function loadState() {', 'async function open('].map((x) => cut(x)),
    ...['const runGen = ', 'const runChecks = ', 'const otherMotors = ', 'const motorBuild = '].map((x) => cut(x, ';\n')),
    `const manualMode = { chain: Promise.resolve(), owners: new Set(), slot: null, offTicks: 0, set: async () => {},\n${tab.slice(from, tab.indexOf('\n    },\n', from) + 7)} };`,
    `const ACTIONS = { ${["'build-next': async () => {", "'to-control': async () => {"].map((x) => cut(x, '\n    },')).join('\n')} };`].join('\n');
    s.page = new Function(...Object.keys(env), `${source}\nreturn { ACTIONS, manualMode, planFinal, toggleRow, diffThrustAdjustRow, checkDiffThrust, probeDiffThrust, recoverNow, contentApply, contentBuild, buildLogicWarnings, loadState, open, bindView };`)(...Object.values(env));
    s.W = W;
    s.tick = async (checked) => {
        s.page.bindView();
        s.handlers['change.servoWizard [data-diff-adjust]'].call({ checked });
        await s.action;
    };
    s.toControl = () => s.page.ACTIONS['to-control']();
    return s;
}

describe('the tab: probe before the final logic conditions', () => {
    test('new firmware, fixed value: the operation with the slider\'s percent; probed once', async () => {
        const s = wizard({ ...TWIN, diffThrust: 45 });
        await s.toControl();
        assert.equal(s.W.page, 'control');
        assert.equal(s.W.diffThrustLc, true);
        assert.deepEqual(s.f.lc[0], lc(OP.DIFF, 0, 45));
        assert.deepEqual(s.f.lc.slice(1), empty(63));
        assert.deepEqual([s.W.lcTouched, s.record], [[0], null]);
        await s.toControl();
        assert.equal(s.probes, 1);
    });

    test('slider not touched: the percent of the FC\'s motor rules before the run', async () => {
        const s = wizard({ ...TWIN, diffThrust: null }, { rules: [m(0.22), m(-0.22)] });
        await s.toControl();
        assert.deepEqual(overrides(s.f.lc).map((i) => s.f.lc[i].operandAValue), [22]);
    });

    test('new firmware, channel: the three conditions', async () => {
        const s = wizard(ADJUST);
        await s.toControl();
        assert.deepEqual(s.f.lc.slice(0, 4), [lc(15, 1, 8, 1000), lc(17, 4, 0, 10), lc(OP.DIFF, 4, 1), E]);
    });

    test('old firmware: as without the feature, nothing of it stays on the FC', async () => {
        const s = wizard(TWIN, { newFw: false });
        await s.toControl();
        assert.equal(s.W.page, 'control');
        assert.deepEqual([s.f.lc, s.W.lcWrites, s.record], [empty(), [], null]);
    });

    test('not asked when nothing depends on it: one motor, 0 %, or motors without known sides', async () => {
        for (const [build, rules] of [[{ ...TWIN, drive: 'nose' }, [m(0)]], [{ ...TWIN, diffThrust: 0 }, undefined], [TWIN, [m(0), m(0), m(0)]], [TWIN, [m(0), m(0)]]]) {
            const s = wizard(build, { rules });
            await s.toControl();
            assert.deepEqual([s.probes, s.f.writes, s.W.diffThrustLc], [0, [], undefined]);
        }
    });

    test('ticked: no reload of the tab while the firmware is asked', async () => {
        const s = wizard(TWIN);
        await s.tick(true);
        assert.deepEqual([s.W.diffThrustLc, s.probedHeld, s.held], [true, true, false]);
    });

    test('the answer is of this connection: the wizard\'s load of the FC state forgets it', async () => {
        const s = wizard(TWIN);
        await s.page.checkDiffThrust();
        assert.equal(s.W.diffThrustLc, true);
        await s.page.loadState();
        assert.equal(s.W.diffThrustLc, undefined);
    });

    test('no two free slots to ask the firmware: fixed value goes on as before and says so; the channel stops', async () => {
        const full = empty().map((c, i) => (i ? lc(1, 0, i, 1) : c));
        const s = wizard(TWIN, { slots: full });
        await s.toControl();
        assert.deepEqual([s.W.page, s.W.diffThrustLc, overrides(s.f.lc)], ['control', undefined, []]);
        assert.match(s.page.contentApply(), /<warning servoWizardDiffThrustNoSlot>/);
        const a = wizard(ADJUST, { slots: full });
        await assert.rejects(a.toControl(), /servoWizardDiffThrustNoSlot/);
        assert.equal(a.W.build.diffThrustAdjust, true, 'the tick stays: slots can be freed');
    });

    test('no free slots and a switched operation of the pilot\'s: it is named, no word of the motor rules alone', async () => {
        const full = empty().map((c, i) => (i ? lc(1, 0, i, 1) : c));
        full[6] = lc(OP.DIFF, 0, 77, 0, 5);
        const html = await applyPage(TWIN, { slots: full });
        assert.match(html, /<warning servoWizardApplyDiffThrustOther 6>/);
        assert.doesNotMatch(html, /servoWizardDiffThrustNoSlot/);
    });

    test('a repeat run on a full FC knows the wizard\'s own operation', async () => {
        const { first, fc } = ran(FIXED, empty().map((c, i) => (i ? lc(1, 0, i, 1) : c)));
        const s = wizard(TWIN, { slots: fc, result: { lc: first.all, lcRoles: first.roles } });
        await s.toControl();
        // not probed, only written again
        assert.deepEqual([s.f.lc, s.f.writes], [fc, [[0, OP.DIFF, -1, 30]]]);
    });

    test('the probe keeps off a slot the other mixer profile\'s servo rules switch with', async () => {
        const s = wizard(TWIN);
        s.W.otherRules = [{ target: 3, input: 0, rate: 100, speed: 0, condition: 0 }];
        assert.equal(await s.page.probeDiffThrust(), true);
        assert.deepEqual([...new Set(s.f.writes.map((w) => w[0]))], [2, 1]);
    });

    test('the firmware gave no answer: told, a tick stays, asked again the next time', async () => {
        const s = wizard(ADJUST, { stall: 10 });
        await assert.rejects(s.toControl(), /servoWizardDiffThrustNoAnswer/);
        assert.deepEqual([s.W.diffThrustLc, s.W.build.diffThrustAdjust, s.f.lc, s.record], [undefined, true, empty(), null]);
        await s.toControl();
        assert.deepEqual([s.W.page, s.W.diffThrustLc, overrides(s.f.lc)], ['control', true, [2]]);
    });

    test('armed: refused, nothing written', async () => {
        const s = wizard(TWIN);
        s.f.armed = true;
        await assert.rejects(s.page.checkDiffThrust(), /servoWizardArmed/);
        assert.deepEqual([s.f.writes, s.W.diffThrustLc], [[], undefined]);
    });

    const applyPage = async (build, options) => {
        const s = wizard(build, options);
        await s.toControl();
        return s.page.contentApply();
    };

    test('the Apply page names another operation on the FC, not on firmware without it', async () => {
        // moved slider: the wizard's goes above it; the other one stays and is named
        const below = empty();
        below[6] = lc(OP.DIFF, 0, 77);
        const moved = wizard({ ...TWIN, diffThrust: 45 }, { slots: below });
        await moved.toControl();
        assert.deepEqual([moved.f.lc[6], moved.f.lc[7], overrides(moved.f.lc)], [below[6], lc(OP.DIFF, 0, 45), [6, 7]]);
        assert.match(moved.page.contentApply(), /<warning servoWizardApplyDiffThrustOther 6>/);
        // slider not touched: the other one alone
        const kept = wizard({ ...TWIN, diffThrust: null }, { slots: below });
        await kept.toControl();
        assert.deepEqual(kept.f.lc, below);
        const html = kept.page.contentApply();
        assert.match(html, /<warning servoWizardApplyDiffThrustOther 6>/);
        assert.doesNotMatch(html, /servoWizardApplyDiffThrustRule/);
        const slots = empty(7);
        slots[6] = lc(OP.DIFF, 0, 77);
        for (const newFw of [true, false]) {
            const html = await applyPage(TWIN, { slots, newFw });
            assert.equal(html.includes('<warning servoWizardApplyDiffThrustOther 6>'), newFw);
        }
    });

    test('the Apply page says that the firmware mixes a fixed value by its own rule, only when it does', async () => {
        const says = async (...args) => (await applyPage(...args)).includes('<note servoWizardApplyDiffThrustRule>');
        assert.equal(await says(TWIN), true);
        assert.equal(await says({ ...TWIN, diffThrust: null }), true, 'slider not touched');
        assert.equal(await says(TWIN, { newFw: false }), false);
        assert.equal(await says(ADJUST), false);
        assert.equal(await says({ ...TWIN, diffThrust: 0 }), false);
        assert.equal(await says({ ...TWIN, drive: 'nose' }, { rules: [m(0)] }), false);
    });

    test('the Apply page says that the operation steers less than the yaw weights, only when the wizard writes one', async () => {
        const says = async (...args) => (await applyPage(...args)).includes('<note servoWizardApplyDiffThrustWeaker>');
        const user = empty();
        user[6] = lc(OP.DIFF, 0, 77);
        const UNTOUCHED = { ...TWIN, diffThrust: null };
        assert.equal(await says(TWIN), true);
        assert.equal(await says(UNTOUCHED), true);
        assert.equal(await says(ADJUST), true, 'the channel form too');
        assert.equal(await says(TWIN, { slots: user }), true, 'moved slider next to another one');
        assert.equal(await says(UNTOUCHED, { slots: user }), false, 'only the other one is there');
        assert.equal(await says({ ...TWIN, diffThrust: 0 }), false);
        assert.equal(await says(TWIN, { rules: [m(0), m(0)] }), false, 'sides not known');
        assert.equal(await says(TWIN, { other: [m(0)] }), false, 'motors in the other mixer profile');
        assert.equal(await says(TWIN, { newFw: false }), false);
    });

    test('the Apply page says that firmware without the operation mixes only the plain yaw weights', async () => {
        const says = async (...args) => (await applyPage(...args)).includes('<warning servoWizardApplyDiffThrustPlain>');
        assert.equal(await says(TWIN, { newFw: false }), true);
        assert.equal(await says({ ...TWIN, diffThrust: null }, { newFw: false }), true, 'slider not touched');
        assert.equal(await says(TWIN), false);
        assert.equal(await says({ ...TWIN, diffThrust: 0 }, { newFw: false }), false);
        assert.equal(await says({ ...TWIN, drive: 'nose' }, { rules: [m(0)], newFw: false }), false);
        // known from the tick on the build page, the slider pulled to 0 afterwards
        const s = wizard({ ...TWIN, diffThrust: 0 }, { newFw: false });
        s.W.diffThrustLc = false;
        await s.toControl();
        assert.doesNotMatch(s.page.contentApply(), /servoWizardApplyDiffThrustPlain/);
    });
});

describe('the tab: the checkbox', () => {
    const OPEN = { percent: 30, locked: false };

    test('off and locked with the hint on firmware without the operation; free before it was asked', () => {
        const s = wizard(TWIN, { known: false });
        const row = s.page.diffThrustAdjustRow(s.W.build, OPEN);
        assert.match(row, /data-diff-adjust="on"\s+disabled>/);
        assert.match(row, /<note servoWizardDiffThrustAdjustNoFirmware>/);
        for (const known of [undefined, true]) {
            const free = wizard(TWIN, { known });
            const html = free.page.diffThrustAdjustRow(free.W.build, OPEN);
            assert.ok(!/disabled|<note/.test(html), html);
        }
    });

    // the build page as drawn; its errors keep Next locked (resultRows)
    const buildPage = (s) => {
        s.W.gen = generate(s.W.build);
        s.W.buildPreset = 26; // airplane with two motors
        return s.page.contentBuild({ number: 1 });
    };

    test('it stands on the build page behind the slider, only for two wing motors', () => {
        assert.match(buildPage(wizard(TWIN)), /data-field="diffThrust"[^]*data-diff-adjust="on"/);
        assert.ok(!buildPage(wizard({ ...TWIN, drive: 'nose' }, { rules: [m(0)] })).includes('data-diff-adjust'));
    });

    test('a channel something else on the FC reads: said on the build page, and "to control" stops as well', async () => {
        const slots = empty();
        slots[3] = lc(2, 1, 8, 1700);
        const s = wizard(ADJUST, { slots });
        assert.match(buildPage(s), /<error DIFF_THRUST_CHANNEL_LOGIC>/);
        await assert.rejects(s.toControl(), /DIFF_THRUST_CHANNEL_LOGIC/);
        assert.deepEqual(s.f.lc, slots);
        const rules = wizard(ADJUST);
        rules.W.otherRules = [{ target: 3, input: G.rcChannelInput(8), rate: 100, speed: 0, condition: -1 }];
        assert.match(buildPage(rules), /<error DIFF_THRUST_CHANNEL_RULES>/);
        for (const free of [wizard(ADJUST), wizard(TWIN, { slots })]) assert.ok(!buildPage(free).includes('<error'));
        // the wizard's own of the last run are no conflict
        const { first, fc } = ran(CHANNEL);
        assert.ok(!buildPage(wizard(ADJUST, { slots: fc, result: { lc: first.all, lcRoles: first.roles } })).includes('<error'));
    });

    test('too few free logic conditions: on the build page with the differential thrust counted, once the firmware is known', () => {
        const free = (n) => empty().map((c, i) => (i < n ? c : lc(1, 0, i, 1)));
        const warnings = (build, options) => { const s = wizard(build, options); return s.page.buildLogicWarnings(s.W.gen); };
        const says = (build, options) => warnings(build, options).includes('<warning NO_FREE_LOGIC_CONDITIONS>');
        const SPOILERS = { ...ADJUST, spoilers: 'wing' }; // two for the spoilers, three for the thrust
        assert.equal(says(SPOILERS, { slots: free(4), known: true }), true);
        assert.equal(says(SPOILERS, { slots: free(5), known: true }), false);
        assert.equal(says(SPOILERS, { slots: free(4) }), false, 'not asked yet');
        // a channel conflict is an error there, not a warning as well
        const slots = empty();
        slots[3] = lc(2, 1, normalizeBuild(ADJUST).channels.diffThrust, 1700);
        assert.equal(warnings(ADJUST, { slots, known: true }), '');
    });

    test('at 0 %: locked with the reason; a tick already set can still be taken off, Next stops', async () => {
        const s = wizard({ ...ADJUST, diffThrust: 0 }, { known: true });
        const on = s.page.diffThrustAdjustRow(s.W.build, { percent: 0, locked: false });
        assert.match(on, /checked>/);
        assert.match(on, /<note servoWizardDiffThrustAdjustZero>/);
        assert.match(s.page.diffThrustAdjustRow({ ...s.W.build, diffThrustAdjust: false }, { percent: 0, locked: false }), / disabled>/);
        await assert.rejects(s.page.checkDiffThrust(), /servoWizardDiffThrustAdjustZero/);
        assert.equal(s.W.build.diffThrustAdjust, true, 'the slider can still be raised');
    });

    test('no row while the sides of the motors are unknown; a stored tick goes when the wizard opens', async () => {
        for (const rules of [[m(0), m(0), m(0)], [m(0), m(0)], [m(0), m(0.3)]]) {
            const s = wizard(ADJUST, { rules });
            assert.equal(s.page.diffThrustAdjustRow(s.W.build, { percent: 0, locked: true }), '');
            await s.page.open();
            assert.deepEqual([s.W.build.diffThrustAdjust, s.W.gen.build.channels], [false, {}]);
            await s.page.checkDiffThrust();
            assert.deepEqual([s.probes, s.f.writes], [0, []]);
        }
        const known = wizard(ADJUST);
        await known.page.open();
        assert.equal(known.W.build.diffThrustAdjust, true, 'with known sides it stays');
    });

    test('a stored tick, a locked twin and something else that reads its channel: Next is not blocked', async () => {
        const slots = empty();
        slots[3] = lc(2, 1, 8, 1700);
        const s = wizard(ADJUST, { rules: [m(0), m(0)], slots });
        await s.page.open();
        const html = buildPage(s);
        assert.match(html, /<note servoWizardDiffThrustLocked>/);
        assert.ok(!html.includes('<error'), html);
        await s.page.checkDiffThrust();
    });

    test('two motors without yaw, slider at 30 % from before: no row, no operation is written, an old one goes', async () => {
        for (const old of [FIXED, CHANNEL]) {
            const { first, fc } = ran(old);
            const s = wizard(ADJUST, { rules: [m(0), m(0)], known: true, slots: fc, result: { lc: first.all, lcRoles: first.roles } });
            const html = buildPage(s);
            assert.match(html, /disabled>/);
            assert.match(html, /<note servoWizardDiffThrustLocked>/);
            assert.ok(!html.includes('data-diff-adjust'));
            // the plan alone, with the tick still set
            assert.deepEqual(s.page.planFinal().lc.conditions, []);
            await s.toControl();
            assert.deepEqual([s.W.page, s.f.lc], ['control', empty()]);
        }
    });

    // logic conditions act in both mixer profiles, the operation would steer with the other one's motors too
    describe('motors in the other mixer profile', () => {
        const other = [m(0)];

        test('no operation written or asked for, fixed or by channel, also with the firmware known', async () => {
            for (const build of [TWIN, { ...TWIN, diffThrust: null }, ADJUST]) {
                for (const known of [undefined, true]) {
                    const s = wizard(build, { other, known });
                    assert.deepEqual(s.page.planFinal().lc.conditions, []);
                    await s.toControl();
                    assert.deepEqual([s.W.page, s.probes, s.f.writes, s.f.lc], ['control', 0, [], empty()]);
                    // the build page counts no slots for it, the Apply page does not ask for free ones
                    assert.equal(s.page.buildLogicWarnings(s.W.gen), '');
                    assert.doesNotMatch(s.page.contentApply(), /DiffThrust/);
                }
            }
            // full FC: nothing to warn of
            const full = wizard(ADJUST, { other, known: true, slots: empty().map((c, i) => lc(1, 0, i, 1)) });
            assert.equal(full.page.buildLogicWarnings(full.W.gen), '');
        });

        test('no row for the tick, the slider locked with the reason', () => {
            const html = buildPage(wizard(TWIN, { other }));
            assert.match(html, /data-field="diffThrust"[^>]* disabled>/);
            assert.match(html, /<note servoWizardDiffThrustOtherProfile>/);
            assert.ok(!html.includes('data-diff-adjust'), html);
            assert.ok(buildPage(wizard(TWIN)).includes('data-diff-adjust'));
        });

        test('a stored tick goes when the wizard opens, its channel too: Next is not blocked by what reads it', async () => {
            const slots = empty();
            slots[3] = lc(2, 1, 8, 1700);
            const s = wizard(ADJUST, { other, slots });
            await s.page.open();
            assert.deepEqual([s.W.build.diffThrustAdjust, s.W.gen.build.channels], [false, {}]);
            assert.ok(!buildPage(s).includes('<error'));
        });

        test('the wizard\'s operation of an earlier run is cleared, another one stays and is named', async () => {
            for (const old of [FIXED, CHANNEL]) {
                const { first, fc } = ran(old);
                fc[20] = lc(OP.DIFF, 0, 77);
                const s = wizard(TWIN, { other, slots: fc, result: { lc: first.all, lcRoles: first.roles } });
                await s.toControl();
                const left = empty();
                left[20] = lc(OP.DIFF, 0, 77);
                assert.deepEqual(s.f.lc, left);
                const html = s.page.contentApply();
                assert.match(html, old === FIXED ? /<note servoWizardApplyLogicCleared 0>/ : /<note servoWizardApplyLogicCleared 0, 1, 2>/);
                assert.match(html, /<warning servoWizardApplyDiffThrustOther 20>/);
            }
        });
    });

    // auxChannelIndex 3 = CH8; adjustmentFunction 1 = RC rate, 0 = unused slot
    const adjustment = (range, value, change = {}) => ({ slotIndex: 0, auxChannelIndex: range, range: { start: 1700, end: 2100 }, adjustmentFunction: 1, auxSwitchChannelIndex: value, ...change });

    test('an adjustment on its channel, by its range or its value: said on the build page, and "to control" stops', async () => {
        for (const [range, value] of [[3, 0], [0, 3]]) {
            const s = wizard(ADJUST, { adjustments: [adjustment(0, 0, { adjustmentFunction: 0 }), adjustment(range, value)] });
            await s.page.loadState();
            assert.match(buildPage(s), /<error DIFF_THRUST_CHANNEL_ADJUSTMENTS>/);
            await assert.rejects(s.toControl(), /DIFF_THRUST_CHANNEL_ADJUSTMENTS$/);
            assert.deepEqual(s.f.lc, empty());
        }
    });

    test('adjustments on other channels, unused slots and the fixed value: no conflict', async () => {
        const free = [adjustment(2, 4), adjustment(3, 3, { adjustmentFunction: 0 }), adjustment(3, 3, { range: { start: 900, end: 900 } })];
        for (const [build, adjustments] of [[ADJUST, free], [TWIN, [adjustment(3, 3)]]]) {
            const s = wizard(build, { adjustments });
            await s.page.loadState();
            assert.ok(!buildPage(s).includes('<error'));
            await s.toControl();
            assert.equal(s.W.page, 'control');
        }
    });

    test('adjustments that could not be read: the channel is refused, the fixed value goes on', async () => {
        const s = wizard(ADJUST, { adjustments: null });
        s.W.adjustmentChannels = []; // of the load before
        await s.page.loadState();
        assert.match(buildPage(s), /<error DIFF_THRUST_CHANNEL_ADJUSTMENTS_UNKNOWN>/);
        await assert.rejects(s.toControl(), /DIFF_THRUST_CHANNEL_ADJUSTMENTS_UNKNOWN/);
        assert.deepEqual(s.f.lc, empty());
        const fixed = wizard(TWIN, { adjustments: null });
        await fixed.page.loadState();
        assert.ok(!buildPage(fixed).includes('<error'));
        await fixed.toControl();
        assert.deepEqual(overrides(fixed.f.lc), [0]);
    });

    test('a stored tick on firmware without the operation: taken off, Next stops once with the reason', async () => {
        const s = wizard(ADJUST, { newFw: false });
        await assert.rejects(s.page.checkDiffThrust(), /servoWizardDiffThrustAdjustNoFirmware/);
        assert.equal(s.W.build.diffThrustAdjust, false);
        await s.page.checkDiffThrust();
        await s.toControl();
        assert.deepEqual(s.f.lc, empty());
    });

    test('Next of the build page checks a tick; other rows are drawn as before', async () => {
        const old = wizard(ADJUST, { newFw: false });
        old.W.page = 'build';
        await assert.rejects(old.page.ACTIONS['build-next'](), /servoWizardDiffThrustAdjustNoFirmware/);
        assert.deepEqual([old.W.page, old.W.build.diffThrustAdjust], ['build', false]);
        const s = wizard(TWIN);
        assert.equal(s.page.toggleRow('data-field', 'gear', false, 'Gear'),
            '<div class="checkbox"><input type="checkbox" class="toggle" id="servo-wizard-data-field-gear" data-field="gear" ><label for="servo-wizard-data-field-gear"><span>Gear</span></label></div>');
    });

    test('ticking asks the firmware and leaves the slider alone; off asks nothing', async () => {
        const s = wizard(TWIN);
        await s.tick(true);
        assert.deepEqual([s.W.build.diffThrustAdjust, s.W.build.diffThrust, s.W.build.channels, s.W.diffThrustLc], [true, 30, { diffThrust: 8 }, true]);
        const off = wizard(ADJUST);
        await off.tick(false);
        assert.deepEqual([off.W.build.diffThrustAdjust, off.W.build.diffThrust, off.W.build.channels, off.probes], [false, 30, {}, 0]);
    });

    test('ticking on firmware without the operation: off again with the reason; without an answer or slots the tick stays', async () => {
        const old = wizard(TWIN, { newFw: false });
        await assert.rejects(old.tick(true), /servoWizardDiffThrustAdjustNoFirmware/);
        assert.deepEqual([old.W.build.diffThrustAdjust, old.W.diffThrustLc], [false, false]);
        const late = wizard(TWIN, { stall: 99 });
        await assert.rejects(late.tick(true), /servoWizardDiffThrustNoAnswer/);
        assert.deepEqual([late.W.build.diffThrustAdjust, late.W.diffThrustLc], [true, undefined]);
        const full = wizard(TWIN, { slots: empty(1) });
        await assert.rejects(full.tick(true), /servoWizardDiffThrustNoSlot/);
        assert.deepEqual([full.W.build.diffThrustAdjust, full.W.diffThrustLc], [true, undefined]);
    });
});

describe('leftovers of an interrupted probe', () => {
    const NOT = lc(OP.NOT, 2, 17);
    const PROBE = { slots: [0, 1], before: [E, E] };
    const left = (n = 4) => [NOT, ...empty(n - 1)];

    test('recovery without the servos still puts the probe\'s slots back', async () => {
        const s = wizard(TWIN, { slots: left(), record: { slot: null, slotBefore: null, servos: { 3: {} }, probe: PROBE } });
        await s.page.recoverNow({ servos: false });
        assert.deepEqual(s.f.lc, empty(4));
        assert.deepEqual(s.record, { slot: null, slotBefore: null, servos: { 3: {} }, probe: null });
        assert.match(s.log[0], /LC 0/);
    });

    test('a new probe after leftovers: the old slots first; a MANUAL slot in use and held servos keep their record', async () => {
        const s = wizard(TWIN, { slots: left(), record: { slot: 0, slotBefore: [0, 0, 900, 900], servos: { 3: {} }, probe: PROBE } });
        assert.equal(await s.page.probeDiffThrust(), true);
        assert.deepEqual(s.f.lc, empty(4), 'the NOT left in slot 0 is gone, nothing of the new probe stays');
        assert.ok(!s.msp.includes('setRange'), 'no mode range written');
        assert.deepEqual(s.record, { slot: 0, slotBefore: [0, 0, 900, 900], servos: { 3: {} }, probe: null });
        const clean = wizard(TWIN);
        await clean.page.probeDiffThrust();
        assert.ok(!clean.msp.includes('ranges'), 'no recovery without leftovers');
    });

    test('an EEPROM write never saves the probe\'s conditions', async () => {
        const s = wizard(TWIN, { slots: left(), record: { slot: null, slotBefore: null, servos: {}, probe: PROBE } });
        let atSave = null;
        await s.page.manualMode.without(async () => { atSave = copy(s.f.lc); });
        assert.deepEqual(atSave, empty(4));
        assert.equal(s.record, null);
    });
});

describe('the rest of the configurator', () => {
    test('Programming tab and mixer overlay know the operation; 64 stays a gap', () => {
        assert.equal(OP.DIFF, 65, 'logic_condition.h, LOGIC_CONDITION_OVERRIDE_DIFF_THRUST');
        assert.deepEqual(LOGIC_OPERATORS[OP.DIFF], { name: 'Override Differential Thrust', operandType: 'Set Flight Parameter', hasOperand: [true, false], output: 'boolean' });
        assert.equal(LOGIC_OPERATORS[64], undefined);
    });

    test('the conditions are labelled as differential thrust, only while the FC holds them', () => {
        for (const [build, count] of [[FIXED, 1], [CHANNEL, 3]]) {
            const { first, fc } = ran(build);
            const result = { lc: first.all, lcRoles: first.roles, lcRules: {} };
            const kinds = () => [...lcOwners(result, (i) => fc[i]).values()].map((o) => o.kind);
            assert.deepEqual(kinds(), Array(count).fill('diffThrust'));
            fc[count - 1].operandAValue = 99;
            assert.equal(kinds().length, count - 1, 'changed by hand: the user\'s');
        }
    });

    test('the Programming tab gets the label', () => {
        const { first, fc } = ran(FIXED);
        const FC = { CONFIG: { boardIdentifier: 'TEST', uid: [1, 2, 3] }, LOGIC_CONDITIONS: { get: () => fc.map((c) => ({
            getEnabled: () => !!c.enabled, getActivatorId: () => c.activatorId, getOperation: () => c.operation, getOperandAType: () => c.operandAType,
            getOperandAValue: () => c.operandAValue, getOperandBType: () => c.operandBType, getOperandBValue: () => c.operandBValue })) } };
        const key = fcKey(FC);
        assert.ok(key);
        let labels = null;
        applyWizardLcOwners({ setOwners: (x) => { labels = x; } }, { get: () => ({ [key]: { result: { lc: first.all, lcRoles: {} } } }) }, FC, { getMessage: (k) => k });
        assert.deepEqual([...labels], [[0, 'logicWizardOwner_diffThrust']]);
    });

    test('every new text is there in English and German', () => {
        const keys = ['logicWizardOwner_diffThrust', 'servoWizardChannel_diffThrust', 'servoWizardDiffThrustAdjust', 'servoWizardDiffThrustAdjustHelp',
            'servoWizardDiffThrustAdjustNoFirmware', 'servoWizardDiffThrustAdjustZero', 'servoWizardDiffThrustNoSlot', 'servoWizardDiffThrustNoAnswer',
            'servoWizardApplyDiffThrustOther', 'servoWizardApplyDiffThrustRule', 'servoWizardApplyDiffThrustWeaker', 'servoWizardProblem_DIFF_THRUST_CHANNEL_LOGIC', 'servoWizardProblem_DIFF_THRUST_CHANNEL_RULES'];
        for (const lang of ['en', 'de']) {
            const messages = JSON.parse(readFileSync(new URL(`../locale/${lang}/messages.json`, import.meta.url), 'utf8'));
            keys.forEach((k) => assert.ok(messages[k]?.message, `${lang} ${k}`));
        }
    });
});
