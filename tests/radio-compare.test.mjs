/**
 * A model from the radio's SD card against the FC or the Modes & Radio Wizard: js/radioSetup/edgetxRead.js,
 * js/radioSetup/edgetxEval.js, js/radioWizardCompare.js. All model files are written here. Expected values
 * are calculated by hand from the EdgeTX, ExpressLRS and INAV sources named in those files:
 *   100 % = 1024; CRSF = 992 + value * 4 / 5; INAV us = CRSF * 1024 / 1639 + 881
 *   Horus, stage mission: CH5 SF ARM 1500-2100; CH6 SA ANGLE 900-1250, MANUAL 1750-2100; CH7 SD POSHOLD
 *   900-1250, RTH 1750-2100; CH8 SB CRUISE / WP; CH9 SC OSD ALT 1 / 2; CH10 SE LAUNCH; CH11 SG; CH12 SH MULTI
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEMPLATES, BOX, templateKnobs } from '../js/radioSetup/index.js';
import { parseEdgetxYaml, modelNameFromHead, UnreadableYaml, EDGETX_FILE_MAX } from '../js/radioSetup/edgetxRead.js';
import { createEvaluator, moduleLink, Unevaluable } from '../js/radioSetup/edgetxEval.js';
import { compareRadioModel, overriddenChannels } from '../js/radioWizardCompare.js';
import { assignmentModel, presetModel } from '../js/radioWizardKnobs.js';

const { ARM, ANGLE, MANUAL, NAV_RTH, NAV_POSHOLD, OSD_ALT_1, OSD_ALT_2, OSD_ALT_3 } = BOX;
const TYPES = { '2pos': '2POS', '3pos': '3POS', momentary: 'TOGGLE' };
const BOARDS = { horus: 'x10', gx12: 'gx12', pocket: 'pocket' };

const radioYml = (transmitter, change = {}, board = BOARDS[transmitter]) => `board: ${board}\nsemver: 2.12.5\nswitchConfig: \n`
    + TEMPLATES[transmitter].inventory.filter((e) => TYPES[e.type])
        .map((e) => `   ${e.name}:\n      type: ${change[e.name] || TYPES[e.type]}\n      name: ""\n`).join('');

const COMMON = { servoChannels: [], conditionChannels: [], triggerChannels: [], rcMap: [0, 1, 3, 2], linkChannels: 12 };
function wizardModel(transmitter, { preset = null, stage = 'mission', knobs = {} } = {}) {
    const options = { ...COMMON, transmitter, knobs };
    const { view, edgetx } = preset ? presetModel({ ...options, preset }) : assignmentModel({ ...options, stage });
    const hasErrors = view.findings.concat(edgetx.findings).some((f) => f.level === 'error');
    assert.equal(hasErrors, false);
    return { transmitter, yaml: edgetx.yaml, ranges: preset ? edgetx.fcRanges : view.fcRanges, hasErrors };
}

const HORUS = wizardModel('horus');
const FC = { ranges: HORUS.ranges, rcmap: 'AETR', rangeLogic: 'OR', conditions: [] };
const compare = (options = {}) => compareRadioModel({
    modelText: HORUS.yaml, radioText: radioYml('horus'), reference: 'wizard', linkChannels: 12, wizard: HORUS, ...options, fc: { ...FC, ...options.fc },
});
const againstFc = (options = {}) => compare({ wizard: null, ...options, reference: 'fc' });
const replaced = (from, to, text = HORUS.yaml) => {
    assert.equal(text.split(from).length, 2, `${from} stands exactly once`);
    return text.replace(from, () => to);
};
const line = (destCh, src, rest = '') => ` -\r\n   destCh: ${destCh}\r\n   srcRaw: "${src}"\r\n   weight: 100\r\n${rest}`;
const deviations = (result) => [...result.rows, ...result.modes, ...result.sticks].filter((x) => x.status !== 'same');
const short = (rows) => rows.map((r) => [r.channel, r.where, r.ids, r.status]);
const rowsOf = (result, channel) => result.rows.filter((r) => r.channel === channel);

// The way the radio writes the same model: every attribute, its defaults, other order, LF.
function edgetxSpelling(yaml) {
    const model = parseEdgetxYaml(yaml);
    const mapOf = (entry, defaults) => ({ ...defaults, ...Object.fromEntries(entry) });
    const attributes = (values, indent) => Object.entries(values).map(([k, v]) => (v instanceof Map
        ? `${indent}${k}: \n${attributes(Object.fromEntries(v), indent + '   ')}` : `${indent}${k}: ${v}\n`)).join('');
    const quoted = (values) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, ['srcRaw', 'swtch', 'def', 'andsw', 'name'].includes(k) ? `"${v}"` : v]));
    const block = (key, defaults) => (model.has(key) ? `${key}: \n` + [...model.get(key)].map(([i, e]) => `   ${i}:\n${attributes(quoted(mapOf(e, defaults)), '      ')}`).join('') : '');
    return 'semver: 2.12.5\nheader: \n   name: "Rewritten"\n   bitmap: ""\n   labels: ""\ntelemetryProtocol: 0\nthrTrim: 0\nnoGlobalFunctions: 0\n'
        + 'flightModeData: \n   0:\n      swtch: "NONE"\n      name: ""\n      fadeIn: 0\n      fadeOut: 0\nmixData: \n'
        + model.get('mixData').map((m) => ' -\n' + attributes(quoted(mapOf(m, {
            carryTrim: 0, mixWarn: 0, mltpx: 'ADD', delayPrec: 0, speedPrec: 0, flightModes: '000000000', weight: 0, offset: 0, swtch: 'NONE',
            delayUp: 0, delayDown: 0, speedUp: 0, speedDown: 0, name: '',
        })), '   ')).join('')
        + block('limitData', { min: 0, max: 0, ppmCenter: 0, offset: 0, symetrical: 0, revert: 0, curve: 0, name: '' })
        + block('logicalSw', { func: 'FUNC_NONE', def: '', andsw: 'NONE', lsPersist: 0, lsState: 0, delay: 0, duration: 0 })
        + block('customFn', {}) + block('customSwitches', {}) + block('cfsGroupOn', {})
        + 'moduleData: \n   0:\n      type: TYPE_CROSSFIRE\n      subType: 0\n      channelsStart: 0\n      channelsCount: 16\n      failsafeMode: NOT_SET\n'
        + '      mod: \n         crsf: \n            telemetryBaudrate: 0\n            crsfArmingMode: 0\n';
}

describe('known answer: a generated model against its own assignment', () => {
    for (const transmitter of ['horus', 'gx12', 'pocket']) {
        const [knob, second] = templateKnobs(TEMPLATES[transmitter]).map((e) => e.name);
        const steps = { [knob]: { steps: [OSD_ALT_1, null, OSD_ALT_2] } };
        for (const [name, options] of Object.entries({
            'stage none': { stage: 'none' },
            'stage mission': { stage: 'mission' },
            'preset maidenTuning': { preset: 'maidenTuning' },
            'preset flightNav': { preset: 'flightNav' },
            'knob in steps': { stage: 'none', knobs: steps },
            'knob in steps with preset': { preset: 'maidenTuning', knobs: second ? { [second]: { steps: [OSD_ALT_3, null] } } : steps },
        })) {
            test(`${transmitter}, ${name}`, () => {
                const wizard = wizardModel(transmitter, options);
                for (const modelText of [wizard.yaml, edgetxSpelling(wizard.yaml)]) {
                    const same = compare({ modelText, radioText: radioYml(transmitter), wizard, fc: { ranges: null } });
                    assert.deepEqual(deviations(same), []);
                    assert.equal(same.result, 'match');
                    const shown = againstFc({ modelText, radioText: radioYml(transmitter), fc: { ranges: wizard.ranges } });
                    assert.deepEqual(deviations(shown).filter((x) => !['shown', 'free'].includes(x.status)), []);
                    assert.equal(shown.result, 'reachable');
                    for (const result of [same, shown]) {
                        assert.equal(result.rows.some((r) => r.ids.includes(ARM)), true);
                        // every mode of the reference is on in some position
                        const ids = new Set(result.rows.flatMap((r) => r.ids));
                        wizard.ranges.filter((r) => r.range.start < r.range.end).forEach((r) => assert.equal(ids.has(r.id), true));
                    }
                }
            });
        }
    }

    test('what each position sends, by hand; ARM and RTH first', () => {
        const { rows } = compare();
        // -1024: CRSF 173 -> 989 us, ExpressLRS 191 -> 1000; 1024: CRSF 1811 -> 2012, 1792 -> 2000
        assert.deepEqual(rowsOf(compare({ linkChannels: 16 }), 7).map((r) => [r.where, r.us, r.ids]), [
            ['SD Up', [988, 989], [NAV_POSHOLD]], ['SD Mid', [1500, 1500], []], ['SD Down', [2011, 2012], [NAV_RTH]],
        ]);
        assert.deepEqual(rows.map((r) => r.channel).filter((ch, i, all) => all.indexOf(ch) === i), [5, 7, 6, 8, 9, 10, 11, 12]);
    });

    test('a proportional knob of the wizard: same, and different on another source', () => {
        const model = assignmentModel({ ...COMMON, transmitter: 'horus', stage: 'none', servoChannels: [8], knobs: { S1: { channel: 8 } } });
        const wizard = { transmitter: 'horus', yaml: model.edgetx.yaml, ranges: model.view.fcRanges, hasErrors: false };
        assert.match(wizard.yaml, /destCh: 7\r\n {3}srcRaw: "P1"/);
        assert.equal(compare({ modelText: wizard.yaml, wizard }).result, 'match');
        const other = compare({ modelText: replaced('srcRaw: "P1"', 'srcRaw: "SB"', wizard.yaml), wizard });
        assert.deepEqual([...new Set(deviations(other).map((r) => `${r.channel} ${r.status}`))], ['8 different']);
    });
});

describe('one changed spot is exactly that deviation', () => {
    test('ARM on the wrong switch', () => {
        const result = compare({ modelText: replaced('srcRaw: "SF"', 'srcRaw: "SH"') });
        assert.equal(result.result, 'differs');
        assert.deepEqual(short(deviations(result)), [
            [5, 'SH Pressed + SF Up', [ARM], 'different'],
            [5, 'SH Released + SF Down', [], 'none'],
        ]);
    });

    test('two switches swapped: only these two channels', () => {
        const text = HORUS.yaml.replace('"SA"', '"tmp"').replace('"SD"', '"SA"').replace('"tmp"', '"SD"');
        const result = compare({ modelText: text });
        assert.deepEqual([...new Set(deviations(result).map((r) => r.channel))], [7, 6]);
    });

    test('a channel inverted: the position triggers the other mode', () => {
        const result = compare({ modelText: replaced('   5:\r\n', '   5:\r\n      revert: 1\r\n') });
        assert.deepEqual(short(deviations(result)), [[6, 'SA Up', [MANUAL], 'different'], [6, 'SA Down', [ANGLE], 'different']]);
    });

    test('limits tighter: the position reaches its mode no more, the mode is named', () => {
        // max 30 % (stored -700) = 307 -> CRSF 992 + 245 = 1237 -> 1653 us, below MANUAL 1750
        const result = compare({ modelText: replaced('   5:\r\n', '   5:\r\n      max: -700\r\n'), linkChannels: 16 });
        assert.deepEqual(short(result.rows.filter((r) => r.status !== 'same')), [[6, 'SA Down', [], 'none']]);
        assert.deepEqual(result.rows.find((r) => r.where === 'SA Down').us, [1653, 1653]);
        assert.deepEqual(result.modes, [{ id: MANUAL, channels: [6], status: 'unreachable', level: 'error' }]);
    });

    test('several switches on one channel are combined', () => {
        const modelText = replaced(line(5, 'SA'), line(5, 'SA') + line(5, 'MAX', '   mltpx: REPL\r\n   swtch: "SD2"\r\n'));
        const wrong = deviations(compare({ modelText }));
        assert.deepEqual(short(wrong), [[6, 'SA Up + SD Down', [MANUAL], 'different'], [6, 'SA Mid + SD Down', [MANUAL], 'different']]);
        assert.deepEqual(wrong.map((r) => r.expected), [[ANGLE], []]);
    });
});

describe('against the flight controller only the flight controller counts', () => {
    const { BEEPER } = BOX;
    const range = (id, channel, start, end) => ({ id, auxChannelIndex: channel - 5, range: { start, end } });
    const verdict = (result) => [result.result, result.modes.map((m) => [m.id, m.status, m.level])];
    // Own model: ARM on SH (CH9), RTH on SB down (CH5), ANGLE on SC up and middle (CH6); SA on CH7, a flap channel
    const OWN = 'header:\n   name: Own\nmixData:\n' + [[0, 'Ail'], [1, 'Ele'], [2, 'Thr'], [3, 'Rud'], [4, 'SB'], [5, 'SC'], [6, 'SA'], [8, 'SH']]
        .map(([ch, src]) => ` -\n   destCh: ${ch}\n   srcRaw: ${src}\n   weight: 100\n`).join('');
    const OWN_RANGES = [range(ANGLE, 6, 900, 1700), range(NAV_RTH, 5, 1700, 2100), range(ARM, 9, 1700, 2100)];
    const own = (options = {}) => againstFc({ modelText: OWN, ...options, fc: { ranges: OWN_RANGES, ...options.fc } });

    test('an own model that fits the FC: no deviation; against the wizard there are some', () => {
        const result = own();
        assert.deepEqual(verdict(result), ['reachable', []]);
        assert.deepEqual(result.counts, { different: 0, open: 0 });
        assert.deepEqual(result.rows.map((r) => [r.channel, r.where, r.ids, r.expected, r.status]), [
            [9, 'SH Released', [], [], 'shown'], [9, 'SH Pressed', [ARM], [], 'shown'],
            [5, 'SB Up', [], [], 'shown'], [5, 'SB Mid', [], [], 'shown'], [5, 'SB Down', [NAV_RTH], [], 'shown'],
            [6, 'SC Up', [ANGLE], [], 'shown'], [6, 'SC Mid', [ANGLE], [], 'shown'], [6, 'SC Down', [], [], 'shown'],
            [7, 'SA', [], [], 'free'],
        ]);
        assert.equal(compare({ modelText: OWN }).result, 'differs');
    });

    test('the wizard changes nothing, byte by byte', () => {
        const all = [null, undefined, HORUS, wizardModel('pocket'), wizardModel('horus', { preset: 'flightNav' }), { ...HORUS, hasErrors: true }, { ...HORUS, yaml: 'broken', ranges: null }]
            .map((wizard) => JSON.stringify(own({ wizard })));
        assert.equal(new Set(all).size, 1);
    });

    test('ARM inverted: no "match", the table shows the position', () => {
        const result = againstFc({ modelText: replaced('   4:\r\n', '   4:\r\n      revert: 1\r\n') });
        assert.equal(result.result, 'reachable');
        assert.deepEqual(rowsOf(result, 5).map((r) => [r.where, r.ids, r.status]), [['SF Up', [ARM], 'shown'], ['SF Down', [], 'shown']]);
    });

    test('a radio without a template', () => {
        assert.deepEqual(verdict(own({ radioText: radioYml('horus', {}, 'nv14') })), ['reachable', []]);
        // its function switches and the 6-position switch are not known well enough
        const on = (src, board) => own({ modelText: OWN.replace('srcRaw: SH', `srcRaw: ${src}`), radioText: radioYml('horus', {}, board) + '   SW1:\n      type: 2POS\n' });
        assert.equal(rowsOf(on('SW1', 'nv14'), 9)[0].reason, 'CUSTOM_SWITCH');
        assert.equal(rowsOf(on('P2', 'x10'), 9)[0].reason, 'SOURCE');
    });

    test('a mode no position reaches', () => {
        const result = own({ fc: { ranges: OWN_RANGES.concat(range(BEEPER, 5, 1250, 1300)) } });
        assert.deepEqual(verdict(result), ['differs', [[BEEPER, 'unreachable', 'error']]]);
        assert.deepEqual(verdict(own({ fc: { ranges: OWN_RANGES.concat(range(BEEPER, 10, 1700, 2100)) } })), ['differs', [[BEEPER, 'unreachable', 'error']]]);
    });

    test('a mode that is on in every position: error for ARM, RTH, FAILSAFE and MANUAL, else only a note', () => {
        for (const [id, level] of [[ARM, 'error'], [NAV_RTH, 'error'], [BOX.FAILSAFE, 'error'], [MANUAL, 'error'], [ANGLE, 'info'], [BEEPER, 'info']]) {
            const others = OWN_RANGES.filter((r) => r.id !== id);
            const always = [[id, 'always', level]];
            const held = level === 'error' ? 'differs' : 'reachable';
            assert.deepEqual(own({ fc: { ranges: others.concat(range(id, 7, 900, 2100)) } }).counts, { different: level === 'error' ? 1 : 0, open: 0 });
            // one range; a channel the model does not feed (1500 us); three ranges; two channels, SA up/middle or SA middle/down
            assert.deepEqual(verdict(own({ fc: { ranges: others.concat(range(id, 7, 900, 2100)) } })), [held, always]);
            assert.deepEqual(verdict(own({ fc: { ranges: others.concat(range(id, 8, 1300, 1700)) } })), [held, always]);
            assert.deepEqual(verdict(own({ fc: { ranges: others.concat(range(id, 7, 900, 1250), range(id, 7, 1250, 1750), range(id, 7, 1750, 2100)) } })), [held, always]);
            const two = own({ modelText: `${OWN} -\n   destCh: 9\n   srcRaw: SA\n   weight: 100\n`, fc: { ranges: others.concat(range(id, 7, 900, 1700), range(id, 10, 1300, 2100)) } });
            assert.deepEqual(verdict(two), [held, always]);
            // two channels with different switches: off with SA down and SB up
            assert.deepEqual(verdict(own({ fc: { ranges: others.filter((r) => r.auxChannelIndex !== 0).concat(range(id, 7, 900, 1700), range(id, 5, 1700, 2100)) } })), ['reachable', []]);
        }
    });

    test('a second channel of the mode that is not evaluable could hold it on', () => {
        const modelText = OWN.replace('srcRaw: SA', 'srcRaw: T1');
        const ranges = OWN_RANGES.concat(range(ARM, 7, 1700, 2100));
        assert.deepEqual(verdict(own({ modelText, fc: { ranges } })), ['open', [[ARM, 'unknown', 'warn']]]);
        // without a mode on it that channel does not matter
        const free = own({ modelText });
        assert.equal(free.result, 'reachable');
        assert.deepEqual(rowsOf(free, 7).map((r) => [r.where, r.us, r.status]), [['', null, 'free']]);
    });

    test('off only where the value is near the edge: not known whether it is always on', () => {
        // SA up is 989 us, in the ExpressLRS switch modes 1000 us
        assert.deepEqual(verdict(own({ fc: { ranges: OWN_RANGES.concat(range(MANUAL, 7, 1000, 2100)) } })), ['open', [[MANUAL, 'unknown', 'warn']]]);
        // with another mode that is no question of its own, the position itself stays open
        const other = own({ fc: { ranges: OWN_RANGES.concat(range(BEEPER, 7, 1000, 2100)) } });
        assert.deepEqual([...verdict(other), other.counts.open], ['open', [], 1]);
    });

    test('a model without an RF module: said, not counted', () => {
        const module = (type) => `moduleData:\n   0:\n      type: ${type}\n`;
        for (const [text, none] of [[OWN, true], [OWN + module('TYPE_NONE'), true], [OWN + module('TYPE_CROSSFIRE'), false]]) {
            assert.deepEqual([own({ modelText: text }).noModule, own({ modelText: text }).result], [none, 'reachable']);
        }
        assert.deepEqual([compare().noModule, compare().result], [true, 'match']);
    });

    describe('a knob on a mode range', () => {
        const add = (src, weight, rest = '') => ` -\n   destCh: 7\n   srcRaw: ${src}\n   weight: ${weight}\n${rest}`;
        const knob = (lines, options = {}) => {
            const result = own({ modelText: OWN + lines, linkChannels: 16, ...options, fc: { ranges: OWN_RANGES.concat(options.range || range(BEEPER, 8, 1700, 2100)) } });
            return [result.result, result.counts.open, rowsOf(result, 8).map((r) => [r.where, r.ids, r.status, r.reason])];
        };
        const open = (found) => {
            assert.equal(found[0], 'open');
            assert.equal(found[2].some((row) => row[2] === 'unknown' && row[3] === 'EDGE'), true);
            assert.equal(found[2].some((row) => row[2] === 'passage'), false);
        };
        test('passing the border is shown and not counted', () => {
            // 1695 us from CRSF 1303 = 389 on, 1705 us in Full Res from CRSF 1320 = 410 on
            assert.deepEqual(knob(add('P1', 100)), ['reachable', 0, [
                ['S1 -100…38 %', [], 'shown', null], ['S1 38…40 %', [], 'passage', null], ['S1 40…100 %', [BEEPER], 'shown', null],
            ]]);
            // six steps of Hybrid: wider, still a passage
            assert.equal(knob(add('P1', 100), { linkChannels: 12, range: range(BEEPER, 8, 1750, 2100) })[0], 'reachable');
        });
        test('ending near the border, or most of the travel near it, stays open', () => {
            open(knob(add('P1', 39)));                                     // 399
            open(knob(add('P1', -39)));
            open(knob(add('P1', 10, '   offset: 39\n')));                  // 21 values spread over 210 positions
        });
        test('a step of the knob near the border stays open', () => {
            const ls = (a, b) => `logicalSw:\n   0:\n      func: FUNC_ANEG\n      def: "P1,${a}"\n   1:\n      func: FUNC_VPOS\n      def: "P1,${b}"\n`;
            // off, 39 % = 399 for |P1| < 31, on
            open(knob(add('P1', 100) + add('MAX', 100, '   mltpx: REPL\n   swtch: L2\n') + add('MAX', 39, '   mltpx: REPL\n   swtch: L1\n') + ls(3, 0)));
            // off on both sides of it
            open(knob(add('MIN', 100) + add('MAX', 39, '   mltpx: REPL\n   swtch: L1\n') + ls(1, 0)));
        });
        test('a mode that only fits into the transition is not skipped', () => {
            // Hybrid has no step in 1525-1550 us, Full Res has
            const result = own({ modelText: OWN + add('P1', 100), linkChannels: 12, fc: { ranges: OWN_RANGES.concat(range(BEEPER, 8, 1525, 1550)) } });
            assert.deepEqual(verdict(result), ['open', [[BEEPER, 'unknown', 'warn']]]);
        });
        test('a switch near the border stays open, with a knob beside it as well', () => {
            open(knob(add('SA', 39)));
            open(knob(add('SA', 50, '   offset: 39\n')));                  // -113, 399, 911: the middle between off and on
            open(knob(add('SA', 39) + add('P1', 100, '   mltpx: REPL\n   swtch: SB2\n')).map((x, i) => (i === 2 ? x.filter((row) => row[2] !== 'passage') : x)));
        });
        test('against the wizard', () => {
            const result = compare({ modelText: replaced('srcRaw: "SD"', 'srcRaw: "P1"') });
            assert.deepEqual([...new Set(rowsOf(result, 7).map((r) => r.status))].sort(), ['different', 'none', 'passage', 'same']);
            assert.deepEqual([result.result, result.counts.open], ['differs', 0]);
        });
    });

    test('a wrong or reversed stick is a deviation, one that is not evaluable leaves it open', () => {
        assert.equal(own({ fc: { rcmap: 'TAER' } }).result, 'differs');
        assert.equal(own({ modelText: OWN.replace('srcRaw: Ele', 'srcRaw: "!Ele"') }).result, 'differs');
        assert.equal(own({ modelText: OWN.replace('srcRaw: Ele', 'srcRaw: gv(1)') }).result, 'open');
    });
});

describe('sticks', () => {
    const statuses = (options) => compare(options).sticks.map((s) => s.status);
    test('order against rcmap', () => {
        assert.deepEqual(statuses(), ['same', 'same', 'same', 'same']);
        const result = compare({ fc: { rcmap: 'TAER' } });
        assert.equal(result.result, 'differs');
        assert.deepEqual(result.sticks.map((s) => [s.expected, s.actual, s.status]), [
            ['Thr', 'Ail', 'different'], ['Ail', 'Ele', 'different'], ['Ele', 'Thr', 'different'], ['Rud', 'Rud', 'same'],
        ]);
    });
    test('reversed, missing, taken away or through a curve is never "same"', () => {
        const ele = line(1, 'Ele');
        for (const [change, status] of [
            [line(1, '!Ele'), 'different'],
            [ele.replace('100', '-100'), 'different'],
            ['', 'different'],
            [ele.replace('100', '"GV1"'), 'unknown'],
            [ele + line(1, 'MAX', '   mltpx: REPL\r\n'), 'unknown'],
            [ele.replace('weight: 100\r\n', 'weight: 100\r\n   swtch: "SA0"\r\n'), 'unknown'],
            [ele + line(1, 'Ail'), 'unknown'],
            [ele.replace('weight', 'curve:\r\n      type: 3\r\n      value: 1\r\n   weight'), 'unknown'],
            [line(1, 'I7'), 'unknown'],
        ]) {
            assert.deepEqual(statuses({ modelText: replaced(ele, change) }), ['same', status, 'same', 'same'], change);
        }
        assert.deepEqual(statuses({ modelText: replaced('   2:\r\n', '   2:\r\n      revert: 1\r\n') }), ['same', 'same', 'different', 'same']);
        const override = { enabled: 1, operation: 38, operandAType: 0, operandAValue: 3 };
        assert.deepEqual(statuses({ fc: { conditions: [override] } }), ['same', 'same', 'unknown', 'same']);
    });
    test('through an input with rates and expo', () => {
        const expo = (rest) => ` -\r\n   mode: 3\r\n   srcRaw: Ele\r\n   chn: 1\r\n${rest}`;
        const inputs = (a, b) => replaced(line(1, 'Ele'), line(1, 'I1')) + `expoData:\r\n${a}${b}`;
        const half = expo('   weight: 50\r\n   swtch: "SA0"\r\n   curve:\r\n      type: 1\r\n      value: 30\r\n');
        assert.deepEqual(statuses({ modelText: inputs(half, expo('   weight: 100\r\n')) }), ['same', 'same', 'same', 'same']);
        assert.deepEqual(statuses({ modelText: inputs(half, '') }), ['same', 'unknown', 'same', 'same']);
        assert.deepEqual(statuses({ modelText: inputs(half, expo('   weight: -100\r\n')) }), ['same', 'unknown', 'same', 'same']);
    });
});

describe('travel of the sticks', () => {
    // [status, reason, detail, us] of CH1-4 = Ail, Ele, Thr, Rud, the same against FC and wizard
    const stick = (channel, modelText, options = {}) => {
        const [a, b] = [compare, againstFc].map((run) => run({ modelText, linkChannels: 16, ...options }));
        assert.deepEqual(a.sticks, b.sticks);
        a.sticks.filter((s) => s.channel !== channel).forEach((s) => assert.equal(s.status, 'same'));
        const s = a.sticks[channel - 1];
        assert.deepEqual([a.result, b.result], { same: ['match', 'reachable'], different: ['differs', 'differs'], unknown: ['open', 'open'] }[s.status]);
        return [s.status, s.reason, s.detail, s.us];
    };
    const limit = (index, rest) => replaced(`   ${index}:\r\n`, `   ${index}:\r\n${rest}`);
    const mixed = (index, src, weight, rest = '') => replaced(line(index, src), line(index, src, rest).replace('100', weight));

    test('full travel', () => {
        assert.deepEqual(stick(3, HORUS.yaml), ['same', null, '', [988, 2012]]);
    });
    test('throttle that never gets below min_check', () => {
        // min -70 % = -717 -> CRSF 992 - 573 = 419 -> 1142 us
        assert.deepEqual(stick(3, limit(2, '      min: 300\r\n')).slice(0, 3), ['different', 'THROTTLE_LOW', 1142]);
        assert.equal(stick(3, limit(2, '      min: 300\r\n'), { fc: { minCheck: 1142 } })[0], 'different');
        assert.equal(stick(3, limit(2, '      min: 300\r\n'), { fc: { minCheck: 1143 } })[0], 'same');
        // -80 % = -819 -> CRSF 337 -> 1091 us
        assert.equal(stick(3, limit(2, '      min: 200\r\n'))[0], 'same');
        assert.equal(stick(3, limit(2, '      min: 200\r\n'), { fc: { minCheck: 1050 } })[0], 'different');
        // 1 % around 100 %: the low end is 1024 - 10 = 1014 -> CRSF 1803 -> 2007 us
        assert.deepEqual(stick(3, mixed(2, 'Thr', '1', '   offset: 100\r\n')).slice(0, 3), ['different', 'THROTTLE_LOW', 2007]);
    });
    test('a stick that stands still or only goes one way', () => {
        for (const [ch, index] of [[1, 0], [2, 1], [4, 3]]) {
            assert.deepEqual(stick(ch, limit(index, '      min: 1000\r\n      max: -1000\r\n')).slice(0, 3), ['different', 'TRAVEL', '1500 / 1500 / 1500']);
        }
        assert.deepEqual(stick(2, limit(1, '      min: 1000\r\n')).slice(0, 3), ['different', 'TRAVEL', '1500 / 1500 / 2012']);
        assert.deepEqual(stick(2, limit(1, '      max: -1000\r\n')).slice(0, 3), ['different', 'TRAVEL', '989 / 1500 / 1500']);
        // throttle, down but hardly up: 10 % (102.4) around -90 % (-922) = -1024, -922, -820 -> CRSF 173, 255, 336
        assert.deepEqual(stick(3, mixed(2, 'Thr', '10', '   offset: -90\r\n')).slice(0, 3), ['different', 'TRAVEL', '989 / 1040 / 1090']);
        // half power is a choice: -1024, -512, 0
        assert.equal(stick(3, mixed(2, 'Thr', '50', '   offset: -50\r\n'))[0], 'same');
    });
    test('rates: 30 % is one, 15 % is none; in every position of the switch', () => {
        // 307 -> CRSF 992 -+ 245 -> 1347, 1653 us
        assert.deepEqual(stick(1, mixed(0, 'Ail', '30')), ['same', null, '', [1347, 1653]]);
        assert.equal(stick(1, mixed(0, 'Ail', '15'))[1], 'TRAVEL');
        const low = (weight) => replaced(line(0, 'Ail'), line(0, 'Ail') + line(0, 'Ail', '   mltpx: REPL\r\n   swtch: "SA2"\r\n').replace('100', weight));
        assert.equal(stick(1, low('50'))[0], 'same');
        assert.equal(stick(1, low('10'))[1], 'TRAVEL');
    });
    test('off centre', () => {
        // 8 % = 82 -> CRSF 1057 -> 1541 us; 10 % = 102 -> 1073 -> 1551 us
        assert.equal(stick(4, mixed(3, 'Rud', '100', '   offset: 8\r\n'))[0], 'same');
        assert.deepEqual(stick(4, mixed(3, 'Rud', '100', '   offset: 10\r\n')).slice(0, 3), ['different', 'TRAVEL', '1040 / 1551 / 2012']);
    });
    test('trims as stored in the file', () => {
        const trim = (index, value, rest = '') => `${HORUS.yaml}flightModeData:\r\n   0:\r\n      trim:\r\n         ${index}:\r\n            value: ${value}\r\n            mode: 0\r\n${rest}`;
        // 20 steps = 40 -> 1520 us; 100 = 200 -> CRSF 1152 -> 1600 us; order in the file Rud, Ele, Thr, Ail
        assert.equal(stick(1, trim(3, 20))[0], 'same');
        assert.deepEqual(stick(1, trim(3, 100)).slice(0, 3), ['different', 'TRAVEL', '1089 / 1600 / 2012']);
        assert.equal(stick(4, trim(0, -100))[1], 'TRAVEL');
        assert.equal(stick(1, trim(3, 100).replace('mode: 0', 'mode: 31'))[0], 'same');
        assert.equal(stick(1, trim(3, 100).replace(line(0, 'Ail'), line(0, 'Ail', '   carryTrim: 1\r\n')))[0], 'same');
        // an inverted source takes its trim with it
        assert.deepEqual(stick(1, trim(3, 100).replace(line(0, 'Ail'), line(0, '!Ail').replace('100', '-100')))[2], '1089 / 1600 / 2012');
        // throttle idle only: the trim in its middle lifts the low end by 256: -768 -> CRSF 378 -> 1117 us
        assert.deepEqual(stick(3, trim(2, 0, 'thrTrim: 1\r\n')).slice(0, 3), ['different', 'THROTTLE_LOW', 1117]);
        assert.deepEqual(stick(3, trim(2, -128, 'thrTrim: 1\r\n')), ['same', null, '', [988, 2012]]);
        assert.deepEqual(compare({ modelText: trim(2, -128, 'thrTrim: 1\r\nthrTrimSw: 1\r\n') }).sticks.map((s) => s.reason), ['TRIM', 'TRIM', 'TRIM', 'TRIM']);
        // another flight mode with a trim of its own
        const second = (mode) => trim(3, 0, `   1:\r\n      swtch: "SA2"\r\n      trim:\r\n         3:\r\n            value: 300\r\n            mode: ${mode}\r\n`);
        assert.equal(stick(1, second(0))[0], 'same');
        assert.deepEqual(stick(1, second(2)).slice(0, 2), ['unknown', 'FLIGHT_MODE']);
    });
    test('through an input: its trim, expo between the ends', () => {
        const input = (rest, tail = '') => `${replaced(line(1, 'Ele'), line(1, 'I1', tail))}expoData:\r\n -\r\n   mode: 3\r\n   srcRaw: Ele\r\n   chn: 1\r\n${rest}`
            + 'flightModeData:\r\n   0:\r\n      trim:\r\n         1:\r\n            value: 100\r\n         4:\r\n            value: -100\r\n';
        const full = '   weight: 100\r\n';
        assert.equal(stick(2, input(full))[2], '1089 / 1600 / 2012');
        assert.equal(stick(2, input(full + '   carryTrim: -5\r\n'))[2], '989 / 1400 / 1912');
        assert.equal(stick(2, input(full + '   carryTrim: 1\r\n'))[0], 'same');
        // +-512, expo 50: (512^3 * 128 / 2^20 + 128 * 512 + 128) / 256 = 320 -> CRSF 992 -+ 256 -> 1340, 1660 us; expo -50: 1024 - 320 = 704
        // -> CRSF 429 (Full Res 428), 1555 -> 1148, 1852 us
        const curve = (k) => `   curve:\r\n      type: 1\r\n      value: ${k}\r\n`;
        const half = '   weight: 50\r\n   trimSource: 1\r\n';
        assert.deepEqual(stick(2, input(half, curve(50)))[3], [1340, 1660]);
        assert.deepEqual(stick(2, input(half, curve(-50)))[3], [1148, 1852]);
    });
    test('not computed is not evaluable', () => {
        assert.deepEqual(stick(2, mixed(1, 'Ele', '100', '   speedUp: 5\r\n')).slice(0, 2), ['unknown', 'TIME']);
        assert.deepEqual(stick(2, mixed(1, 'Ele', '100', '   curve:\r\n      type: 3\r\n      value: 1\r\n')).slice(0, 2), ['unknown', 'CURVE']);
        assert.deepEqual(stick(2, limit(1, '      curve: 1\r\n')).slice(0, 2), ['unknown', 'CURVE']);
        assert.deepEqual(stick(2, limit(1, '      max: 1020\r\n')).slice(0, 2), ['unknown', 'GVAR']);
        assert.deepEqual(stick(2, limit(1, '      min: -500\r\n      max: 500\r\n')).slice(0, 2), ['unknown', 'PULSE']);
        const by = (def) => `${replaced(line(1, 'Ele'), line(1, 'Ele') + line(1, 'Ele', '   mltpx: REPL\r\n   swtch: "L1"\r\n'))}logicalSw:\r\n   0:\r\n      func: FUNC_VPOS\r\n      def: "${def}"\r\n`;
        assert.deepEqual(stick(2, by('Ele,50')).slice(0, 2), ['unknown', 'STICK']);
        assert.equal(stick(2, by('SA,50'))[0], 'same');
    });
});

describe('not evaluable is never "same", unreachable or "match"', () => {
    const logical = (func, def, rest = '') => `logicalSw:\r\n   0:\r\n      func: ${func}\r\n      def: "${def}"\r\n${rest}`;
    const armBy = (src, extra = '') => replaced('srcRaw: "SF"', `srcRaw: "${src}"`) + extra;
    const cases = {
        MEMORY: armBy('ls(1)', logical('FUNC_STICKY', 'SF2,SF0')),
        'MEMORY ': armBy('ls(1)', logical('FUNC_EDGE', 'SF2,0,<')),
        'MEMORY  ': armBy('ls(1)', logical('FUNC_TIMER', '10,10')),
        TIME: armBy('ls(1)', logical('FUNC_AND', 'SF2,NONE', '      delay: 5\r\n')),
        LOOP: armBy('ls(1)', logical('FUNC_AND', 'L2,SF2', '   1:\r\n      func: FUNC_AND\r\n      def: "L1,SF2"\r\n')),
        'LOOP ': armBy('ch(4)'),
        TELEMETRY: armBy('tele(1)'),
        LUA: armBy('lua(0,1)'),
        TRIM: armBy('T1'),
        STICK: armBy('Thr'),
        TRAINER: armBy('tr(1)'),
        SOURCE: armBy('NewThing'),
        OVERRIDE: HORUS.yaml + 'customFn:\r\n   0:\r\n      swtch: "SA2"\r\n      func: OVERRIDE_CHANNEL\r\n      def: "4,100,1"\r\n',
        GVAR_CHANGED: armBy('gv(0)', 'customFn:\r\n   0:\r\n      swtch: "SA2"\r\n      func: ADJUST_GVAR\r\n      def: "0,IncDec,10,1"\r\n'),
        GVAR: replaced('   4:\r\n', '   4:\r\n      max: 1020\r\n'),
        CURVE: replaced('   4:\r\n', '   4:\r\n      curve: 1\r\n'),
        LIMITS: replaced('   4:\r\n', '   4:\r\n      ppmCenter: 20\r\n'),
        'TIME ': replaced(line(4, 'SF'), line(4, 'SF', '   delayUp: 5\r\n')),
        'TIME  ': replaced(line(4, 'SF'), line(4, 'SF', '   flightModes: 010000000\r\n')) + 'flightModeData:\r\n   1:\r\n      swtch: "SA2"\r\n      fadeIn: 5\r\n',
        ARM_SWITCH: HORUS.yaml + 'moduleData:\r\n   0:\r\n      type: TYPE_CROSSFIRE\r\n      mod:\r\n         crsf:\r\n            crsfArmingMode: 1\r\n',
    };
    for (const [code, modelText] of Object.entries(cases)) {
        test(`ARM: ${code}`, () => {
            const result = compare({ modelText });
            assert.equal(result.state, 'done', JSON.stringify(result));
            assert.notEqual(result.result, 'match');
            const fc = againstFc({ modelText });
            assert.equal(fc.result, 'open');
            for (const r of [result, fc]) {
                assert.deepEqual(rowsOf(r, 5).map((row) => [row.status, row.reason, row.ids]), [['unknown', code.trim(), [ARM]]]);
                assert.deepEqual(r.modes, [{ id: ARM, channels: [5], status: 'unknown', level: 'warn' }]);
                assert.equal(r.rows.filter((row) => row.channel !== 5).every((row) => ['same', 'shown', 'free'].includes(row.status)), true);
            }
        });
    }

    test('ARM: an input that keeps its last value, only where it does', () => {
        const modelText = armBy('I4', 'expoData:\r\n -\r\n   mode: 3\r\n   srcRaw: SF\r\n   chn: 4\r\n   weight: 100\r\n   swtch: "SA0"\r\n');
        const [result, fc] = [compare({ modelText }), againstFc({ modelText })];
        assert.deepEqual([result.result, fc.result], ['open', 'open']);
        assert.deepEqual(rowsOf(fc, 5).map((r) => [r.where, r.us && r.us[0], r.status, r.reason, r.ids]), [
            ['SA Up + SF Up', 989, 'shown', null, []], ['SA Mid/Down', null, 'unknown', 'INPUT_HOLD', [ARM]], ['SA Up + SF Down', 2000, 'shown', null, [ARM]],
        ]);
        assert.equal(rowsOf(result, 5).filter((r) => r.status === 'unknown').every((r) => r.reason === 'INPUT_HOLD' && r.us === null), true);
    });

    test('the same elsewhere in the file does not matter', () => {
        const modelText = HORUS.yaml + logical('FUNC_STICKY', 'SF2,SF0')
            + 'customFn:\r\n   0:\r\n      swtch: "SA2"\r\n      func: OVERRIDE_CHANNEL\r\n      def: "20,100,1"\r\n';
        assert.equal(compare({ modelText }).result, 'match');
    });

    test('a special function of the radio settings overrides channels as well', () => {
        const radioText = radioYml('horus') + 'customFn: \n   0:\n      swtch: "ON"\n      func: OVERRIDE_CHANNEL\n      def: "4,100,1"\n';
        assert.equal(rowsOf(compare({ radioText }), 5)[0].reason, 'OVERRIDE');
    });

    test('a switch of another type on the radio than in the template', () => {
        const result = compare({ radioText: radioYml('horus', { SD: '2POS' }) });
        assert.equal(result.result, 'open');
        assert.deepEqual(rowsOf(result, 7).map((r) => [r.status, r.reason, r.detail]), [['unknown', 'TEMPLATE_TYPE', 'SD']]);
        assert.equal(rowsOf(compare({ radioText: 'board: x10\n' }), 5)[0].reason, 'SWITCH_TYPE');
    });

    test('FC: overridden channel, AND between ranges, channel the link does not carry', () => {
        const override = { enabled: 1, operation: 38, operandAType: 0, operandAValue: 7 };
        assert.deepEqual(rowsOf(compare({ fc: { conditions: [override] } }), 7).map((r) => r.reason), ['FC_OVERRIDE']);
        assert.deepEqual(overriddenChannels([override, { ...override, enabled: 0, operandAValue: 8 }, { ...override, operation: 1 }]), [7]);
        assert.equal(overriddenChannels([{ ...override, operandAType: 4 }]), null);
        assert.equal(compare({ fc: { conditions: [{ ...override, operandAType: 4 }] } }).rows.every((r) => r.status === 'unknown'), true);

        assert.equal(compare({ fc: { rangeLogic: 'AND' } }).result, 'match');
        const ranges = HORUS.ranges.concat({ id: ARM, auxChannelIndex: 1, range: { start: 900, end: 1250 } });
        const and = againstFc({ fc: { rangeLogic: 'AND', ranges } });
        assert.deepEqual([5, 6].map((ch) => rowsOf(and, ch)[0].reason), ['RANGE_LOGIC', 'RANGE_LOGIC']);

        const eight = compare({ linkChannels: 8 });
        assert.equal(eight.result, 'open');
        assert.deepEqual(eight.rows.filter((r) => r.status !== 'same').map((r) => [r.channel, r.reason]), [[9, 'LINK'], [10, 'LINK'], [12, 'LINK']]);
    });

    test('near the edge of a range through the ExpressLRS steps', () => {
        // 50 % = 512 -> CRSF 1401 -> 1756 us, Full Res 1400 -> 1755; Hybrid CH7 bin 4 = 1351 -> 1725 us
        const modelText = replaced(line(6, 'SD'), line(6, 'SD').replace('100', '50'));
        const full = compare({ modelText, linkChannels: 16 });
        assert.deepEqual(rowsOf(full, 7).find((r) => r.where === 'SD Down').us, [1755, 1756]);
        assert.deepEqual(rowsOf(full, 7).find((r) => r.where === 'SD Down').ids, [NAV_RTH]);
        const down = rowsOf(compare({ modelText }), 7).find((r) => r.where === 'SD Down');
        assert.deepEqual([down.us[0], down.status, down.reason], [1725, 'unknown', 'EDGE']);
        // the plain value itself on the edge
        const ranges = HORUS.ranges.map((r) => (r.id === NAV_RTH ? { ...r, range: { start: 2000, end: 2100 } } : r));
        assert.equal(rowsOf(againstFc({ fc: { ranges } }), 7).find((r) => r.where === 'SD Down').reason, 'EDGE');
    });

    test('a value INAV ignores', () => {
        // 150 %: limits +-150 %, but the mixer stops at 100 % -> 1536 -> CRSF 1984 (limit) -> 2120 us
        const modelText = replaced('   4:\r\n', '   4:\r\n      min: -500\r\n      max: 500\r\n');
        assert.equal(rowsOf(compare({ modelText, linkChannels: 16 }), 5).find((r) => r.where === 'SF Down').reason, 'PULSE');
    });
});

describe('nothing is compared against data that is not there', () => {
    const code = (options) => {
        const result = compare(options);
        assert.equal(result.state, 'blocked');
        assert.equal(result.result, undefined);
        return result.code;
    };
    test('FC ranges, rcmap, logic conditions, range logic not read', () => {
        [{ ranges: null }, { ranges: [] }, { rcmap: null }, { conditions: null }, { rangeLogic: null }].forEach((fc) => assert.equal(code({ reference: 'fc', fc }), 'FC_UNREAD'));
        assert.equal(code({ fc: { rcmap: null } }), 'FC_UNREAD');
        const empty = HORUS.ranges.map((r) => ({ ...r, range: { start: 900, end: 900 } }));
        assert.equal(code({ reference: 'fc', fc: { ranges: empty } }), 'NO_MODES');
    });
    test('unreadable files and modules', () => {
        assert.equal(code({ modelText: '' }), 'MODEL_UNREADABLE');
        assert.equal(code({ modelText: 'mixData:\n\u0000\u0001' }), 'MODEL_UNREADABLE');
        assert.equal(code({ radioText: 'x' }), 'RADIO_UNREADABLE');
        assert.equal(code({ modelText: HORUS.yaml + 'moduleData:\r\n   0:\r\n      type: TYPE_XJT_PXX1\r\n' }), 'MODEL_NOT_EVALUABLE');
        assert.equal(code({ modelText: 'mixData: 5\n' }), 'MODEL_NOT_EVALUABLE');
    });
    test('against the wizard: no template, another radio, errors', () => {
        assert.equal(code({ radioText: radioYml('horus', {}, 'nv14') }), 'NO_TEMPLATE');
        assert.equal(code({ wizard: null }), 'OTHER_RADIO');
        assert.equal(code({ wizard: wizardModel('pocket') }), 'OTHER_RADIO');
        assert.equal(code({ wizard: { ...HORUS, hasErrors: true } }), 'WIZARD_ERRORS');
    });
    test('the model is sent from another first channel', () => {
        const result = compare({ modelText: HORUS.yaml + 'moduleData:\r\n   0:\r\n      type: TYPE_CROSSFIRE\r\n      channelsStart: 1\r\n' });
        assert.equal(result.result, 'differs');
        assert.deepEqual(result.sticks.slice(0, 3).map((s) => s.actual), ['Ele', 'Thr', 'Rud']);
        assert.deepEqual(moduleLink(parseEdgetxYaml('header:\n   name: x\n')), { start: 0, armSwitch: false, none: true });
    });
});

describe('evaluation, values by hand', () => {
    const RADIO = parseEdgetxYaml('board: x10\nswitchConfig:\n   SA:\n      type: 3POS\n   SF:\n      type: 2POS\n   SH:\n      type: TOGGLE\n');
    const evaluator = (text, board = 'x10') => createEvaluator({ model: parseEdgetxYaml(text), radio: RADIO, board });
    const mix = (src, rest = '') => ` -\n   destCh: 4\n   srcRaw: ${src}\n${rest}`;
    const weight = (n) => `   weight: ${n}\n`;
    const values = (text, states = [{ SA: 0 }, { SA: 1 }, { SA: 2 }]) => {
        const channel = evaluator(text).channel(5);
        return states.map((state) => channel.output(state));
    };
    test('weight, offset, inverted source', () => {
        assert.deepEqual(values('mixData:\n' + mix('SA', weight(50) + '   offset: 25\n')), [-256, 256, 768]);
        assert.deepEqual(values('mixData:\n' + mix('"!SA"', weight(100))), [1024, 0, -1024]);
        assert.deepEqual(values('mixData:\n' + mix('SA')), [0, 0, 0]);      // weight left out = 0
    });
    test('an inverted channel: lost in a mix (mixer.cpp:924-941), kept in an input and a logical switch', () => {
        const helper = ' -\n   destCh: 7\n   srcRaw: SA\n   weight: 100\n';
        assert.deepEqual(values('mixData:\n' + mix('ch(7)', weight(100)) + helper), [-1024, 0, 1024]);
        for (const text of [mix('"!ch(7)"', weight(100)) + helper, helper.replace('7', '2') + mix('"!ch(2)"', weight(100))]) {
            assert.throws(() => values('mixData:\n' + text), (e) => e instanceof Unevaluable && e.reason === 'SOURCE' && e.detail.startsWith('!ch('));
        }
        const expo = 'expoData:\n -\n   srcRaw: "!ch(7)"\n   chn: 3\n   mode: 3\n   weight: 100\n';
        assert.deepEqual(values('mixData:\n' + mix('I3', weight(100)) + helper + expo), [1024, 0, -1024]);
        const logic = 'logicalSw:\n   0:\n      func: FUNC_VPOS\n      def: "!ch(7),50"\n';
        assert.deepEqual(values('mixData:\n' + mix('ls(1)', weight(100)) + helper + logic), [1024, -1024, -1024]);
    });
    test('multiplex: the first line ignores it, ADD, MUL, REPL; inactive lines are skipped', () => {
        const max = mix('MAX', weight(50) + '   mltpx: MUL\n');             // 512
        assert.deepEqual(values('mixData:\n' + max), [512, 512, 512]);
        assert.deepEqual(values('mixData:\n' + max + mix('SA', weight(25))), [256, 512, 768]);
        assert.deepEqual(values('mixData:\n' + max + mix('SA', weight(50) + '   mltpx: MUL\n')), [-256, 0, 256]);
        assert.deepEqual(values('mixData:\n' + max + mix('SA', weight(100) + '   mltpx: REPL\n   swtch: "!SA1"\n')), [-1024, 512, 1024]);
    });
    test('limits: end points, offset, symmetrical, reversed', () => {
        const out = (limit) => values('mixData:\n' + mix('SA', weight(100)) + `limitData:\n   4:\n${limit}`);
        assert.deepEqual(out('      min: 500\n      max: -250\n'), [-512, 0, 768]);
        assert.deepEqual(out('      offset: 250\n'), [-1024, 256, 1024]);
        assert.deepEqual(out('      offset: 250\n      symetrical: 1\n'), [-768, 256, 1024]);
        assert.deepEqual(out('      min: 500\n      revert: 1\n'), [512, 0, -1024]);
        // symmetrical is a build option, not looked up for every board
        const text = 'mixData:\n' + mix('SA', weight(100)) + 'limitData:\n   4:\n      offset: 250\n      symetrical: 1\n';
        assert.throws(() => evaluator(text, 'nv14').channel(5), (e) => e instanceof Unevaluable && e.reason === 'LIMITS');
    });
    test('the CRSF centre is moved by the position in the link, not by the model channel', () => {
        const text = 'mixData:\n' + [0, 4, 12].map((ch) => ` -\n   destCh: ${ch}\n   srcRaw: ${ch ? 'SA' : 'Ail'}\n   weight: 100\n`).join('');
        const at = (index, start) => createEvaluator({ model: parseEdgetxYaml(`${text}limitData:\n   ${index}:\n      ppmCenter: -400\n`), radio: RADIO, board: 'x10', start });
        const limits = (e) => e instanceof Unevaluable && e.reason === 'LIMITS';
        assert.throws(() => at(4, 8).channel(13), limits);          // CH5 of the link = model CH13, centre of index 4
        assert.deepEqual([0, 1, 2].map((SA) => at(12, 8).channel(13).output({ SA })), [-1024, 0, 1024]);
        assert.throws(() => at(4, 0).channel(5), limits);
        const modelText = replaced('mixData:', 'moduleData:\r\n   0:\r\n      type: TYPE_CROSSFIRE\r\n      channelsStart: 8\r\nmixData:',
            HORUS.yaml.replace(/destCh: (\d+)/g, (m, ch) => `destCh: ${Number(ch) + 8}`).replace(/limitData[^]*/, 'limitData:\r\n   6:\r\n      ppmCenter: -400\r\n   2:\r\n      ppmCenter: 5\r\n'));
        const result = compare({ modelText });
        assert.deepEqual(deviations(result).filter((x) => x.channel).map((x) => [x.channel, x.status, x.reason]), [[7, 'unknown', 'LIMITS'], [3, 'unknown', 'LIMITS']]);
    });
    test('old inputs: carryTrim is the trim source (0 = its stick, 1 = none, -n = trim n)', () => {
        const at = (rest) => values(`mixData:\n${mix('I3', weight(100))}expoData:\n -\n   srcRaw: SA\n   mode: 3\n   chn: 3\n   weight: 100\n${rest}`);
        ['', '   carryTrim: 0\n', '   carryTrim: 1\n', '   trimSource: 1\n', '   carryTrim: 1\n   trimSource: 1\n'].forEach((rest) => assert.deepEqual(at(rest), [-1024, 0, 1024]));
        const reason = (code) => (e) => e instanceof Unevaluable && e.reason === code;
        ['   carryTrim: -5\n', '   trimSource: -1\n'].forEach((rest) => assert.throws(() => at(rest), reason('TRIM'), rest));
        ['   carryTrim: 0\n   trimSource: 1\n', '   carryTrim: 60\n', '   trimSource: 59\n'].forEach((rest) => assert.throws(() => at(rest), reason('UNKNOWN'), rest));
    });
    test('numbers wider than their field and fields in another order are not guessed', () => {
        const base = 'mixData:\n' + mix('SA', weight(100));
        const input = (rest) => `mixData:\n${mix('I3', weight(100))}expoData:\n -\n   srcRaw: SA\n   weight: 100\n${rest}`;
        const good = input('   mode: 3\n   chn: 3\n');
        assert.deepEqual(values(good), [-1024, 0, 1024]);
        const logic = (block) => `mixData:\n${mix('ls(1)', weight(100))}logicalSw:\n   0:\n${block}`;
        assert.deepEqual(values(logic('      func: FUNC_AND\n      def: "SA2,ON"\n')), [-1024, -1024, 1024]);
        for (const text of [
            base + 'limitData:\n   4:\n      revert: 2\n',            // stored as 0
            base + 'limitData:\n   4:\n      symetrical: 2\n',
            base + ' -\n   destCh: 36\n   srcRaw: MAX\n   weight: 100\n', // stored as 4
            input('   mode: 7\n   chn: 3\n'),
            good + ' -\n   srcRaw: MAX\n   weight: 100\n   mode: 3\n   chn: 35\n',
            good.replace('expoData:\n', 'expoData:\n -\n   srcRaw: SA\n   chn: 1\n   mode: 4\n'),   // stored as 0, ends the list
            logic('      def: "SA2,ON"\n      func: FUNC_AND\n'),      // read as a comparison of two sources
        ]) {
            assert.throws(() => values(text), (e) => e instanceof Unevaluable && e.reason === 'UNKNOWN', text);
        }
        assert.throws(() => values('mixData:\n -\n   destCh: 4\n   srcRaw: SA \n   weight: 100\n'), (e) => e instanceof Unevaluable && e.reason === 'SOURCE');
        assert.throws(() => values('mixData:\n' + mix('ch(32)', weight(100))), (e) => e instanceof Unevaluable && e.reason === 'SOURCE');
        const fn = (block) => evaluator(`${base}customFn:\n   0:\n      swtch: "SA2"\n${block}`).channel(5);
        fn('      func: OVERRIDE_CHANNEL\n      def: "20,100,1"\n');
        assert.throws(() => fn('      def: "20,100,1"\n      func: OVERRIDE_CHANNEL\n'), (e) => e instanceof Unevaluable && e.reason === 'OVERRIDE');
        assert.throws(() => fn('      def: "sticks,1"\n      func: TRAINER\n'), (e) => e instanceof Unevaluable && e.reason === 'TRAINER');
    });
    test('inputs: weight, offset, side, first active line wins', () => {
        const expo = (rest) => ` -\n   srcRaw: SA\n   chn: 3\n${rest}`;
        const head = 'mixData:\n' + mix('I3', weight(100)) + 'expoData:\n';
        assert.deepEqual(values(head + expo('   mode: 3\n   weight: 50\n   offset: 10\n')), [-410, 102, 614]);
        assert.deepEqual(values(head + expo('   mode: 2\n   weight: 100\n')), [0, 0, 1024]);
        assert.deepEqual(values(head + expo('   mode: 3\n   weight: 25\n   swtch: SA2\n') + expo('   mode: 3\n   weight: 100\n')), [-1024, 0, 256]);
    });
    test('logical switches without memory', () => {
        const ls = (func, def, rest = '') => values(`mixData:\n${mix('ls(1)', weight(100))}logicalSw:\n   0:\n      func: ${func}\n      def: "${def}"\n${rest}`)
            .map((v) => v > 0);
        assert.deepEqual(ls('FUNC_AND', '!SA0,!SA1'), [false, false, true]);
        assert.deepEqual(ls('FUNC_OR', 'SA0,SA1'), [true, true, false]);
        assert.deepEqual(ls('FUNC_XOR', 'SA0,ON'), [false, true, true]);
        assert.deepEqual(ls('FUNC_VPOS', 'SA,0'), [false, false, true]);
        assert.deepEqual(ls('FUNC_VNEG', 'SA,50'), [true, true, false]);
        assert.deepEqual(ls('FUNC_APOS', 'SA,50'), [true, false, true]);
        assert.deepEqual(ls('FUNC_ANEG', 'SA,50'), [false, true, false]);
        assert.deepEqual(ls('FUNC_VEQUAL', 'SA,100'), [false, false, true]);
        assert.deepEqual(ls('FUNC_GREATER', 'SA,MIN'), [false, true, true]);
        assert.deepEqual(ls('FUNC_OR', 'SA0,SA1', '      andsw: "!SA1"\n'), [true, false, false]);
    });
    test('older file without semver: S1, LS, RS, unquoted, fields left out, dash in front of the key', () => {
        const old = (src) => evaluator(`header:\n  name: Old one\nmixData:\n  - weight: 100\n    srcRaw: ${src}\n    destCh: 4\n`).channel(5);
        for (const [name, id] of [['S1', 'P1'], ['S2', 'P3'], ['LS', 'SL1'], ['RS', 'SL2'], ['SL1', 'SL1']]) {
            assert.deepEqual(old(name).controls.map((c) => c.id), [id]);
            assert.equal(old(name).output({ [id]: -300 }), -300);
        }
        // S1 is no name of the GX12 and no one looked up for other boards
        assert.throws(() => evaluator('mixData:\n' + mix('S1', weight(100)), 'gx12').channel(5), (e) => e instanceof Unevaluable && e.reason === 'MIX_END');
    });
    test('an old file on the radio, whole comparison', () => {
        const modelText = 'header:\n  name: Old\nmixData:\n' + ['Ail', 'Ele', 'Thr', 'Rud', 'SF', 'SA', 'SD', 'SB', 'SC', 'SE', 'SG', 'SH']
            .map((src, i) => `  - destCh: ${i}\n    srcRaw: ${src}\n    weight: 100\n`).join('');
        assert.equal(compare({ modelText }).result, 'match');
        const knob = compare({ modelText: modelText.replace('srcRaw: SF', 'srcRaw: LS') });
        assert.equal(rowsOf(knob, 5).some((r) => r.where.startsWith('LS ') && r.status === 'different'), true);
    });
    test('a source the radio does not know counts by channel, not by its place in the file', () => {
        const row = (destCh, src) => ` -\n   destCh: ${destCh}\n   srcRaw: ${src}\n   weight: 100\n`;
        const model = parseEdgetxYaml('mixData:\n' + row(0, 'Ail') + row(4, 'SA') + row(6, 'SC') + row(5, 'SL1'));
        const on = (board) => createEvaluator({ model, radio: parseEdgetxYaml(radioYml(board === 'x10' ? 'horus' : board)), board });
        const lost = (e) => e instanceof Unevaluable && e.reason === 'MIX_END';
        assert.throws(() => on('pocket').channel(7), lost);
        assert.throws(() => on('pocket').channel(6), lost);
        assert.deepEqual(on('pocket').channel(5).controls.map((c) => c.id), ['SA']);
        assert.deepEqual(on('x10').channel(7).controls.map((c) => c.id), ['SC']);
    });
    test('a source the radio does not know: without a colour display the mixer stops there (mixer.cpp:867-872)', () => {
        const row = (destCh, src) => ` -\n   destCh: ${destCh}\n   srcRaw: ${src}\n   weight: 100\n`;
        const reasons = (transmitter, src, board) => {
            const model = `mixData:\n${row(0, 'Ail') + row(4, 'SC') + row(5, src) + row(6, 'SB') + row(7, 'Thr') + row(8, 'ch(6)') + row(9, 'ch(4)').replace('9', '3')}`;
            const e = createEvaluator({ model: parseEdgetxYaml(model), radio: parseEdgetxYaml(radioYml(transmitter, {}, board)), board: board || BOARDS[transmitter] });
            const why = (fn) => {
                try {
                    fn();
                    return '';
                } catch (err) {
                    return err.reason;
                }
            };
            return [...[5, 6, 7, 9].map((ch) => why(() => e.channel(ch))), ...[1, 8].map((ch) => why(() => e.stick(ch)))];
        };
        const [END, SOURCE] = ['MIX_END', 'SOURCE'];
        const stopped = ['', END, END, END, '', END];
        ['SL1', 'P3', 'P2', 'SH', 'NONE', '""', 'EXT1', 'GR1', 'SW1', 'I32', 'ls(65)', 'ch(32)', 'NewThing'].forEach((src) => assert.deepEqual(reasons('pocket', src), stopped, src));
        ['SL5', 'SL3', 'P3'].forEach((src) => assert.deepEqual(reasons('gx12', src), stopped, src));
        ['P1', 'S1', 'SL5', 'NewThing'].forEach((src) => assert.deepEqual(reasons('horus', src, 'nv14'), stopped, src));
        // known sources do not stop it, computed or not
        ['P1', 'POT1', '"!SB"', 'MAX'].forEach((src) => assert.deepEqual(reasons('pocket', src), ['', '', '', '', '', ''], src));
        assert.deepEqual(reasons('pocket', 'gv(0)'), ['', '', '', '', '', '']);
        assert.deepEqual(reasons('pocket', 'T1'), ['', 'TRIM', '', '', '', '']);
        ['SL1', 'SL2', 'P2', 'SW3'].forEach((src) => assert.equal(reasons('gx12', src)[2], '', src));
        // with a colour display only the line itself is lost
        ['SL5', 'P4', 'EXT3', 'NewThing', 'NONE'].forEach((src) => assert.deepEqual(reasons('horus', src), ['', SOURCE, '', '', '', ''], src));
    });
    test('knobs of a board that is not looked up: only those its radio.yml lists', () => {
        const radio = parseEdgetxYaml(radioYml('horus', {}, 'nv14') + 'potsConfig:\n   P1:\n      type: with_detent\n   P2:\n      type: multipos_switch\n');
        const at = (src) => createEvaluator({ model: parseEdgetxYaml('mixData:\n' + mix(src, weight(100))), radio, board: 'nv14' }).channel(5);
        assert.equal(at('P1').output({ P1: 77 }), 77);
        assert.throws(() => at('P2'), Unevaluable);
        assert.throws(() => at('P3'), Unevaluable);
    });
    test('GX12: the six buttons are one group, a group that can be off has one state more', () => {
        const wizard = wizardModel('gx12');
        const at = (yaml) => createEvaluator({ model: parseEdgetxYaml(yaml), radio: parseEdgetxYaml(radioYml('gx12')), board: 'gx12' }).control('GR1').positions.map((p) => p.label);
        assert.deepEqual(at(wizard.yaml), ['1', '2', '3', '4', '5', '6']);
        assert.deepEqual(at(replaced('v: 1', 'v: 0', wizard.yaml)), ['1', '2', '3', '4', '5', '6', 'Off']);
        assert.throws(() => at(wizard.yaml.slice(0, wizard.yaml.indexOf('customSwitches:'))), Unevaluable);
    });
});

