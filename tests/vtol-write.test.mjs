import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_LOGIC_CONDITION, provisionalMixer, startBuild, presetFor } from '../js/servoWizardGenerator.js';
import { VTOL_BOX, planVtolSwitch, readVtolSwitch } from '../js/vtolSwitch.js';
import { LAYOUTS } from '../js/vtolMixer.js';
import { generateBuild, tiltRear, tiltConfig, isTiltOrdered, limitTilt, tiltStart, vtolMixers, vtolProfiles, vtolChecks } from '../js/vtolBuild.js';
import dialogEntries from '../js/defaults_dialog_entries.js';
import { FIXED_WING_TUNING, fixedWingKind } from '../js/fixedWingTuning.js';
import { poseTargets } from '../js/servoWizardSession.js';
import { loadMixerModel } from './helpers/mixerModel.mjs';
import { writeProvisionalVtol, writeFinalVtol, restoreVtol, reorderVtolMotors, vtolSwitchProblems, mixerIo } from '../js/vtolWrite.js';

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const RANGES = 40;
const emptyRange = () => ({ id: 0, auxChannelIndex: 0, range: { start: 900, end: 900 } });
const range = (id, aux, start, end) => ({ id, auxChannelIndex: aux, range: { start, end } });
const motor = (throttle = 0, roll = 0, pitch = 0, yaw = 0) => ({ throttle, roll, pitch, yaw });
const isUsed = (r) => r.range.start < r.range.end;

// Control profile as the first-start dialog leaves it for a fixed wing; the FC answers float32
const dialogControl = () => ({ tpa_on_yaw: 0, tpa_rate: 80, dterm_lpf_hz: 10, d_boost_min: 1, d_boost_max: 1, pitch_rate: 9, yaw_rate: 3,
    fw_p_yaw: 50, fw_turn_assist_pitch_gain: Math.fround(0.4) });

/*
 * The FC: writes go to RAM and, for mixer and control profile, into the active one. Selecting
 * another profile saves and loads the EEPROM; armed it is refused, with an answer. controller: board with the auto transition.
 */
class Fc {
    constructor(change = () => {}, { controller = true } = {}) {
        const settings = () => ({ platform_type: 0, model_preview_type: 3, has_flaps: 1, motor_direction_inverted: 1, motorstop_on_low: 0,
            mixer_control_profile_linking: 0, tailsitter_orientation_offset: 0, mixer_automated_switch: 1, mixer_switch_trans_timer: 0,
            transition_pid_mmix_multiplier_roll: 700, transition_pid_mmix_multiplier_pitch: 800, transition_pid_mmix_multiplier_yaw: 900,
            ...(controller ? { mixer_vtol_transition_dynamic_mixer: 1, mixer_vtol_manualswitch_autotransition_controller: 1 } : {}) });
        const mixer = () => ({ settings: settings(), motors: Array.from({ length: 12 }, () => motor()), servos: [] });
        this.ram = {
            mixer: 0, control: 2, mixers: [mixer(), mixer()], controls: [0, 1, 2].map(dialogControl),
            shared: { mode_range_logic_operator: 0, gyro_main_lpf_hz: 25, dynamic_gyro_notch_min_hz: 30, nav_wp_radius: 800, ...(controller ? { vtol_autotransition_always: 0 } : {}) },
            servoConfig: Array.from({ length: 18 }, () => ({ min: 1000, max: 2000, middle: 1500, rate: 100 })),
            conditions: Array.from({ length: 64 }, () => ({ ...EMPTY_LOGIC_CONDITION })),
            ranges: Array.from({ length: RANGES }, emptyRange),
        };
        change(this.ram);
        this.rom = clone(this.ram);
        this.calls = 0;
        this.fail = () => false; // call number -> 'before' | 'after' its effect
        this.armed = false;
    }

    powerCycle() { this.ram = clone(this.rom); }

    get io() {
        const active = () => this.ram.mixers[this.ram.mixer];
        const settingsOf = (name) => [this.ram.shared, active().settings, this.ram.controls[this.ram.control]].find((s) => name in s);
        const select = (key) => (i) => {
            if (this.armed || this.ram[key] === i) return;
            this.ram[key] = i;
            this.rom = clone(this.ram);
        };
        const calls = {
            isArmed: () => this.armed,
            selectProfile: select('mixer'),
            selectControlProfile: select('control'),
            readProfiles: () => ({ mixer: this.ram.mixer, control: this.ram.control }),
            getSetting: (name) => settingsOf(name)?.[name],
            setSetting: (name, value) => { settingsOf(name)[name] = Math.fround(value); },
            readMotorRules: () => active().motors,
            writeMotorRule: ({ index, ...r }) => { active().motors[index] = r; },
            readServoRules: () => active().servos,
            writeServoRules: (rules) => { active().servos = clone(rules); },
            readServoConfig: () => this.ram.servoConfig,
            writeServoConfig: (i, { min, max, middle, rate }) => { this.ram.servoConfig[i] = { min, max, middle, rate }; },
            readConditions: () => this.ram.conditions,
            writeConditions: (list) => list.forEach(({ index, ...c }) => { this.ram.conditions[index] = c; }),
            readRanges: () => this.ram.ranges,
            writeRanges: (list) => { this.ram.ranges = Array.from({ length: RANGES }, (_, i) => clone(list[i] ?? emptyRange())); },
            save: () => { this.rom = clone(this.ram); },
        };
        return Object.fromEntries(Object.entries(calls).map(([name, fn]) => [name, async (...args) => {
            const fails = this.fail(++this.calls);
            if (fails === 'before') throw new Error(`lost at call ${this.calls} ${name}`);
            const result = clone(fn(...args));
            if (fails === 'after') throw new Error(`lost after call ${this.calls} ${name}`);
            return result;
        }]));
    }
}

