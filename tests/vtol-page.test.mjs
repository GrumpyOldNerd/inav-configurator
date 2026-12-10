import test from 'node:test';
import assert from 'node:assert/strict';
import { cut, read } from './helpers/cut.mjs';
import { stepStates, directionsFor, profileLines } from '../js/servoWizardUi.js';
import { EMPTY_LOGIC_CONDITION } from '../js/servoWizardGenerator.js';
import { isProvisionalMixer, resumePlan, usedRules } from '../js/servoWizardSession.js';
import { planVtolSwitch, readVtolSwitch } from '../js/vtolSwitch.js';
import { LAYOUTS } from '../js/vtolMixer.js';
import { isTiltOrdered, tiltConfig, tiltStart } from '../js/vtolBuild.js';

const page = read('tabs/servoWizardVtol.js');
const wizard = read('tabs/servoWizard.js');

test('the tilt step is there only with tilt servos', () => {
    const steps = (...args) => stepStates(...args).map((s) => `${s.number} ${s.id} ${s.state}`);
    assert.deepEqual(steps('control'), ['1 build done', '2 safety done', '3 identify done', '4 review done', '5 control active', '6 apply locked']);
    assert.deepEqual(steps('tilt', { tilt: true }), ['1 build done', '2 safety done', '3 identify done', '4 review done', '5 tilt active', '6 control locked', '7 apply locked']);
    assert.deepEqual(directionsFor({ kind: 'motorTilt' }), [[1, 'servoWizardDirThrustForward'], [-1, 'servoWizardDirThrustUp']]);
});

test('CLI lines of both profiles', () => {
    const motors = [{ throttle: 1, roll: 0, pitch: 0, yaw: 0 }];
    const lines = profileLines([
        { settings: { platform_type: 1, model_preview_type: 38, motor_direction_inverted: 0, transition_pid_mmix_multiplier_yaw: 1000 }, motorRules: motors, servoRules: [{ target: 5, input: 29, rate: 100, speed: 0, condition: -1 }] },
        { settings: { platform_type: 3, mixer_control_profile_linking: 1 }, motorRules: motors, servoRules: [] },
    ]);
    const squeezed = lines.map((l) => l.replace(/\s+/g, ' '));
    assert.deepEqual(squeezed.slice(0, 6), ['mixer_profile 1', 'set platform_type = AIRPLANE', 'set model_preview_type = 38', 'set motor_direction_inverted = OFF',
        'set transition_pid_mmix_multiplier_yaw = 1000', 'mmix reset']);
    assert.ok(squeezed.includes('smix 0 5 29 100 0 -1'));
    const second = squeezed.slice(squeezed.indexOf('mixer_profile 2'));
    assert.deepEqual(second.slice(0, 4), ['mixer_profile 2', 'set platform_type = TRICOPTER', 'set mixer_control_profile_linking = ON', 'mmix reset']);
});