// Own models: CH5 (or CH6) is MAX with a global variable as weight, as many models put their flight modes on one channel.
// By hand, default limits: 90 % -> weight 2304 -> 235930 -> 922; 60 % -> 614; 30 % -> 307; 100 % -> 1024; the same below zero
describe('global variables', () => {
    const RADIO = 'board: x10\nswitchConfig:\n' + ['SA', 'SB', 'SC', 'SD'].map((name) => `   ${name}:\n      type: 3POS\n`).join('');
    const block = (key, list) => `${key}:\n` + Object.entries(list).map(([i, rows]) => `   ${i}:\n` + rows.map((row) => `      ${row}\n`).join('')).join('');
    const fn = (swtch, def, func = 'ADJUST_GVAR') => [`swtch: "${swtch}"`, `func: ${func}`, `def: "${def}"`];
    const functions = (list) => block('customFn', list);
    const logic = (...list) => block('logicalSw', list.map(([func, def, ...rest]) => [`func: ${func}`, `def: "${def}"`, ...rest]));
    const gvals = (...values) => ['gvars:', ...values.flatMap((v, i) => (v === null ? [] : [`   ${i}:`, `      val: ${v}`]))];
    const modes = (list) => block('flightModeData', list);
    const on = (weight, src = 'MAX', rest = '') => `mixData:\n -\n   destCh: 4\n   srcRaw: "${src}"\n   weight: ${weight}\n${rest}`;
    // Output per state, the reason where there is none; one string when the channel cannot be built
    const outputs = (text, id = 'SA', { radio = RADIO, states = [0, 1, 2].map((i) => ({ SA: 0, SB: 0, SC: 0, SD: 0, [id]: i })) } = {}) => {
        const why = (get) => {
            try {
                return get();
            } catch (e) {
                if (!(e instanceof Unevaluable)) throw e;
                return `${e.reason} ${e.detail}`;
            }
        };
        const channel = why(() => createEvaluator({ model: parseEdgetxYaml(text), radio: parseEdgetxYaml(radio), board: 'x10' }).channel(5));
        return typeof channel === 'string' ? channel : states.map((state) => why(() => channel.output(state)));
    };
    const HOLD = 'GVAR_HOLD GV1';
    // -100 with SA up, 0 in the middle, 100 down
    const SET = { 4: fn('SA0', '0,Cst,-100,1'), 5: fn('SA1', '0,Cst,0,1'), 6: fn('SA2', '0,Cst,100,1') };

    describe('seven values on three switches', () => {
        // SD down 90 %; SB down -90 %; SD up -60 %; SB up -30 %; all in the middle: SA 0, 30, 60 %
        const LOGIC = logic(['FUNC_AND', 'SD2,ON'], ['FUNC_AND', 'SB2,!SD2'], ['FUNC_AND', 'SD0,!SB2'], ['FUNC_AND', 'SB0,SD1'],
            ['FUNC_AND', 'SB1,SD1', 'andsw: "SA0"'], ['FUNC_AND', 'SB1,SD1', 'andsw: "SA1"'], ['FUNC_AND', 'SB1,SD1', 'andsw: "SA2"']);
        const VALUES = [90, -90, -60, -30, 0, 30, 60];
        const OUTPUTS = [922, -922, -614, -307, 0, 307, 614];
        const meant = ({ SA, SB, SD }) => {
            if (SD === 2) return 0;
            if (SB === 2) return 1;
            if (SD === 0) return 2;
            return SB === 0 ? 3 : 4 + SA;
        };
        const model = (prec, change = (x) => x) => change(on('GV3').replace('destCh: 4', 'destCh: 5') + LOGIC
            + functions(Object.fromEntries(VALUES.map((v, i) => [20 + i, fn(`L${i + 1}`, `2,Cst,${v * (prec ? 10 : 1)},1`)])))
            + block('gvars', { 2: ['name: "Pos"', `min: ${prec ? 124 : 924}`, `max: ${prec ? 124 : 924}`, 'popup: 0', `prec: ${prec}`, 'unit: 0'] })
            + modes({ 0: ['swtch: "NONE"', ...gvals(0, 0, prec ? 600 : 60)], 1: ['swtch: "L4"'], 2: ['swtch: "!L1"', 'fadeIn: 0'] }));
        const range = (id, channel, start, end) => ({ id, auxChannelIndex: channel - 5, range: { start, end } });
        const { HORIZON, NAV_COURSE_HOLD, BEEPER } = BOX;
        const RANGES = [range(NAV_RTH, 6, 1900, 2100), range(MANUAL, 6, 900, 1100), range(NAV_POSHOLD, 6, 1125, 1250), range(NAV_COURSE_HOLD, 6, 1300, 1400),
            range(HORIZON, 6, 1600, 1700), range(ANGLE, 6, 1750, 1850)];
        const inFc = (modelText, ranges = RANGES) => againstFc({ modelText, linkChannels: 16, fc: { ranges } });

        test('each of the 27 positions gives the value of its function, whole numbers and one decimal', () => {
            for (const prec of [0, 1]) {
                const channel = createEvaluator({ model: parseEdgetxYaml(model(prec)), radio: parseEdgetxYaml(RADIO), board: 'x10' }).channel(6);
                assert.deepEqual(channel.controls.map((c) => c.id).sort(), ['SA', 'SB', 'SD']);
                for (let i = 0; i < 27; i++) {
                    const state = { SA: i % 3, SB: Math.floor(i / 3) % 3, SD: Math.floor(i / 9) };
                    assert.equal(channel.output(state), OUTPUTS[meant(state)], JSON.stringify(state));
                }
            }
        });

        test('the table: one row per value, switches in order', () => {
            const rows = rowsOf(inFc(model(1)), 6);
            assert.deepEqual(rows.map((r) => [r.where, r.ids, r.status]), [
                ['SB Up/Mid + SD Up', [NAV_POSHOLD], 'shown'],
                ['SB Down + SD Up/Mid', [MANUAL], 'shown'],
                ['SB Up + SD Mid', [NAV_COURSE_HOLD], 'shown'],
                ['SA Up + SB Mid + SD Mid', [], 'shown'],
                ['SA Mid + SB Mid + SD Mid', [HORIZON], 'shown'],
                ['SA Down + SB Mid + SD Mid', [ANGLE], 'shown'],
                ['SD Down', [NAV_RTH], 'shown'],
            ]);
            // CRSF 992 +- value * 4 / 5 -> 501, 255, 747, 992, 1237, 1483, 1729; * 1024 / 1639 + 881
            [1194, 1040, 1347, 1500, 1653, 1807, 1961].forEach((us, i) => assert.equal(rows[i].us[0] <= us && us <= rows[i].us[1] && rows[i].us[1] - rows[i].us[0] < 2, true, `${us} ${rows[i].us}`));
            const whole = inFc(model(0));
            assert.deepEqual([whole.modes, whole.counts.open], [[], 0]);
        });

        test('a mode between the values is not reached; one function missing leaves only its positions open', () => {
            assert.deepEqual(inFc(model(0), RANGES.concat(range(BEEPER, 6, 1420, 1460))).modes, [{ id: BEEPER, channels: [6], status: 'unreachable', level: 'error' }]);
            const result = inFc(model(0, (text) => replaced('swtch: "L3"', 'swtch: "OFF"', text)), RANGES.concat(range(BEEPER, 6, 1420, 1460)));
            assert.deepEqual(rowsOf(result, 6).filter((r) => r.status !== 'shown').map((r) => [r.where, r.us, r.status, r.reason, r.detail]), [['SB Up/Mid + SD Up', null, 'unknown', 'GVAR_HOLD', 'GV3']]);
            assert.equal(rowsOf(result, 6).length, 7);
            // what only that position could reach is not "unreachable"
            assert.deepEqual(result.modes.map((m) => [m.id, m.status]), [[NAV_POSHOLD, 'unknown'], [BEEPER, 'unknown']]);
        });
    });

    test('no function on: that position keeps what was there before', () => {
        const { 4: up, 6: down } = SET;
        assert.deepEqual(outputs(on('GV1') + functions({ 4: up, 6: down })), [-1024, HOLD, 1024]);
        assert.deepEqual(outputs(on('GV1') + functions(SET)), [-1024, 0, 1024]);
        // also when every function has the stored value, or when the only one is never on for long
        assert.deepEqual(outputs(on('GV1') + functions({ 4: fn('SA0', '0,Cst,50,1') }) + modes({ 0: gvals(50) })), [512, HOLD, HOLD]);
        assert.deepEqual(outputs(on('GV1') + functions({ 4: fn('L1', '0,Cst,50,1') }) + logic(['FUNC_AND', 'SA0,SA2'])), [HOLD, HOLD, HOLD]);
        const modelText = replaced(line(4, 'SF'), line(4, 'MAX').replace('100', 'GV1')) + functions({ 4: fn('L1', '0,Cst,50,1') }) + logic(['FUNC_AND', 'SA0,SA2']);
        assert.deepEqual(rowsOf(againstFc({ modelText }), 5).map((r) => [r.where, r.us, r.ids, r.status, r.reason, r.detail]), [['', null, [ARM], 'unknown', 'GVAR_HOLD', 'GV1']]);
        // a line that is off does not ask for it
        assert.deepEqual(outputs(on('GV1', 'MAX', '   swtch: "!SA1"\n') + functions({ 4: up, 6: down })), [-1024, 0, 1024]);
    });

    test('that position is never "same" against the wizard and keeps ARM open against the FC', () => {
        const arm = (list) => replaced(line(4, 'SF'), line(4, 'MAX').replace('100', 'GV1')) + functions(list);
        const both = { 0: fn('SF0', '0,Cst,-100,1'), 1: fn('SF2', '0,Cst,100,1') };
        assert.equal(compare({ modelText: arm(both) }).result, 'match');
        for (const missing of [0, 1]) {
            const modelText = arm({ [1 - missing]: both[1 - missing] });
            const [result, fc] = [compare({ modelText }), againstFc({ modelText })];
            assert.deepEqual(rowsOf(result, 5).map((r) => [r.where, r.status, r.reason]).sort(), [['SF Down', missing ? 'unknown' : 'same', missing ? 'GVAR_HOLD' : null], ['SF Up', missing ? 'same' : 'unknown', missing ? null : 'GVAR_HOLD']]);
            assert.deepEqual([result.result, fc.result], ['open', 'open']);
            // never seen on, or never seen off
            assert.deepEqual(fc.modes, [{ id: ARM, channels: [5], status: 'unknown', level: 'warn' }]);
            assert.deepEqual(rowsOf(result, 5).find((r) => r.status === 'unknown').expected, missing ? [ARM] : []);
        }
    });

    test('several functions on: the highest number counts, whatever the order in the file', () => {
        const always = fn('ON', '0,Cst,20,1');
        const down = fn('SA2', '0,Cst,80,1');
        // 20 % -> 512 -> 52429 -> 205; 80 % -> 2048 -> 209715 -> 819
        assert.deepEqual(outputs(on('GV1') + functions({ 3: always, 10: down })), [205, 205, 819]);
        assert.deepEqual(outputs(on('GV1') + functions({ 3: down, 10: always })), [205, 205, 205]);
        const text = (first, second) => `customFn:\n   ${first[0]}:\n${first[1].map((x) => `      ${x}\n`).join('')}   ${second[0]}:\n${second[1].map((x) => `      ${x}\n`).join('')}`;
        assert.deepEqual(outputs(on('GV1') + text([10, down], [3, always])), [205, 205, 819]);
        assert.deepEqual(outputs(on('GV1') + text([9, down], [10, always])), [205, 205, 205]);
    });

    test('functions that are switched off do not count', () => {
        const stored = modes({ 0: gvals(50) });
        for (const def of ['0,Cst,-100,0', '0,IncDec,10,0', '0,Src,SB,0']) assert.deepEqual(outputs(on('GV1') + stored + functions({ 0: fn('SA0', def) })), [512, 512, 512], def);
        for (const swtch of ['OFF', '!ON', 'NONE']) assert.deepEqual(outputs(on('GV1') + stored + functions({ 0: fn(swtch, '0,Cst,-100,1') })), [512, 512, 512], swtch);
        // the older form without the last number is on
        assert.deepEqual(outputs(on('GV1') + stored + functions({ 0: fn('ON', '0,Cst,0') })), [0, 0, 0]);
        // the whole tab, in the model or in the radio settings
        const set = on('GV1') + stored + functions(SET);
        assert.deepEqual(outputs(set + 'modelSFDisabled: OFF\n'), [512, 512, 512]);
        assert.deepEqual(outputs(set + 'modelSFDisabled: GLOBAL\n', 'SA', { radio: `${RADIO}modelSFDisabled: 1\n` }), [512, 512, 512]);
        assert.deepEqual(outputs(set + 'modelSFDisabled: ON\n', 'SA', { radio: `${RADIO}modelSFDisabled: 1\n` }), [-1024, 0, 1024]);
        assert.equal(outputs(set + 'modelSFDisabled: 1\n'), 'UNKNOWN modelSFDisabled');
    });

    test('functions of the radio settings change it as well, before those of the model', () => {
        const radio = RADIO + functions({ 63: fn('SA2', '0,Cst,60,1') });
        const at = (text, setting = '') => outputs(on('GV1') + text, 'SA', { radio: radio + setting });
        assert.deepEqual(at(''), [HOLD, HOLD, 614]);
        assert.deepEqual(at(functions(SET)), [-1024, 0, 1024]);
        assert.deepEqual(at(functions({ 0: fn('!SA2', '0,Cst,30,1') })), [307, 307, 614]);
        for (const off of ['noGlobalFunctions: 1\n', 'radioGFDisabled: OFF\n']) assert.deepEqual(at(off), [0, 0, 0], off);
        assert.deepEqual(at('', 'radioGFDisabled: 1\n'), [0, 0, 0]);
        assert.deepEqual(at('radioGFDisabled: ON\n', 'radioGFDisabled: 1\n'), [HOLD, HOLD, 614]);
        assert.equal(outputs(on('GV1') + functions(SET), 'SA', { radio: RADIO + functions({ 0: fn('SB2', '0,IncDec,1,1') }) }), 'GVAR_CHANGED GV1');
    });

    test('changed in steps, from a source, by a memory or by a script: not evaluable at all', () => {
        const also = (entry, rest = '') => outputs(on('GV1') + functions({ ...SET, 0: entry }) + rest);
        for (const def of ['0,IncDec,10,1', '0,IncDec,-10', '0,Src,SB,1', '0,SrcRaw,SB,1', '0,Src,T1,1', '0,Src,lua(0,0)', '0,GVar,gv(1),1', '0,C,50,1']) {
            assert.equal(also(fn('SB2', def)), 'GVAR_CHANGED GV1', def);
        }
        assert.deepEqual(also(fn('SB2', '1,IncDec,10,1')), [-1024, 0, 1024]);         // another variable
        for (const def of ['x,Cst,10,1', '0,Cst,ten,1', '0,Cst,10,1,1', '0,Cst,10,x', '']) assert.equal(also(fn('SB2', def)), 'UNKNOWN ADJUST_GVAR', def);
        assert.equal(outputs(on('GV1') + functions({ ...SET, 64: fn('SB2', '0,Cst,1,1') })), 'UNKNOWN ADJUST_GVAR');
        assert.equal(also(fn('L1', '0,Cst,10,1'), logic(['FUNC_STICKY', 'SB2,SB0'])), 'MEMORY L1');
        assert.equal(also(fn('L1', '0,Cst,10,1'), logic(['FUNC_AND', 'SB2,ON', 'duration: 5'])), 'TIME L1');
        assert.equal(also(fn('TrimThrUp', '0,Cst,10,1')), 'TRIM TrimThrUp');
        assert.equal(also(fn('TELEMETRY_STREAMING', '0,Cst,10,1')), 'TELEMETRY TELEMETRY_STREAMING');
        assert.equal(also(fn('ONE', '0,Cst,10,1')), 'SOURCE ONE');
        // its own switch hangs on the variable
        assert.equal(also(fn('L1', '0,Cst,10,1'), logic(['FUNC_VPOS', 'gv(0),5'])), 'LOOP GV1');
    });

    test('a Lua script can change it', () => {
        const zones = (name) => `zones:\n            0:\n               widgetName: "${name}"\n`;
        const screen = (name) => `screenData:\n   0:\n      LayoutId: "Layout1x1"\n      layoutData:\n         ${zones(name)}`;
        const top = (name) => `topbarData:\n   ${zones(name)}`;
        for (const [rest, name] of [
            ['scriptsData:\n   0:\n      file: "mix"\n      name: ""\n', 'mix'], [screen('Map'), 'Map'], [top('Map'), 'Map'],
            ['screens:\n   1:\n      type: SCRIPT\n', 'SCRIPT'],
        ]) {
            assert.equal(outputs(on('GV1') + functions(SET) + rest), `LUA ${name}`, rest);
            assert.equal(outputs(on('GV1') + rest), `LUA ${name}`, rest);
            assert.deepEqual(outputs(on(100, 'SA') + rest), [-1024, 0, 1024]);
        }
        for (const func of ['PLAY_SCRIPT', 'RGB_LED']) {
            const script = { 1: fn('SB2', 'tune,1,1x', func) };
            assert.equal(outputs(on('GV1') + functions({ ...SET, ...script })), 'LUA tune');
            assert.equal(outputs(on('GV1') + functions(SET), 'SA', { radio: RADIO + functions(script) }), 'LUA tune');
        }
        const own = screen('Outputs') + top('Radio Info') + 'scriptsData:\n   0:\n      file: ""\nscreens:\n   0:\n      type: VALUES\n';
        assert.deepEqual(outputs(on('GV1') + functions(SET) + own), [-1024, 0, 1024]);
    });

    test('decimals, sign, limits', () => {
        const data = (prec, limits = 0) => block('gvars', { 0: [`min: ${limits}`, `max: ${limits}`, `prec: ${prec}`] });
        const one = (weight, value, rest) => outputs(on(weight) + functions({ 0: fn('ON', `0,Cst,${value},1`) }) + rest)[0];
        // 45.5 % -> 455 tenths -> 1165 -> 119296 -> 466; 45 tenths -> 4.5 % -> 115 -> 11776 -> 46; 45 % -> 1152 -> 117965 -> 461
        assert.equal(one('GV1', 455, data(1)), 466);
        assert.equal(one('GV1', 45, data(1)), 46);
        assert.equal(one('GV1', 45, data(0)), 461);
        ['-GV1', '"!gv(0)"'].forEach((weight) => assert.equal(one(weight, 455, data(1)), -466));
        assert.equal(one('"gv(0)"', 455, data(1)), 466);
        // as offset: 45.5 % -> 4659 -> 466
        assert.deepEqual(outputs(on('0', 'MAX', '   offset: GV1\n') + functions({ 0: fn('ON', '0,Cst,455,1') }) + data(1))[0], 466);
        // the channel stops at 100 %, the variable does not: half of 160 % is 80 %
        assert.equal(outputs(on('GV1', 'SB') + ' -\n   destCh: 4\n   srcRaw: MAX\n   weight: 50\n   mltpx: MUL\n' + functions({ 0: fn('ON', '0,Cst,160,1') }) + data(0), 'SB')[2], 819);
        // limits stored as distance from -1024 and 1024: 924 = -100 and 100
        assert.equal(one('GV1', 100, data(0, 924)), 1024);
        assert.equal(outputs(on('GV1') + functions({ 0: fn('ON', '0,Cst,101,1') }) + data(0, 924)), 'GVAR_LIMITS GV1');
        assert.deepEqual(outputs(on('GV1') + modes({ 0: gvals(-101) }) + data(0, 924)), ['GVAR_LIMITS GV1', 'GVAR_LIMITS GV1', 'GVAR_LIMITS GV1']);
        assert.equal(outputs(on('GV1') + block('gvars', { 0: ['prec: 2'] })), 'UNKNOWN prec');
        ['GV0', 'GV10', '"gv(9)"'].forEach((weight) => assert.match(outputs(on(weight)), /^GVAR /, weight));
    });

    test('as source: its number as it is; in a logical switch compared as it is', () => {
        const prec = block('gvars', { 0: ['prec: 1'] });
        assert.deepEqual(outputs(on(100, 'gv(0)') + functions(SET) + prec), [-100, 0, 100]);
        assert.deepEqual(outputs(on(100, '!gv(0)') + functions(SET)), [100, 0, -100]);
        const ls = (func, def) => outputs(on(100, 'ls(1)') + functions(SET) + logic([func, def]));
        assert.deepEqual(ls('FUNC_VEQUAL', 'gv(0),100'), [-1024, -1024, 1024]);
        assert.deepEqual(ls('FUNC_VPOS', 'gv(0),99'), [-1024, -1024, 1024]);
        assert.deepEqual(ls('FUNC_VALMOSTEQUAL', 'gv(0),99'), [-1024, -1024, -1024]);
        assert.deepEqual(ls('FUNC_GREATER', 'gv(0),SB'), [1024, 1024, 1024]);           // SB up = -1024
        assert.equal(ls('FUNC_VPOS', '!gv(0),5'), 'UNKNOWN L1');
        // in an input, limited to 100 %: 50 % of SB
        const expo = (weight) => `expoData:\n -\n   srcRaw: SB\n   chn: 3\n   mode: 3\n   weight: ${weight}\n`;
        assert.deepEqual(outputs(on(100, 'I3') + expo('GV1') + modes({ 0: gvals(50) }), 'SB'), [-512, 0, 512]);
        assert.deepEqual(outputs(on(50, 'I3') + expo('-GV1') + modes({ 0: gvals(300) }), 'SB'), [512, 0, -512]);
    });

    describe('flight modes', () => {
        test('each has its own value or a link; missing is a link to mode 0', () => {
            const at = (one, two, rest = '') => outputs(on('GV1') + modes({ 0: gvals(90), 1: ['swtch: "SA1"', ...one], 2: ['swtch: "SA2"', ...two] }) + rest);
            assert.deepEqual(at(gvals(60), gvals(30)), [922, 614, 307]);
            assert.deepEqual(at([], gvals(30)), [922, 922, 307]);
            // the link counts without the mode itself: in mode 2, 1025 is mode 0 and 1026 mode 1; in mode 1, 1026 is mode 2
            assert.deepEqual(at(gvals(60), gvals(1026)), [922, 614, 614]);
            assert.deepEqual(at(gvals(1026), gvals(30)), [922, 307, 307]);
            assert.deepEqual(at(gvals(1026), gvals(1026)), [922, 922, 922]);           // a circle ends at mode 0
            assert.equal(at(gvals(1033), gvals(30)), 'UNKNOWN val');
            assert.equal(outputs(on('GV1') + modes({ 0: gvals(1025) })), 'UNKNOWN val');
            // the lowest number wins
            assert.deepEqual(outputs(on('GV1') + modes({ 0: gvals(90), 1: ['swtch: "!SA0"', ...gvals(60)], 2: ['swtch: "SA2"', ...gvals(30)] })), [922, 614, 614]);
        });

        test('a function writes where the active mode reads, and nowhere else', () => {
            const OWN = { 0: gvals(90), 1: ['swtch: "SA1"', ...gvals(60)], 2: ['swtch: "SA2"', ...gvals(1026)] };
            const by = (swtch, list = OWN, rest = '') => outputs(on('GV1') + modes(list) + functions({ 0: fn(swtch, '0,Cst,30,1') }) + rest);
            // only in mode 1: mode 0 keeps its stored value, mode 2 reads what mode 1 left
            assert.deepEqual(by('FM1'), [922, 307, HOLD]);
            assert.deepEqual(by('FM2'), [922, HOLD, 307]);
            assert.deepEqual(by('FM0'), [307, 614, 614]);
            assert.deepEqual(by('FM5'), [922, 614, 614]);                              // has no switch, is never active
            // on a switch or a logical switch it can hit the mode before
            assert.deepEqual(by('SA1'), [HOLD, 307, HOLD]);
            assert.deepEqual(by('L1', OWN, logic(['FUNC_AND', 'SA1,ON'])), [HOLD, 307, HOLD]);
            // all modes share one value
            assert.deepEqual(by('FM1', { 0: gvals(90), 1: ['swtch: "SA1"'], 2: ['swtch: "SA2"'] }), [HOLD, 307, HOLD]);
            assert.deepEqual(by('ON'), [307, 307, 307]);
        });

        test('lines for some modes only, a mode as switch', () => {
            const two = { 1: ['swtch: "SB2"'], 2: ['swtch: "SA2"'] };
            const line2 = (mask) => on(100, 'MAX') + ` -\n   destCh: 4\n   srcRaw: MIN\n   weight: 100\n   mltpx: REPL\n   flightModes: ${mask}\n`;
            assert.deepEqual(outputs(line2('110000000') + modes(two)), [1024, 1024, -1024]);
            assert.deepEqual(outputs(line2('001000000') + modes(two)), [-1024, -1024, 1024]);
            assert.deepEqual(outputs(line2('000111111') + modes({ ...two, 3: ['swtch: "NONE"'] })), [-1024, -1024, -1024]);
            assert.deepEqual(outputs(line2('111111111') + modes(two)), [1024, 1024, 1024]);
            assert.deepEqual(outputs(on(100, 'MAX', '   swtch: "FM2"\n') + modes(two)), [0, 0, 1024]);
            assert.deepEqual(outputs(on(100, 'MAX', '   swtch: "!FM0"\n') + modes(two)), [0, 0, 1024]);
            assert.deepEqual(outputs(on(100, 'MAX', '   swtch: "FM0"\n')), [1024, 1024, 1024]);
            // an input without a line for the active mode keeps its value
            const expo = 'expoData:\n -\n   srcRaw: MAX\n   chn: 3\n   mode: 3\n   weight: 50\n   flightModes: 100000000\n';
            assert.deepEqual(outputs(on(100, 'I3') + expo + modes(two)), ['INPUT_HOLD I3', 'INPUT_HOLD I3', 512]);
        });

        test('a mode with a memory, a fade, or one that hangs on itself', () => {
            const own = (...rest) => ({ 0: gvals(90), 1: ['swtch: "L1"', ...rest, ...gvals(60)] });
            const sticky = logic(['FUNC_STICKY', 'SA2,SA0']);
            assert.equal(outputs(on('GV1') + modes(own()) + sticky), 'MEMORY L1');
            assert.equal(outputs(on('GV1') + modes(own()) + logic(['FUNC_VPOS', 'gv(0),70'])), 'LOOP GV1');
            const plain = logic(['FUNC_AND', 'SA2,ON']);
            for (const fade of ['fadeIn: 3', 'fadeOut: 3']) {
                assert.equal(outputs(on('GV1') + modes(own(fade)) + plain), 'TIME FM1', fade);
                assert.equal(outputs(on('GV1') + modes({ 1: ['swtch: "L1"', fade] }) + plain + functions(SET)), 'TIME FM1', fade);
                // nothing hangs on the mode
                assert.deepEqual(outputs(on('GV1') + modes({ 0: gvals(90), 1: ['swtch: "L1"', fade] }) + plain), [922, 922, 922], fade);
            }
            assert.deepEqual(outputs(on('GV1') + modes({ 0: gvals(90), 1: ['swtch: "L1"'] }) + sticky), [922, 922, 922]);
        });
    });

    test('the shortest table: joined first along the switch that needs fewer rows', () => {
        // ARM with SA up and SB up/down, with SA middle and SB middle/down. Along SA first: SB up, middle and down differ
        const text = on(100, 'MIN') + ' -\n   destCh: 4\n   srcRaw: MAX\n   weight: 100\n   mltpx: REPL\n   swtch: "L3"\n'
            + logic(['FUNC_AND', 'SA0,!SB1'], ['FUNC_AND', 'SA1,!SB0'], ['FUNC_OR', 'L1,L2']);
        const rows = rowsOf(againstFc({ modelText: text, linkChannels: 16, fc: { ranges: [{ id: ARM, auxChannelIndex: 0, range: { start: 1700, end: 2100 } }] } }), 5);
        assert.deepEqual(rows.filter((r) => r.ids.includes(ARM)).map((r) => r.where), ['SA Up + SB Up/Down', 'SA Mid + SB Mid/Down']);
    });
});