// Used before: a VTOL switch, a foreign range for MIXER TRANSITION, motors with a hole, hover active
function usedFc(ram) {
    ram.mixer = 1;
    ram.mixers[0].motors[2] = motor(1, 0.5, 0, 0);
    ram.mixers[0].motors[0] = motor(1);
    ram.mixers[1].motors[1] = motor(1, -1, 0.3, -0.2);
    ram.mixers[0].servos = [{ target: 3, input: 0, rate: -70, speed: 5, condition: 4 }];
    ram.mixers[1].servos = [{ target: 4, input: 2, rate: 30, speed: 0, condition: -1 }];
    ram.controls.forEach((c, i) => { c.tpa_rate = [41, 42, 43][i]; c.fw_p_yaw = [50, 52, 53][i]; });
    ram.servoConfig[1] = { min: 900, max: 2100, middle: 1440, rate: -100 };
    const own = planVtolSwitch({ channel: 9, helper: 14, controller: true }, { conditions: ram.conditions, ranges: [], current: null, maxRanges: RANGES });
    own.conditions.forEach(({ index, role, ...c }) => { ram.conditions[index + 3] = c.activatorId >= 0 ? { ...c, activatorId: c.activatorId + 3 } : c; });
    ram.conditions[4].flags = 1; // LATCH, in a slot the new switch takes over
    ram.conditions[40] = { ...EMPTY_LOGIC_CONDITION, flags: 1, enabled: 1, operation: 2, operandAType: 1, operandAValue: 7, operandBValue: 1600 };
    [range(0, 0, 1700, 2100), ...own.ranges, range(VTOL_BOX.MIXER_TRANSITION, 5, 1200, 1500)].forEach((r, i) => { ram.ranges[i] = r; });
    assert.ok(readVtolSwitch(ram.conditions, ram.ranges), 'the fixture has a switch');
}

const SWITCH = { channel: 8, low: 1300, high: 1700 };
const RADIO = { channelCount: 16, adjustments: [], rssi: 0 };

// A finished run: every servo identified in order, the second one the wrong way round
function runOf(build) {
    const gen = generateBuild(build);
    assert.ok(gen.ok, JSON.stringify(gen.problems));
    const assignment = gen.surfaces.map((s, i) => ({ surface: s.id, measured: i === 1 ? -1 : 1 }));
    const tilt = Object.fromEntries(gen.surfaces.filter((s) => s.role === 'motorTilt')
        .map((s) => [s.id, { horizontal: 2000, middle: 1500, vertical: 1100 }]));
    const mixers = vtolMixers(gen, assignment, {}, tilt);
    const provisional = provisionalMixer(gen.servoCount).map((r) => ({ ...r, condition: -1 }));
    return { gen, mixers, provisional: vtolProfiles(gen, [provisional, provisional]), profiles: vtolProfiles(gen, mixers.map((m) => m.rules)) };
}

async function wizard(fc, run, kept = {}) {
    const keep = (b) => { kept.backup = clone(b); };
    await writeProvisionalVtol({ backup: kept.backup ?? null, profiles: run.provisional, keep }, fc.io);
    fc.powerCycle();
    return writeFinalVtol({ backup: clone(kept.backup), profiles: run.profiles, servoConfigs: run.mixers[0].servos,
        conditions: [], kind: fixedWingKind(run.gen.build.tail), vtolSwitch: SWITCH, radio: RADIO }, fc.io);
}

const plane = startBuild(null, 38);
const wing = startBuild(null, 40);

test('tilt rotor: both profiles, settings and switch as docs/VTOL.md and the concept have them', async () => {
    const fc = new Fc(usedFc);
    await wizard(fc, runOf(plane));
    assert.deepEqual(fc.rom, fc.ram, 'everything is saved');
    const { mixer, control, mixers: [airplane, hover], controls, shared, conditions, ranges, servoConfig } = fc.rom;
    assert.deepEqual([mixer, control], [0, 0]);
    assert.deepEqual(airplane.settings, { platform_type: 1, model_preview_type: 38, has_flaps: 0, motor_direction_inverted: 0, motorstop_on_low: 1,
        mixer_control_profile_linking: 1, tailsitter_orientation_offset: 0, mixer_automated_switch: 0, mixer_switch_trans_timer: 50,
        mixer_vtol_transition_dynamic_mixer: 0, mixer_vtol_manualswitch_autotransition_controller: 1,
        transition_pid_mmix_multiplier_roll: 1000, transition_pid_mmix_multiplier_pitch: 1000, transition_pid_mmix_multiplier_yaw: 1000 });
    assert.deepEqual(hover.settings, { ...airplane.settings, platform_type: 3, model_preview_type: 38, motorstop_on_low: 0 });
    const rows = (p) => p.motors.map((m) => [m.throttle, m.roll, m.pitch, m.yaw]).filter((m) => m.some(Boolean));
    assert.deepEqual(rows(airplane), [[1, 0, 0, 0], [1, 0, 0, 0], [-1, 0, 0, 0]]);
    assert.deepEqual(rows(hover), [[1, 1, -0.667, 0], [1, -1, -0.667, 0], [1, 0, 1.333, 0]]);
    // servos 1..6: ailerons, elevator, rudder, tilt left, tilt right
    const of = (p, target) => p.servos.filter((r) => r.target === target).map((r) => [r.input, r.rate, r.speed]);
    assert.deepEqual(of(airplane, 5), [[29, 100, 0]]);
    assert.deepEqual(of(airplane, 6), [[29, 100, 0]]);
    assert.deepEqual(of(hover, 5), [[29, -80, 0], [38, 80, 0], [2, -25, 0]]);
    assert.deepEqual(of(hover, 6), [[29, -80, 0], [38, 80, 0], [2, 25, 0]]);
    assert.deepEqual(servoConfig[5], { min: 1000, middle: 1500, max: 2000, rate: 100 });
    assert.equal(servoConfig[2].rate, -100);
    assert.deepEqual(controls.map((c) => c.tpa_on_yaw), [0, 1, 0]);
    assert.equal(shared.vtol_autotransition_always, 1);
    const own = readVtolSwitch(conditions, ranges);
    assert.deepEqual([own.channel, own.low, own.high, own.controller, own.slots.length], [8, 1300, 1700, true, 5]);
    assert.equal(conditions.filter((c) => c.enabled).length, 6, 'the old switch is gone, the condition of the user is not');
    assert.deepEqual(ranges.filter((r) => isUsed(r) && r.id === VTOL_BOX.MIXER_TRANSITION), []);
    assert.deepEqual(ranges[0], range(0, 0, 1700, 2100));
});