test('every text the page builds from an id exists in English and German', () => {
    const ids = (prefix, list) => list.map((id) => `${prefix}_${id}`);
    const codes = (source, pattern) => [...source.matchAll(pattern)].map((m) => m[1]);
    const mixerCodes = codes(read('js/vtolMixer.js'), /'([A-Z]+(?:_[A-Z]+)+)'/g);
    assert.ok(mixerCodes.includes('SPIN_NO_YAW'));
    const keys = [
        ...ids('servoWizardProblem', [...mixerCodes, 'ONE_MIXER_PROFILE', 'NOT_LOADED']),
        ...ids('servoWizardVtolPos', Object.values(LAYOUTS).flatMap((l) => l.motors.map((m) => m.id))),
        ...ids('servoWizardVtolPosition', ['horizontal', 'middle', 'vertical', 'rear']),
        ...ids('servoWizardVtolAxis', ['roll', 'pitch', 'yaw']),
        ...ids('servoWizardVtolProfile', [0, 1]),
        ...ids('servoWizardVtolAccept', ['motors', 'centre', 'profile', 'experimental']),
        ...ids('servoWizardPart', ['mixer', 'motorRules', 'servoRules', 'servoConfig', 'logicConditions', 'modes', 'profile']),
        ...ids('fixedWingKind', ['tail', 'wing', 'hover']),
        ...[...page.matchAll(/\bt\('([A-Za-z_]+)'/g)].map((m) => m[1]),
        'servoWizardPage_tilt', 'servoWizardDirThrustForward', 'servoWizardDirThrustUp', 'mixerVtolOneProfile', 'mixerVtolUseWizard',
    ];
    for (const locale of ['en', 'de']) {
        const texts = JSON.parse(read(`locale/${locale}/messages.json`));
        assert.deepEqual(keys.filter((k) => !texts[k]?.message), [], locale);
    }
});

test('identify again: the tilt positions of another servo or another direction are not kept', async () => {
    const W = { vtol: { tilt: {} } };
    let servos; let saved = null;
    const toTilt = cut(page, 'async function toTilt() {', { W, tiltStart, tiltServos: () => servos, endSession: async () => {}, startWatchdog: () => {},
        savedEntry: () => ({ result: { tilt: saved } }), fcIo: { readServoConfig: async () => Array.from({ length: 8 }, () => ({ middle: 1500 })) } });
    servos = [{ id: 'tilt_frontL', index: 4, rate: 1 }, { id: 'tilt_frontR', index: 5, rate: -1 }];
    await toTilt();
    Object.assign(W.vtol.tilt.tilt_frontL, { horizontal: 2000, middle: 1480, vertical: 1100 });
    Object.assign(W.vtol.tilt.tilt_frontR, { horizontal: 1000, middle: 1520, vertical: 1900 });
    const first = structuredClone(W.vtol.tilt);
    await toTilt();
    assert.deepEqual(W.vtol.tilt, first, 'the same servos: positions stay');

    servos = [{ id: 'tilt_frontL', index: 4, rate: -1 }, { id: 'tilt_frontR', index: 6, rate: -1 }];
    await toTilt();
    const us = ({ horizontal, middle, vertical }) => [horizontal, middle, vertical];
    assert.deepEqual(us(W.vtol.tilt.tilt_frontL), [1300, 1500, 1700]);
    assert.deepEqual(us(W.vtol.tilt.tilt_frontR), [1300, 1500, 1700]);
    Object.entries(W.vtol.tilt).forEach(([id, p]) => assert.ok(isTiltOrdered(tiltConfig(p, servos.find((s) => s.id === id).rate)), id));

    saved = { tilt_frontL: { index: 4, rate: -1, horizontal: 900, middle: 1500, vertical: 1900 } };
    W.vtol.tilt = {};
    await toTilt();
    assert.deepEqual(us(W.vtol.tilt.tilt_frontL), [900, 1500, 1900], 'of the last run');
});

test('without servos: no step for them, after the reboot straight to apply', () => {
    const steps = (p) => stepStates(p, { servos: false }).map((s) => `${s.number} ${s.id} ${s.state}`);
    assert.deepEqual(steps('build'), ['1 build active', '2 apply locked']);
    assert.deepEqual(steps('apply'), ['1 build done', '2 apply active']);
    // with motors the motor step comes first (it goes on to apply), without straight to apply
    for (const [servoCount, motors, before, after] of [[0, false, 'safety', 'apply'], [2, false, 'safety', 'safety'], [0, false, 'interrupted', 'interrupted'],
        [0, true, 'safety', 'motors'], [2, true, 'safety', 'safety']]) {
        const W = { page: before, gen: { servoCount } };
        let taken = 0;
        cut(wizard, 'function skipServoPages() {', { W, takeFinal: () => { taken++; }, hasMotorStep: () => motors, enterMotors: () => { W.page = 'motors'; } })();
        assert.deepEqual([W.page, taken], [after, Number(after === 'apply')]);
    }
    assert.deepEqual(stepStates('motors', { servos: false, motors: true }).map((s) => `${s.number} ${s.id} ${s.state}`),
        ['1 build done', '2 motors active', '3 apply locked']);
    const rule = { target: 1, input: 14, rate: 1 };
    const onFc = (rules, servoCount) => cut(wizard, 'function hasProvisional(build) {', { isProvisionalMixer, usedRules,
        readServoRulesPlain: () => rules, generateBuild: () => ({ servoCount }) })({});
    assert.deepEqual([onFc([], 0), onFc([], 1), onFc([rule], 1), onFc([rule], 0)], [true, false, true, false]);
    const run = { fc: 'A', phase: 'safety', backup: { servoConfig: [] } };
    assert.equal(resumePlan({ run, fcKey: 'A', rules: [], servoConfig: [], provisional: true }).page, 'safety');
    assert.equal(resumePlan({ run, fcKey: 'A', rules: [], servoConfig: [] }).page, 'interrupted');
});

test('an airplane on an FC with a VTOL switch: a hint, without the switch nothing', () => {
    const conditions = Array.from({ length: 64 }, () => ({ ...EMPTY_LOGIC_CONDITION }));
    const empty = { id: 0, auxChannelIndex: 0, range: { start: 900, end: 900 } };
    const plan = planVtolSwitch({ channel: 8, helper: 16, controller: true }, { conditions, ranges: [], current: null, maxRanges: 40 });
    const hint = (lcs, ranges) => {
        const fcVtolSwitch = cut(page, 'const fcVtolSwitch = ', { readVtolSwitch, readLogicConditionsPlain: () => lcs, FC: { MODE_RANGES: ranges } }, ';\n');
        const hasVtolSwitch = cut(page, 'const hasVtolSwitch = ', { fcVtolSwitch }, ';\n');
        return cut(page, 'const switchStays = ', { hasVtolSwitch, warningP: (text) => text, t: (key) => key }, ';\n')();
    };
    assert.equal(hint(conditions, [empty]), '');
    assert.equal(hint(conditions, plan.ranges), '');
    const set = conditions.map((c, i) => plan.conditions.find((x) => x.index === i) ?? c);
    assert.equal(hint(set, [...plan.ranges, empty]), 'servoWizardVtolSwitchStays');
    assert.match(wizard, /isVtol\(\) \? warningP\(t\('servoWizardVtolReplaces'\)\) : switchStays\(\),/);
});

test('Mixer tab: no VTOL preset with one mixer profile, the other presets as before', () => {
    const mixer = read('tabs/mixer.js');
    assert.match(mixer, /const unavailable = m\.vtol && !hasHoverProfile\(\);/);
    assert.match(mixer, /const kind = airframe\?\.vtol \? null : fixedWingKind\(/);
});