describe('files from the card are foreign data', () => {
    test('reader: what EdgeTX writes, and nothing guessed', () => {
        const map = parseEdgetxYaml('a: \n   b: "x \\"y\\" \\x41"\n   c: 5\nl: \n -\n   d: 1\n - d: 2\n');
        assert.equal(map.get('a').get('b'), 'x "y" A');
        assert.deepEqual(map.get('l').map((e) => e.get('d')), ['1', '2']);
        ['a: 1\na: 2\n', 'a: 1\n   b: 2\n', 'a:\n   b: 1\n  c: 2\n', 'a: "x\n', 'text\n', '- 5\n', '\tb: 1\n', ' a: 1\n', '\u0000'].forEach((text) => {
            assert.throws(() => parseEdgetxYaml(text), UnreadableYaml, JSON.stringify(text));
        });
        assert.equal(parseEdgetxYaml('__proto__:\n   x: 1\n').get('__proto__').get('x'), '1');
        assert.equal({}.x, undefined);
    });
    test('huge, deep and endless files end quickly', () => {
        const deep = Array.from({ length: 900 }, (_, i) => ' '.repeat(i) + 'a:').join('\n');
        const long = `a: "${'\\'.repeat(400001)}`;
        const start = performance.now();
        [' '.repeat(EDGETX_FILE_MAX + 1), deep, long, 'a:\n'.repeat(100000), ' '.repeat(500000) + 'a'].forEach((text) => assert.throws(() => parseEdgetxYaml(text), UnreadableYaml));
        assert.equal(performance.now() - start < 2000, true);
    });
    test('too many combinations are not evaluable, and fast', () => {
        const add = (src) => line(5, src);
        const knobs = replaced(line(5, 'SA'), add('P1') + add('P3'));
        const switches = replaced(line(5, 'SA'), ['P1', 'SB', 'SC', 'SE', 'SG'].map(add).join('') + line(5, 'MAX', '   mltpx: REPL\r\n'));
        const logical = Array.from({ length: 64 }, (_, i) => `   ${i}:\r\n      func: FUNC_XOR\r\n      def: "${i < 63 ? `L${i + 2},L${i + 2}` : 'SA0,SB0'}"\r\n`).join('');
        const all = HORUS.yaml.replace(/srcRaw: "S([A-H])"\r\n {3}weight: 100\r\n/g, (m) => m + '   swtch: "L1"\r\n')
            .replace(/( -\r\n {3}destCh: (\d+)\r\n {3}srcRaw: "S[A-H]")/g, (m, all1, ch) => `${line(ch, 'P1')}${all1}`) + `logicalSw:\r\n${logical}`;
        const start = performance.now();
        assert.deepEqual(rowsOf(compare({ modelText: switches }), 6).map((r) => r.reason), ['TOO_COMPLEX']);
        const result = compare({ modelText: knobs });
        assert.deepEqual(rowsOf(result, 6).map((r) => r.reason), ['TOO_COMPLEX']);
        assert.deepEqual(result.modes.map((m) => [m.id, m.status]), [[MANUAL, 'unknown'], [ANGLE, 'unknown']]);
        assert.notEqual(compare({ modelText: all }).result, 'match');
        assert.equal(performance.now() - start < 5000, true);
    });
    test('name for the list', () => {
        assert.equal(modelNameFromHead('semver: 2.12.5\r\nheader: \r\n   name: "<img src=x>"\r\n   bitmap: ""\r\n'), '<img src=x>');
        assert.equal(modelNameFromHead('header:\n   name: Plain one\n'), 'Plain one');
        assert.equal(modelNameFromHead('timers:\n   name: "no"\n'), null);
        assert.equal(modelNameFromHead('header:\n   name: "cut'), null);
        assert.equal(modelNameFromHead('\u0000\u0001'), null);
    });
    test('names from the card only reach the page as text', () => {
        const tab = readFileSync(new URL('../tabs/auxiliary.js', import.meta.url), 'utf8');
        const part = tab.slice(tab.indexOf('function loadRadioWizardRangeLogic'), tab.indexOf('// ---- Camber and Butterfly'));
        assert.equal(part.includes('function renderRadioWizardCompare'), true);
        assert.doesNotMatch(part, /\.html\(|innerHTML|\$\(`/);
    });
});

test('another card: the model chosen on the last one is forgotten, also when that one was pulled first', async () => {
    const tab = readFileSync(new URL('../tabs/auxiliary.js', import.meta.url), 'utf8');
    const start = tab.indexOf('async function loadRadioWizardCompare()');
    const code = tab.slice(start, tab.indexOf('\n}\n', start) + 2);
    const read = [];
    const electronAPI = {
        radioSdModels: async () => ({ ok: true, models: [{ file: 'model1.yml', name: 'x' }] }),
        radioSdReadModel: async (root, { file }) => { read.push(`${root} ${file}`); return { ok: true, text: root }; },
    };
    const radioWizardCompare = { hash: null, models: [], file: '', text: null, code: null };
    const radioWizardSd = { info: null };
    // eslint-disable-next-line no-new-func
    const load = new Function('radioWizardCompare', 'radioWizardSd', 'window', 'renderRadioWizard', `let radioWizardCompareSeq = 0; ${code} return loadRadioWizardCompare;`)(
        radioWizardCompare, radioWizardSd, { electronAPI }, () => {});
    const insert = async (name) => {
        radioWizardSd.info = name && { ok: true, root: name, radioHash: `hash ${name}` };
        await load();
        return [radioWizardCompare.file, radioWizardCompare.text];
    };
    assert.deepEqual(await insert('A'), ['', null]);
    radioWizardCompare.file = 'model1.yml';
    assert.deepEqual(await insert('A'), ['model1.yml', 'A']);
    assert.deepEqual((await insert(null))[1], null);
    assert.deepEqual(radioWizardCompare.models, []);
    assert.deepEqual(await insert('A'), ['model1.yml', 'A']);     // the same card again
    await insert(null);
    assert.deepEqual(await insert('B'), ['', null]);
    radioWizardCompare.file = 'model1.yml';
    assert.deepEqual(await insert('A'), ['', null]);              // straight from one to the other
    assert.deepEqual(read, ['A model1.yml', 'A model1.yml']);
});

test('every code has its text', () => {
    const messages = JSON.parse(readFileSync(new URL('../locale/en/messages.json', import.meta.url), 'utf8'));
    const source = ['js/radioSetup/edgetxEval.js', 'js/radioWizardCompare.js'].map((f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
    const codes = (pattern) => [...new Set([...source.matchAll(pattern)].map((m) => m[1]))];
    const reasons = codes(/(?:\bno\(|new Unevaluable\(|reason: |reason = )'([A-Z_]+)'/g).concat('LUA');
    assert.equal(reasons.length > 25, true);
    const blocked = codes(/blockedBy\('([A-Z_]+)'/g).concat('NO_TEMPLATE', 'OTHER_RADIO', 'WIZARD_ERRORS', 'FAILED');
    const keys = [
        ...reasons.map((r) => `Reason_${r}`), ...blocked.map((c) => `Blocked_${c}`),
        ...['match', 'reachable', 'differs', 'differsFc', 'open'].map((c) => `Result_${c}`), ...['same', 'different', 'none', 'unknown', 'passage', 'free'].map((c) => `Status_${c}`),
        ...['unreachable', 'always', 'unknown'].map((c) => `Mode_${c}`), 'Reference_fc', 'Reference_wizard', 'StickExpected', 'NoModule', 'NotLoaded',
    ];
    // and no text is left over
    Object.keys(messages).filter((key) => /^auxiliaryRadioCompare(Reason|Blocked|Result|Status|Mode|Reference)_|^auxiliaryRadioCompareExpectation/.test(key))
        .forEach((key) => assert.equal(keys.includes(key.slice('auxiliaryRadioCompare'.length)), true, key));
    keys.forEach((key) => assert.equal(typeof messages[`auxiliaryRadioCompare${key}`]?.message, 'string', key));
    ['MODEL_GONE', 'MODEL_TOO_LARGE'].forEach((code) => assert.equal(typeof messages[`auxiliaryRadioWizardSdCode_${code}`]?.message, 'string'));
});