test('tail sitter on a board without the controller: timed switch, offset in hover only', async () => {
    const fc = new Fc(usedFc, { controller: false });
    await wizard(fc, runOf(wing));
    const { mixers: [airplane, hover], conditions, ranges } = fc.rom;
    assert.deepEqual([airplane, hover].map((p) => p.settings.tailsitter_orientation_offset), [0, 1]);
    assert.deepEqual([airplane, hover].map((p) => p.settings.platform_type), [1, 3]);
    assert.deepEqual(hover.servos.map((r) => [r.target, r.input, r.rate]), [[1, 2, -100], [1, 1, -100], [2, 2, 100], [2, 1, -100]]);
    const own = readVtolSwitch(conditions, ranges);
    assert.deepEqual([own.controller, own.slots.length], [false, 15]);
});

// Number of calls of an uninterrupted run
async function countCalls(build) {
    const fc = new Fc(usedFc);
    await wizard(fc, runOf(build));
    return { count: fc.calls, end: fc.rom };
}

for (const [name, build] of [['tilt rotor', plane], ['tail sitter', wing]]) {
    const run = runOf(build);

    test(`${name}: an error at any call brings both profiles and everything else back`, async () => {
        const { count } = await countCalls(build);
        assert.ok(count > 200, `${count} calls`);
        const before = new Fc(usedFc).rom;
        for (const when of ['before', 'after']) {
            for (let n = 1; n <= count; n++) {
                const fc = new Fc(usedFc);
                fc.fail = (i) => i === n && when;
                const kept = {};
                const e = await wizard(fc, run, kept).then(() => null, (x) => x);
                assert.ok(e, `call ${n} fails`);
                assert.ok(!e.restoreFailed, `${e.message}: ${e.restoreFailed?.message}`);
                if (e.restored) assert.deepEqual(fc.rom, before, `${when} call ${n}: ${e.message}`);
                // not restored: the final write had not begun, or nothing was written at all
                else if (fc.rom.mixers[0].settings.model_preview_type !== before.mixers[0].settings.model_preview_type) {
                    await restoreVtol(kept.backup, fc.io);
                    assert.deepEqual(fc.rom, before, `${when} call ${n}: ${e.message}`);
                } else assert.deepEqual(fc.rom, before, `${when} call ${n}: ${e.message}`);
            }
        }
    });

    test(`${name}: after a lost connection at any call the kept backup restores, or the run goes on`, async () => {
        const { count, end } = await countCalls(build);
        const before = new Fc(usedFc).rom;
        for (let n = 1; n <= count; n++) {
            for (const restarted of [true, false]) {
                for (const next of ['restore', 'continue']) {
                    const fc = new Fc(usedFc);
                    fc.fail = (i) => i >= n && 'before';
                    const kept = {};
                    await assert.rejects(wizard(fc, run, kept));
                    fc.fail = () => false;
                    if (restarted) fc.powerCycle();
                    const at = `call ${n}, ${restarted ? 'power cycle' : 'still powered'}, ${next}`;
                    if (!kept.backup) assert.deepEqual(fc.rom, before, at);
                    else if (next === 'restore') {
                        await restoreVtol(kept.backup, fc.io);
                        assert.deepEqual(fc.rom, before, at);
                    } else {
                        await wizard(fc, run, kept);
                        assert.deepEqual(fc.rom, end, at);
                    }
                }
            }
        }
    });
}

/* ---------------- motor reorder of a finished VTOL ---------------- */

async function builtFc(build, hoverActive = false) {
    const fc = new Fc(usedFc);
    await wizard(fc, runOf(build));
    if (hoverActive) await fc.io.selectProfile(1);
    fc.calls = 0;
    return fc;
}
// What the dialog saw: the used rules of airplane and hover
const seen = (fc) => fc.rom.mixers.map((m) => m.motors.filter((r) => r.throttle !== 0));
const reorderOf = (fc, assignment, expected = seen(fc), kept = {}) => reorderVtolMotors({ assignment, expected, keep: (b) => { kept.backup = clone(b); } }, fc.io);

for (const [name, id, assignment] of [['tilt rotor, 3 motors', 38, [2, 0, 1]], ['tail sitter X-wing', 44, [3, 2, 0, 1]]]) {
    for (const hoverActive of [false, true]) {
        test(`reorder ${name}${hoverActive ? ', hover active' : ''}: one order for both profiles, nothing else changes`, async () => {
            const fc = await builtFc(startBuild(null, id), hoverActive);
            const before = clone(fc.rom);
            await reorderOf(fc, assignment);
            assert.deepEqual(fc.rom, fc.ram, 'everything is saved');
            const expected = clone(before);
            expected.mixers.forEach((m, i) => assignment.forEach((position, output) => { m.motors[output] = before.mixers[i].motors[position]; }));
            assert.deepEqual(fc.rom, expected);
            assert.notDeepEqual(fc.rom.mixers[0].motors, before.mixers[0].motors, 'the airplane profile has changed too');
        });
    }

    test(`reorder ${name}: an error at any call brings everything back`, async () => {
        const counter = await builtFc(startBuild(null, id));
        await reorderOf(counter, assignment);
        const count = counter.calls;
        const before = (await builtFc(startBuild(null, id))).rom;
        for (const when of ['before', 'after']) {
            for (let n = 1; n <= count; n++) {
                const fc = await builtFc(startBuild(null, id));
                fc.fail = (i) => i === n && when;
                const e = await reorderOf(fc, assignment).then(() => null, (x) => x);
                assert.ok(e, `${when} call ${n} fails`);
                assert.ok(!e.restoreFailed, `${e.message}: ${e.restoreFailed?.message}`);
                assert.deepEqual(fc.rom, before, `${when} call ${n}: ${e.message}`);
            }
        }
    });

    test(`reorder ${name}: after a lost connection at any call the kept backup restores`, async () => {
        const counter = await builtFc(startBuild(null, id));
        await reorderOf(counter, assignment);
        const before = (await builtFc(startBuild(null, id))).rom;
        let mixedUp = 0;
        for (let n = 1; n <= counter.calls; n++) {
            for (const restarted of [true, false]) {
                const fc = await builtFc(startBuild(null, id));
                fc.fail = (i) => i >= n && 'before';
                const kept = {};
                await assert.rejects(reorderOf(fc, assignment, seen(fc), kept));
                fc.fail = () => false;
                if (restarted) fc.powerCycle();
                if (JSON.stringify(fc.rom) !== JSON.stringify(before)) mixedUp++;
                if (kept.backup) await restoreVtol(kept.backup, fc.io); // none: cut before the first write
                assert.deepEqual(fc.rom, before, `call ${n}, ${restarted ? 'power cycle' : 'still powered'}`);
            }
        }
        assert.ok(mixedUp > 0, 'without the backup some cuts would leave the FC changed');
    });
}

test('reorder: the FC holds other motors than the dialog saw, or is armed: nothing changes', async () => {
    const fc = await builtFc(plane);
    const before = clone(fc.rom);
    const other = seen(fc).map((rules) => rules.map((r, i) => (i ? r : { ...r, roll: r.roll + 0.1 })));
    const kept = {};
    await assert.rejects(reorderOf(fc, [1, 0, 2], other, kept), { part: 'expected' });
    assert.deepEqual(fc.rom, before);
    assert.ok(!kept.backup, 'a change in the active profile is found before anything is kept or written');
    const otherHover = seen(fc).map((rules, p) => rules.map((r, i) => (p && !i ? { ...r, yaw: r.yaw + 0.1 } : r)));
    await assert.rejects(reorderOf(fc, [1, 0, 2], otherHover), { part: 'expected' });
    assert.deepEqual(fc.rom, before);
    await assert.rejects(reorderOf(fc, [1, 0], seen(fc).map((rules) => rules.slice(0, 2))), { part: 'expected' });
    assert.deepEqual(fc.rom, before);
    fc.armed = true;
    await assert.rejects(reorderOf(fc, [1, 0, 2]), { problems: [{ code: 'ARMED' }] });
    assert.deepEqual(fc.rom, before);
});

test('hover: the values of the airplane dialog leave control profile 2, and only that one', async () => {
    const fc = new Fc();
    const { tuning } = await wizard(fc, runOf(plane));
    const f = Math.fround;
    const [airplane, hover, third] = fc.rom.controls;
    assert.deepEqual(hover, { tpa_on_yaw: 1, tpa_rate: 20, dterm_lpf_hz: 60, d_boost_min: f(0.8), d_boost_max: f(1.2), pitch_rate: 18, yaw_rate: 9,
        fw_p_yaw: 50, fw_turn_assist_pitch_gain: f(0.4) });
    assert.deepEqual([airplane, third], [dialogControl(), dialogControl()]);
    assert.deepEqual([fc.rom.shared.gyro_main_lpf_hz, fc.rom.shared.dynamic_gyro_notch_min_hz, fc.rom.shared.nav_wp_radius], [80, 50, 800]);
    assert.deepEqual(tuning.map(([kind, changes]) => [kind, changes.length]), [['hover', 8], ['tail', 0]]);
});

test('hover: values the user has set stay, a second run changes nothing', async () => {
    const own = { tpa_on_yaw: 1, tpa_rate: 35, dterm_lpf_hz: 55, d_boost_min: Math.fround(0.7), d_boost_max: Math.fround(1.4), pitch_rate: 20, yaw_rate: 12 };
    const fc = new Fc((ram) => {
        Object.assign(ram.controls[1], own);
        Object.assign(ram.shared, { gyro_main_lpf_hz: 60, dynamic_gyro_notch_min_hz: 70 });
    });
    await wizard(fc, runOf(plane));
    assert.deepEqual(fc.rom.controls[1], { ...dialogControl(), ...own });
    assert.deepEqual([fc.rom.shared.gyro_main_lpf_hz, fc.rom.shared.dynamic_gyro_notch_min_hz], [60, 70]);
    const again = new Fc();
    await wizard(again, runOf(plane));
    const after = clone(again.rom);
    const { tuning } = await wizard(again, runOf(plane));
    assert.deepEqual(again.rom.controls, after.controls);
    assert.deepEqual(tuning, [['hover', []], ['tail', []]]);
});

test('airplane of a tail sitter: the values of a flying wing, in control profile 1 only', async () => {
    const fc = new Fc();
    await wizard(fc, runOf(wing));
    assert.deepEqual(fc.rom.controls.map((c) => [c.fw_p_yaw, c.fw_turn_assist_pitch_gain, c.tpa_rate]),
        [[20, Math.fround(0.3), 80], [50, Math.fround(0.4), 20], [50, Math.fround(0.4), 80]]);
    assert.equal(fc.rom.shared.nav_wp_radius, 1000);
});

test('the airplane values are those of the first-start dialog', () => {
    const { settings } = dialogEntries.find((e) => e.id === 3);
    for (const [key, value] of Object.entries(FIXED_WING_TUNING.airplane)) assert.equal(Number(settings.find((s) => s.key === key)?.value), value, key);
    assert.deepEqual(Object.keys(FIXED_WING_TUNING.hover), Object.keys(FIXED_WING_TUNING.airplane));
});

test('flags of the logic conditions are in the backup and come back', async () => {
    const fc = new Fc(usedFc);
    const kept = {};
    await wizard(fc, runOf(plane), kept);
    assert.equal(fc.rom.conditions[40].flags, 1);
    assert.equal(fc.rom.conditions[4].flags, 0, 'a condition of the old switch is gone with its flag');
    await restoreVtol(kept.backup, fc.io);
    assert.deepEqual(fc.rom, new Fc(usedFc).rom);
    const { io } = fc;
    fc.ram.conditions[40].flags = 0;
    const lossy = { ...io, writeConditions: (list) => io.writeConditions(list.map((c) => ({ ...c, flags: 0 }))) };
    await assert.rejects(restoreVtol(kept.backup, lossy), (e) => e.part === 'logicConditions');
});

test('armed in the middle of the backup: no profile is taken for the other', async () => {
    const run = runOf(plane);
    const calls = new Fc(usedFc);
    await writeProvisionalVtol({ backup: null, profiles: run.provisional, keep: () => {} }, calls.io);
    for (let n = 1; n <= calls.calls; n++) {
        const fc = new Fc(usedFc);
        const before = clone(fc.rom);
        let backup;
        fc.fail = (i) => { if (i === n) fc.armed = true; };
        const e = await writeProvisionalVtol({ backup: null, profiles: run.provisional, keep: (b) => { backup = clone(b); } }, fc.io).then(() => null, (x) => x);
        if (backup?.profiles) assert.deepEqual(backup.profiles.map((p) => p.motorRules), before.mixers.map((m) => m.motors), `armed at call ${n}`);
        if (backup?.controls) assert.deepEqual([backup.controls[0].fw_p_yaw, backup.controls[1].tpa_rate], [50, 42], `armed at call ${n}`);
        if (!e) continue; // after the last profile change
        fc.fail = () => false;
        fc.armed = false;
        if (backup) await restoreVtol(backup, fc.io);
        assert.deepEqual(fc.rom, before, `armed at call ${n}`);
    }
});

test('a tilt servo whose endpoints are not on both sides of its middle is never written', async () => {
    const run = runOf(plane);
    for (const wrong of [{ min: 1600, middle: 1500, max: 2000 }, { min: 1000, middle: 2000, max: 2000 }, { min: 2000, middle: 1500, max: 1000 }]) {
        assert.ok(!isTiltOrdered(wrong));
        const fc = new Fc(usedFc);
        const before = clone(fc.rom);
        const servoConfigs = run.mixers[0].servos.map(({ tilt, ...c }) => (c.index === 5 ? { ...c, ...wrong } : c));
        await assert.rejects(writeFinalVtol({ backup: null, profiles: run.profiles, servoConfigs, conditions: [], kind: 'tail', vtolSwitch: SWITCH, radio: RADIO }, fc.io),
            (e) => e.part === 'servoConfig');
        assert.deepEqual([fc.ram, fc.rom], [before, before]);
    }
});

test('four motors and no servo: written, switched and restored like any other', async () => {
    for (const [id, dropped] of [[43, ['elevon1L', 'elevon1R']], [44, null]]) {
        const build = startBuild(null, id);
        build.vtol.dropped = dropped ?? generateBuild(build).vtol.controls.map((s) => s.id);
        const run = runOf(build);
        assert.equal(run.gen.servoCount, 0);
        assert.deepEqual([...run.provisional, ...run.profiles].map((p) => p.servoRules), [[], [], [], []]);
        const fc = new Fc(usedFc);
        const kept = {};
        await wizard(fc, run, kept);
        assert.deepEqual(fc.rom.mixers.map((m) => [m.servos.length, m.motors.filter((x) => x.throttle).length]), [[0, 4], [0, 4]]);
        assert.ok(readVtolSwitch(fc.rom.conditions, fc.rom.ranges));
        await restoreVtol(kept.backup, fc.io);
        assert.deepEqual(fc.rom, new Fc(usedFc).rom);
    }
});

test('between the first write and the last nobody can switch to the hover profile', async () => {
    const fc = new Fc(usedFc);
    const run = runOf(plane);
    const kept = {};
    await writeProvisionalVtol({ backup: null, profiles: run.provisional, keep: (b) => { kept.backup = clone(b); } }, fc.io);
    const changing = [VTOL_BOX.MIXER_PROFILE_2, VTOL_BOX.MIXER_TRANSITION];
    assert.deepEqual(fc.rom.ranges.filter((r) => isUsed(r) && changing.includes(r.id)), []);
    assert.equal(fc.rom.mixer, 0);
    fc.rom.mixers.forEach((p) => assert.deepEqual(p.servos.map((r) => [r.target, r.input, r.rate]), [1, 2, 3, 4, 5, 6].map((i) => [i, 14, 1])));
});

test('armed: refused before anything is written', async () => {
    const fc = new Fc(usedFc);
    const before = clone(fc.rom);
    fc.armed = true;
    await assert.rejects(writeProvisionalVtol({ backup: null, profiles: runOf(plane).provisional, keep: () => assert.fail() }, fc.io), /ARMED/);
    assert.deepEqual([fc.ram, fc.rom], [before, before]);
});

test('the FC keeps something else than it was sent: found and undone', async () => {
    const fc = new Fc(usedFc);
    const before = clone(fc.rom);
    const { io } = fc;
    let stuck = true;
    const deaf = { ...io, writeMotorRule: async (r) => { if (!(stuck && r.index === 2)) await io.writeMotorRule(r); else stuck = false; } };
    const e = await writeProvisionalVtol({ backup: null, profiles: runOf(plane).provisional, keep: () => {} }, deaf).then(() => null, (x) => x);
    assert.equal(e.part, 'motorRules');
    assert.ok(e.restored);
    assert.deepEqual(fc.rom, before);
});

test('the FC loads something else than it was sent: found in both profiles and undone', async () => {
    for (const index of [0, 1]) {
        const fc = new Fc(usedFc);
        const before = clone(fc.rom);
        const { io } = fc;
        let first = true;
        const forgetful = { ...io, save: async () => {
            await io.save();
            if (first) fc.ram.mixers[index].motors[0] = motor(0.5);
            first = false;
        } };
        const e = await writeProvisionalVtol({ backup: null, profiles: runOf(plane).provisional, keep: () => {} }, forgetful).then(() => null, (x) => x);
        assert.deepEqual([e?.part, e?.restored], ['motorRules', true], `profile ${index}`);
        assert.deepEqual(fc.rom, before);
    }
});

test('motors: one thousandth less in the answer is the rounding of the firmware, two are not', async () => {
    const write = (less) => {
        const { io } = new Fc();
        const cut = (v) => (Number.isInteger(v) ? v : v - less);
        const readMotorRules = async () => (await io.readMotorRules()).map((m) => motor(m.throttle, m.roll, cut(m.pitch), m.yaw));
        return writeProvisionalVtol({ backup: null, profiles: runOf(plane).provisional, keep: () => {} }, { ...io, readMotorRules });
    };
    await write(0.001);
    await assert.rejects(write(0.002), (e) => e.part === 'motorRules');
});

test('continued after a last write that was cut off: the servos start from the backup again', async () => {
    const run = runOf(plane);
    const kept = {};
    const fc = new Fc(usedFc);
    await wizard(fc, run, kept);
    assert.notDeepEqual(fc.rom.servoConfig, kept.backup.servoConfig);
    await writeProvisionalVtol({ backup: clone(kept.backup), profiles: run.provisional, keep: () => {} }, fc.io);
    assert.deepEqual(fc.rom.servoConfig, kept.backup.servoConfig);
});

// docs/VTOL.md 4+1 example: lift motors stopped in airplane flight, the pusher at 50 % only in the transition
test('quadplane: lift motors and pusher as in the 4+1 example', () => {
    const [airplane, hover] = runOf(startBuild(null, 45)).profiles;
    const stopped = motor(-1);
    assert.deepEqual(airplane.motorRules, [stopped, stopped, stopped, stopped, motor(1)]);
    assert.deepEqual(hover.motorRules, [motor(1, 1, -1, -1), motor(1, -1, -1, 1), motor(1, 1, 1, 1), motor(1, -1, 1, -1), motor(-1.5)]);
    assert.equal(airplane.settings.model_preview_type, 45);
    assert.equal(hover.settings.platform_type, 0);
});

test('quadplane: THROTTLE_THRESHOLD airmode becomes STICK_CENTER, a restore brings it back; tilt rotors keep it', async () => {
    for (const [id, expected] of [[45, 0], [38, 1]]) {
        const fc = new Fc((ram) => { ram.shared.airmode_type = 1; });
        const kept = {};
        const { airmode } = await wizard(fc, runOf(startBuild(null, id)), kept);
        assert.equal(fc.rom.shared.airmode_type, expected, `${id}`);
        assert.equal(airmode, !expected, `${id} reported`);
        await restoreVtol(kept.backup, fc.io);
        assert.equal(fc.rom.shared.airmode_type, 1, `${id} restored`);
    }
});

// The firmware stops counting motors at the first rule without throttle (mixer.c computeMotorCount)
test('every motor of every layout has a rule with throttle in both profiles', () => {
    Object.entries(LAYOUTS).forEach(([layout, { motors }], i) => {
        const run = runOf(startBuild(null, 38 + i));
        assert.equal(run.gen.vtol.motors.length, motors.length, layout);
        run.profiles.forEach(({ motorRules }) => assert.deepEqual(motorRules.map((m) => !!m.throttle), motors.map(() => true), layout));
    });
});

test('the presets of js/model.js and the builds of the wizard fit each other', async () => {
    const { mixer, PLATFORM } = await loadMixerModel(import.meta.url, 'vtol-write.test.mjs', 'vtol-write-');
    assert.deepEqual(mixer.getByPlatform(PLATFORM.AIRPLANE).filter((p) => p.vtol).map((p) => [p.id, p.vtol]),
        [[38, 'tiltY3'], [39, 'tiltQuad'], [40, 'tail2'], [41, 'tail3Top'], [42, 'tail3Bottom'], [43, 'tail4'], [44, 'xwing'], [45, 'quadPusher']]);
    // both profiles carry the VTOL preset, the Mixer tab shows the airplane in either; hover keeps
    // its own platform (0 MULTIROTOR, 3 TRICOPTER), never AIRPLANE (1)
    for (let id = 38; id <= 45; id++) {
        const [airplane, hover] = runOf(startBuild(null, id)).profiles.map((p) => p.settings);
        assert.deepEqual([airplane.model_preview_type, hover.model_preview_type, airplane.platform_type], [id, id, 1], `${id}`);
        assert.ok([0, 3].includes(hover.platform_type), `${id} hover platform ${hover.platform_type}`);
    }
    Object.keys(LAYOUTS).forEach((layout, i) => {
        const build = startBuild(null, 38 + i);
        assert.equal(build.vtol.layout, layout);
        assert.equal(presetFor(build), 38 + i);
    });
    assert.equal(startBuild(plane, 14).drive, 'nose', 'an airplane after a VTOL gets its motor back');
    assert.equal(startBuild(plane, 14).vtol, undefined);
});

/* ---------------- tilt servos ---------------- */

// servos.c:155-156, :843-874: input 500 = full, scaled on each side of the middle, then limited
function firmwareServo({ min, middle, max, rate }, rules, inputs) {
    const sum = rules.reduce((v, [input, weight]) => v + (inputs[input] ?? 0) * weight / 100, 0) * rate / 100;
    const us = middle + sum * (sum > 0 ? max - middle : middle - min) / 500;
    return Math.max(min, Math.min(max, us));
}
const LEFT = [[29, -80], [38, 80], [2, -25]];

test('tilt: the rear endpoint is a quarter of the way to vertical behind it', () => {
    assert.equal(tiltRear({ middle: 1500, vertical: 1100 }), 1000);
    assert.equal(tiltRear({ middle: 1500, vertical: 1900 }), 2000);
    assert.equal(tiltRear({ middle: 1600, vertical: 1100 }), 975, 'another middle, the same vertical');
    assert.deepEqual(tiltConfig({ horizontal: 1980, middle: 1600, vertical: 1100 }, 100), { min: 975, middle: 1600, max: 1980, rate: 100 });
    assert.deepEqual(tiltConfig({ horizontal: 1020, middle: 1400, vertical: 1900 }, -100), { min: 1020, middle: 1400, max: 2025, rate: -100 });
});

for (const [name, positions, rate] of [['normal', { horizontal: 1980, middle: 1600, vertical: 1100 }, 100], ['reversed', { horizontal: 1020, middle: 1400, vertical: 1900 }, -100]]) {
    test(`tilt ${name}: the firmware reaches the three positions, yaw ends at the rear endpoint`, () => {
        const cfg = tiltConfig(positions, rate);
        const at = (rules, inputs) => Math.round(firmwareServo(cfg, rules, { 29: 500, ...inputs }));
        assert.equal(at([[29, 100]], {}), positions.horizontal);
        assert.equal(at(LEFT, {}), positions.vertical);
        assert.equal(at(LEFT, { 38: 500 }), positions.middle);
        assert.equal(at(LEFT, { 2: 400 }), tiltRear(positions));
        const forward = Math.abs(at(LEFT, { 2: -400 }) - positions.vertical);
        assert.ok(Math.abs(forward - Math.abs(tiltRear(positions) - positions.vertical)) <= 1, 'as far forward as back');
        const servos = [{ index: 1, ...cfg, tilt: true }];
        const rules = LEFT.map(([input, r]) => ({ target: 1, input, rate: r }));
        assert.equal(poseTargets({ rules, servos }, {}, 100)[0].us, positions.vertical, 'the check page shows the same');
    });
}

test('tilt: values stay in order and the rear endpoint within 500..2500 us', () => {
    const p = { horizontal: 2000, middle: 1500, vertical: 1100 };
    assert.equal(limitTilt(p, 'horizontal', 1400, 100), 1600);
    assert.equal(limitTilt(p, 'horizontal', 9999, 100), 2500);
    assert.equal(limitTilt(p, 'vertical', 1490, 100), 1400);
    assert.equal(limitTilt(p, 'vertical', 0, 100), 700);              // 1500 - 0.8 * 1000
    assert.equal(limitTilt(p, 'middle', 1000, 100), 1200);
    assert.equal(limitTilt(p, 'middle', 2400, 100), 1900);
    assert.equal(limitTilt({ ...p, vertical: 720 }, 'middle', 1800, 100), 1600); // 720 - (1600 - 720) / 4 = 500
    const r = { horizontal: 1000, middle: 1500, vertical: 1900 };
    assert.equal(limitTilt(r, 'horizontal', 1600, -100), 1400);
    assert.equal(limitTilt(r, 'vertical', 3000, -100), 2300);
    assert.equal(limitTilt(r, 'middle', 100, -100), 1100);
    assert.equal(limitTilt({ ...r, vertical: 2280 }, 'middle', 1200, -100), 1400);
});

test('tilt: short travel at first, earlier positions only for the same servo turning the same way', () => {
    const start = { index: 5, rate: 100, horizontal: 1700, middle: 1500, vertical: 1300 };
    const reversed = { index: 5, rate: -100, horizontal: 1300, middle: 1500, vertical: 1700 };
    assert.deepEqual(tiltStart({ index: 5, rate: 100 }, 1500), start);
    assert.deepEqual(tiltStart({ index: 5, rate: -100 }, 1500, undefined, null), reversed);
    const before = { index: 5, rate: 100, horizontal: 2000, middle: 1480, vertical: 1100 };
    const saved = { index: 5, rate: -100, horizontal: 1000, middle: 1520, vertical: 1900 };
    assert.deepEqual(tiltStart({ index: 5, rate: 1 }, 1500, before, saved), before);
    assert.deepEqual(tiltStart({ index: 5, rate: -1 }, 1500, before, saved), saved);
    assert.deepEqual(tiltStart({ index: 5, rate: -100 }, 1500, before), reversed);
    assert.deepEqual(tiltStart({ index: 6, rate: 100 }, 1500, before), { ...start, index: 6 });
});

/* ---------------- checks, MSP ---------------- */

test('checks: what each surface does in both profiles', () => {
    const tilt = Object.fromEntries(vtolChecks(generateBuild(plane)).map((c) => [c.id, c.expected]));
    assert.deepEqual(tilt.rollRight, { aileron1L: -1, aileron1R: 1 });
    assert.deepEqual(tilt.hoverYawRight, { rudder: 1, tilt_frontL: 1, tilt_frontR: -1 });  // left motor forward, right one back
    assert.deepEqual(tilt.hoverRollRight, { aileron1L: -1, aileron1R: 1 });
    const sitter = Object.fromEntries(vtolChecks(generateBuild(wing)).map((c) => [c.id, c.expected]));
    assert.deepEqual(sitter.pitchDown, { elevon1L: -1, elevon1R: -1 });
    assert.equal(sitter.yawRight, undefined);
    assert.equal(sitter.hoverRollRight, undefined, 'the motors do that');
    // nose up, turning right seen from above is the airplane rolling left
    assert.deepEqual(sitter.hoverYawRight, { elevon1L: 1, elevon1R: -1 });
    assert.deepEqual(sitter.rollLeft, sitter.hoverYawRight);
});

test('what would keep the switch from being written is known before the run', () => {
    const { conditions } = new Fc().ram;
    const state = { conditions, ranges: [range(0, 0, 1700, 2100)], maxRanges: RANGES };
    assert.deepEqual(vtolSwitchProblems(state), []);
    const full = Array.from({ length: RANGES }, () => range(0, 0, 1700, 2100));
    assert.deepEqual(vtolSwitchProblems({ ...state, ranges: full }).map((p) => p.code), ['NO_FREE_MODE_RANGES']);
    for (let i = 0; i < 50; i++) conditions[i].enabled = 1;
    assert.deepEqual(vtolSwitchProblems(state).map((p) => [p.code, p.needed, p.free]), [['NO_FREE_LOGIC_CONDITIONS', 15, 14]]);
});

// The number of motors is the board's (TARGET_MOTOR_COUNT, mixer.h:24-28)
for (const slots of [4, 6, 8, 12]) {
    test(`MSP, ${slots} motor slots: the active profile only, slots keep their place`, async () => {
        const motors = new DataView(new ArrayBuffer(2 * slots * 8));
        for (let i = 0; i < 8 * slots; i++) motors.setUint16(2 * i, 2000, true);
        [3000, 3000, 1333, 2000].forEach((v, k) => motors.setUint16(2 * 8 + 2 * k, v, true));   // slot 2 behind two empty ones
        motors.setUint16(slots * 8, 3000, true);
        const servos = new DataView(new ArrayBuffer(72 * 6));
        [5, 29, 0xb0, 0xff, 0, 0xff].forEach((v, k) => servos.setUint8(k, v));
        [7, 1, 100, 0, 0, 0xff].forEach((v, k) => servos.setUint8(36 * 6 + k, v));
        const io = mixerIo(async (code) => (code === 0x1005 ? motors : servos));
        const rules = await io.readMotorRules();
        assert.deepEqual(rules.map((m) => m.throttle), Array.from({ length: slots }, (_, i) => Number(i === 2)));
        assert.equal(Math.round(rules[2].pitch * 1000), -667);
        assert.deepEqual(await io.readServoRules(), [{ target: 5, input: 29, rate: -80, speed: 0, condition: -1 }]);
    });
}
