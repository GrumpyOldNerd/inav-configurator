'use strict';

// A model from the radio's SD card against the mode ranges of the flight controller or of the Modes &
// Radio Wizard. Pure: no DOM, no FC, no MSP; changes nothing.
//
// Reference 'fc': the card's model with the ranges stored in the FC, nothing else. A mode range does not say
// which switch is meant to trigger it, an inverted ARM channel reaches ARM as well. So this only shows what
// every position triggers and checks what follows from the FC alone: every mode can be reached, ARM, RTH,
// FAILSAFE and MANUAL can be switched off, the sticks are right. It never says "match".
//
// Reference 'wizard': what a position is meant to do comes from the wizard, its own model with its own
// ranges. Compared is, for every combination of positions, the card's model with the wizard's model. Both run
// through the same evaluator (radioSetup/edgetxEval.js), the wizard's with the switch types of its template,
// the card's with those of the card's radio.yml.
//
// Values are what INAV receives over CRSF, plain and in every ExpressLRS switch mode the chosen link can
// use (elrs.js). Only a result that is the same in all of them, and EDGE_US away from a range border,
// counts; anything else is "unknown".

import { TEMPLATES, EDGETX_STICK_SOURCES, KNOB_SOURCES, FIRST_AUX_CHANNEL, RC_CHANNEL_COUNT, BOX, isRangeActive, isSwitch } from './radioSetup/index.js';
import { edgetxToCrsf, crsfToInavMicros, elrsReceivedCrsf, ELRS_SWITCH_LAST_CHANNEL } from './radioSetup/elrs.js';
import { EDGETX_SWITCH_TYPES, TEMPLATE_RADIO_BOARDS } from './radioSetup/radioSd.js';
import { parseEdgetxYaml, UnreadableYaml, text } from './radioSetup/edgetxRead.js';
import { createEvaluator, moduleLink, Unevaluable, KNOB_MIN, KNOB_MAX } from './radioSetup/edgetxEval.js';

export const COMPARE_REFERENCES = Object.freeze(['fc', 'wizard']);

// These modes are listed first, and are an error when they are on in every position. With the others that is a note.
export const COMPARE_FIRST = Object.freeze([BOX.ARM, BOX.NAV_RTH, BOX.FAILSAFE, BOX.MANUAL]);

const EDGE_US = 5;
// rx_min_usec / rx_max_usec defaults: INAV keeps the old value outside (inav settings.yaml:801-810, rx.c:491-492)
const PULSE_MIN = 885;
const PULSE_MAX = 2115;
const MAX_COMBINATIONS = 65536;      // per channel
const MAX_EVALUATIONS = 400000;      // per comparison
const MAX_ROWS = 64;                 // per channel
const ORDERED_CONTROLS = 4;          // up to here the shortest table is looked for
const ORDERED_CELLS = 1000;
const KNOB_STATES = KNOB_MAX - KNOB_MIN + 1;

// A knob that runs over a range border is near it for a moment, whatever is set. Up to a tenth of its travel
// (100 % weight: 1 % in Full Res, up to 10 % with the six steps of Hybrid), and without standing still there for
// more than a hundredth: a step of a knob that lies on a border is no passage.
const PASSAGE_STATES = Math.ceil(KNOB_STATES / 10);
const PASSAGE_HOLD = Math.ceil(KNOB_STATES / 100);

// Travel of a stick as INAV sees it. Throttle must get below min_check (calculateThrottleStatus, inav
// rc_controls.c:112-127), settings.yaml:719 default 1100: assumed when the FC's value could not be read. Assumed as
// well: rxrange of the FC at its default 1000-2000 (rx.c:483). Set here: a fifth of the travel (100 us) to both
// sides, which any usual dual rate leaves, and a centre within 50 us of 1500, which any usual trim leaves.
const MIN_CHECK_DEFAULT = 1100;
const STICK_CENTER = 1500;
const STICK_MOVES_US = 100;
const STICK_CENTER_US = 50;

// Logic condition "Override RC channel": operation 38, operand A = channel (inav logic_condition.h:70,
// logic_condition.c:438); type 0 = fixed value. The modes then see the condition's value (rx.c:685-692).
const RC_CHANNEL_OVERRIDE = 38;

// RC channels the FC's logic conditions replace, null = any (the channel itself is computed).
export function overriddenChannels(conditions) {
    const list = conditions.filter((c) => c.enabled && c.operation === RC_CHANNEL_OVERRIDE);
    return list.some((c) => c.operandAType !== 0) ? null : list.map((c) => c.operandAValue);
}

const tryTo = (fn) => {
    try {
        return fn();
    } catch (e) {
        if (!(e instanceof Unevaluable)) throw e;
        return { reason: e.reason, detail: e.detail };
    }
};

const usable = (ranges) => (ranges || []).filter((r) => r.range.start < r.range.end);
const channelOf = (r) => r.auxChannelIndex + FIRST_AUX_CHANNEL;
const idsOn = (ranges, channel) => [...new Set(ranges.filter((r) => channelOf(r) === channel).map((r) => r.id))];
const sizeOf = (control) => (control.type === 'knob' ? KNOB_STATES : control.positions.length);
const stateOf = (control, i) => (control.type === 'knob' ? i + KNOB_MIN : i);

// radio.yml of a template: its switch types as EdgeTX names them
function templateRadio(template) {
    const switches = template.inventory.filter((e) => isSwitch(e) && EDGETX_SWITCH_TYPES[e.type])
        .map((e) => [e.name, new Map([['type', EDGETX_SWITCH_TYPES[e.type]]])]);
    return new Map([['board', template.edgetxBoard], ['switchConfig', new Map(switches)]]);
}

// Microseconds INAV can receive for a channel output, one per way the link may code it. The sticks have 10 bits in
// every ExpressLRS mode (elrsReceivedCrsf knows them in Full Res only).
function receivedMicros(output, channel, linkChannels) {
    const crsf = edgetxToCrsf(output);
    const modes = linkChannels === ELRS_SWITCH_LAST_CHANNEL && channel >= FIRST_AUX_CHANNEL ? ['hybrid', 'wide', 'fullRes'] : ['fullRes'];
    return [crsf, ...modes.map((mode) => elrsReceivedCrsf(crsf, channel, mode))].map(crsfToInavMicros);
}

// One model with one set of ranges: what is on, per channel and output value.
function system({ evaluator, start = 0, ranges, linkChannels, blocked = () => null }) {
    const channels = new Map();
    return {
        ranges,
        evaluator,
        channel(number) {
            if (!channels.has(number)) {
                const own = ranges.filter((r) => channelOf(r) === number);
                const memo = new Map();
                const base = blocked(number) || tryTo(() => evaluator.channel(start + number));
                channels.set(number, base.reason ? base : {
                    ...base,
                    // What a state gives: { output, us: [min, max], ids, sets: what may be on, near a border more than
                    // one }, also with reason; us null: the output itself is not evaluable
                    in(state) {
                        const output = tryTo(() => base.output(state));
                        return output.reason ? { output: null, us: null, ids: [], sets: [], ...output } : this.at(output);
                    },
                    at(output) {
                        if (!memo.has(output)) {
                            const us = receivedMicros(output, number, linkChannels);
                            const active = (v) => own.filter((r) => isRangeActive(r.range, v)).map((r) => r.id);
                            const key = (v) => [...new Set(active(v))].sort((a, b) => a - b).join();
                            const result = {
                                output, us: [Math.min(...us), Math.max(...us)], ids: [...new Set(active(us[0]))].sort((a, b) => a - b),
                                sets: [...new Set(us.flatMap((v) => [v - EDGE_US, v, v + EDGE_US].map(key)))],
                            };
                            if (own.length && (result.us[0] < PULSE_MIN || result.us[1] > PULSE_MAX)) result.reason = 'PULSE';
                            else if (result.sets.length > 1) result.reason = 'EDGE';
                            memo.set(output, result);
                        }
                        return memo.get(output);
                    },
                });
            }
            return channels.get(number);
        },
    };
}

// Switches both models use must have the same positions on the radio and in the template.
function checkTypes(controls, actual, expected) {
    return controls.map((control) => tryTo(() => {
        const a = actual.evaluator.control(control.id);
        const b = expected.evaluator.control(control.id);
        return a.type === b.type && sizeOf(a) === sizeOf(b) ? a : { reason: 'TEMPLATE_TYPE', detail: control.id };
    })).find((r) => r.reason) || null;
}

// Every combination of the controls: visit(index, state), which returns false to stop. false when there are
// too many.
function eachCombination(controls, budget, visit) {
    const sizes = controls.map(sizeOf);
    const total = sizes.reduce((n, s) => n * s, 1);
    if (total > MAX_COMBINATIONS || total > budget.left) return false;
    const state = {};
    for (let i = 0; i < total; i++) {
        budget.left--;
        let rest = i;
        controls.forEach((control, d) => {
            state[control.id] = stateOf(control, rest % sizes[d]);
            rest = Math.floor(rest / sizes[d]);
        });
        if (visit(i, state) === false) break;
    }
    return true;
}

// Marks the cells where a knob only passes a range border: both neighbours along its travel are clear, and nothing
// but what is on at one of them can be on in between. A switch near a border, a knob that ends there: not marked.
function markPassages(controls, cells) {
    const longestHold = (line, value) => {
        let longest = 0;
        let length = 0;
        line.forEach((cell, i) => {
            length = i && cell[value] === line[i - 1][value] ? length + 1 : 1;
            longest = Math.max(longest, length);
        });
        return longest;
    };
    const passes = (before, line, after) => [['now', 'output'], ['want', 'wanted']].every(([side, value]) => !before[side] || (
        line.every((cell) => cell[side].sets.every((set) => set === before[side].ids.join() || set === after[side].ids.join()))
        && (!line.some((cell) => cell[side].reason) || longestHold(line.filter((cell) => cell[side].reason), value) <= PASSAGE_HOLD)
    ));
    let stride = 1;
    controls.forEach((control) => {
        const size = sizeOf(control);
        for (let first = 0; control.type === 'knob' && first < cells.length; first++) {
            if (Math.floor(first / stride) % size) continue;
            let from = -1;       // last clear position
            for (let k = 0; k < size; k++) {
                if (cells[first + k * stride].reason) continue;
                if (from >= 0 && k - from > 1 && k - from - 1 <= PASSAGE_STATES) {
                    const line = Array.from({ length: k - from - 1 }, (_, i) => cells[first + (from + 1 + i) * stride]);
                    const [before, after] = [cells[first + from * stride], cells[first + k * stride]];
                    if (line.every((cell) => cell.reason === 'EDGE') && passes(before, line, after)) {
                        line.forEach((cell) => { cell.passage = [before, after].map((c) => [c.now.ids, c.want ? c.want.ids : '']).join('>'); });
                    }
                }
                from = k;
            }
        }
        stride *= size;
    });
}

// Cells of one outcome have all a value or all none
const hull = (a, b) => a && [Math.min(a[0], b[0]), Math.max(a[1], b[1])];

// Outcome numbers per combination -> few rows: [{ outcome, us, parts }], parts = positions per control as
// sorted lists of [first, last] states, null = all of them. Knobs are first cut where the outcome changes.
function summarize(controls, cells) {
    let sizes = controls.map(sizeOf);
    const spans = controls.map((control, d) => Array.from({ length: sizes[d] }, (_, i) => [i, i]));
    let list = cells;
    controls.forEach((control, d) => {
        if (control.type !== 'knob') return;
        const stride = sizes.slice(0, d).reduce((n, s) => n * s, 1);
        const size = sizes[d];
        const cut = new Uint8Array(size);
        list.forEach((cell, i) => {
            const k = Math.floor(i / stride) % size;
            if (k > 0 && list[i - stride].outcome !== cell.outcome) cut[k] = 1;
        });
        const segment = [];
        let n = 0;
        cut.forEach((c) => { n += c; segment.push(n); });
        const merged = [];
        list.forEach((cell, i) => {
            const k = Math.floor(i / stride) % size;
            const to = (Math.floor(i / (stride * size)) * (n + 1) + segment[k]) * stride + (i % stride);
            merged[to] = { outcome: cell.outcome, us: merged[to] ? hull(merged[to].us, cell.us) : cell.us };
        });
        spans[d] = Array.from({ length: n + 1 }, (_, s) => [segment.indexOf(s), segment.lastIndexOf(s)]);
        sizes = sizes.map((s, j) => (j === d ? n + 1 : s));
        list = merged;
    });

    const single = list.map((cell, i) => {
        let rest = i;
        const parts = sizes.map((s) => {
            const p = rest % s;
            rest = Math.floor(rest / s);
            return [p];
        });
        return { ...cell, parts };
    });
    // Joins the positions of one control after the other; which one comes first can change the number of rows
    const joined = (order) => order.reduce((rows, d) => {
        const byRest = new Map();
        rows.forEach((row) => {
            const key = row.outcome + '|' + row.parts.map((p, j) => (j === d ? '' : p.join())).join('|');
            const same = byRest.get(key);
            byRest.set(key, !same ? row : {
                ...same, us: hull(same.us, row.us), parts: same.parts.map((p, j) => (j === d ? p.concat(row.parts[d]).sort((a, b) => a - b) : p)),
            });
        });
        return [...byRest.values()];
    }, single);
    const orders = (rest) => (rest.length < 2 ? [rest] : rest.flatMap((d) => orders(rest.filter((x) => x !== d)).map((tail) => [d, ...tail])));
    const all = sizes.map((_, d) => d);
    const rows = (sizes.length <= ORDERED_CONTROLS && single.length <= ORDERED_CELLS ? orders(all) : [all]).map(joined).reduce((best, next) => (next.length < best.length ? next : best));
    return rows.map((row) => ({
        ...row, parts: row.parts.map((p, d) => (p.length === sizes[d] ? null : p.map((i) => spans[d][i]))),
    }));
}

// "SA Up/Mid + S1 -100…-34 %"; the names alone where every position does the same, '' without a control.
function whereText(controls, parts, names) {
    const percent = (i) => Math.round(((i + KNOB_MIN) * 100) / KNOB_MAX);
    const shown = controls.map((control, d) => {
        if (!parts[d]) return null;
        const list = parts[d].map(([a, b]) => (control.type === 'knob' ? `${percent(a)}…${percent(b)} %` : control.positions[a].label));
        return `${names[control.id] || control.id} ${list.join('/')}`;
    }).filter(Boolean);
    return (shown.length ? shown : controls.map((control) => names[control.id] || control.id)).join(' + ');
}

// How far a stick moves its channel, in every combination of the switches: { us } or { us, reason, detail }
function stickTravel({ channel, found, linkChannels, minCheck, budget }) {
    const path = found.travel();
    let us = [Infinity, -Infinity];
    let problem = null;
    const done = eachCombination(path.controls, budget, (_, state) => {
        const [low, mid, high] = [KNOB_MIN, 0, KNOB_MAX].map((stick) => receivedMicros(path.output({ ...state, stick }), channel, linkChannels));
        const all = [...low, ...mid, ...high];
        us = [Math.min(us[0], ...all), Math.max(us[1], ...all)];
        const throttle = found.stick === 'Thr';
        const [below, above] = throttle ? [Math.min(...mid), Math.max(...mid)] : [STICK_CENTER, STICK_CENTER];
        if (all.some((v) => v < PULSE_MIN || v > PULSE_MAX)) {
            problem = { reason: 'PULSE', detail: '' };
        } else if (throttle && Math.max(...low) >= minCheck) {
            problem = { reason: 'THROTTLE_LOW', detail: Math.max(...low) };
        } else if (below - Math.max(...low) < STICK_MOVES_US || Math.min(...high) - above < STICK_MOVES_US
            || (!throttle && mid.some((v) => Math.abs(v - STICK_CENTER) > STICK_CENTER_US))) {
            problem = { reason: 'TRAVEL', detail: [low, mid, high].map((v) => v[0]).join(' / ') };
        }
        return !problem;
    });
    return done ? { us, ...problem } : { reason: 'TOO_COMPLEX', detail: '' };
}

// Stick channels against the FC's stick order
function compareSticks({ evaluator, start, rcmap, replaced, linkChannels, minCheck, budget }) {
    return [...rcmap].map((letter, i) => {
        const channel = i + 1;
        const expected = EDGETX_STICK_SOURCES[letter];
        const found = replaced(channel) || tryTo(() => evaluator.stick(start + channel));
        const row = { channel, expected, actual: found.stick || null, reversed: Boolean(found.reversed), us: null, status: 'different', reason: null, detail: '' };
        if (found.reason) return { ...row, status: 'unknown', reason: found.reason, detail: found.detail };
        if (found.stick !== expected || found.reversed) return row;
        const travel = tryTo(() => stickTravel({ channel, found, linkChannels, minCheck, budget }));
        if (!travel.reason) return { ...row, us: travel.us, status: 'same' };
        return { ...row, ...travel, status: ['TRAVEL', 'THROTTLE_LOW'].includes(travel.reason) ? 'different' : 'unknown' };
    });
}

function compareChannel({ channel, fed, actual, expected, budget, names }) {
    const a = actual.channel(channel);
    const e = expected ? expected.channel(channel) : null;
    const refIds = idsOn(actual.ranges, channel);
    const expIds = expected ? idsOn(expected.ranges, channel) : [];
    const unknown = ({ reason, detail = '' }) => [{ channel, where: '', us: null, ids: refIds, expected: expIds, status: 'unknown', reason, detail }];
    if (!expected && !refIds.length) {
        // No mode of the FC hangs on it, whatever it sends
        const where = (a.controls || []).map((c) => names[c.id] || c.id).join(' + ');
        return fed ? [{ channel, where, us: null, ids: [], expected: [], status: 'free', reason: null, detail: '' }] : [];
    }
    if (a.reason) return unknown(a);
    if (e && e.reason) return unknown(e);
    const meant = Boolean(e) && (e.fed || expIds.length > 0);
    if (!a.fed && !refIds.length && !meant) return [];
    const knob = meant && !expIds.length && e.controls.some((c) => c.type === 'knob');
    const modes = refIds.length > 0 || expIds.length > 0;
    if (!a.fed && !modes && !knob) return [];

    const controls = a.controls.slice().sort((x, y) => (x.id < y.id ? -1 : 1));
    if (meant) {
        const wrong = checkTypes(e.controls, actual, expected);
        if (wrong) return unknown(wrong);
        e.controls.forEach((c) => { if (!controls.some((o) => o.id === c.id)) controls.push(c); });
    }
    const hasKnob = controls.some((c) => c.type === 'knob');
    const raw = [];
    const done = eachCombination(controls, budget, (i, state) => {
        const now = a.in(state);
        const want = meant ? e.in(state) : null;
        // Without a value there is nothing to say about the position; else a pulse INAV drops comes first
        const first = [now, want].find((r) => r && r.reason && !r.us) || [want, now].find((r) => r && r.reason === 'PULSE')
            || [now, want].find((r) => r && r.reason) || {};
        raw.push({
            output: now.output, now, wanted: want && want.output, want, reason: first.reason || null, detail: first.detail || '',
            us: now.us && (!want || want.us) ? now.us : null, passage: '',
        });
    });
    if (!done) return unknown({ reason: 'TOO_COMPLEX' });
    // The same reason everywhere: one row, as for a channel that cannot be built
    if (raw.every((cell) => !cell.us && cell.reason === raw[0].reason && cell.detail === raw[0].detail)) return unknown(raw[0]);
    markPassages(controls, raw);
    const outcomes = [];
    const numbers = new Map();
    const cells = raw.map(({ output, now, wanted, want, reason, detail, us, passage }) => {
        // A channel without modes only counts as the same with the same value
        const equal = modes || wanted === output;
        let outcome = { ids: now.ids, expected: want ? want.ids : [], equal, reason, detail };
        if (passage) outcome = { ids: [], expected: [], passage };
        else if (!us) outcome = { ids: refIds, expected: want && want.us ? want.ids : expIds, equal: false, reason, detail };
        const key = passage || [outcome.ids, outcome.expected, outcome.equal, reason, detail, us && !hasKnob && modes ? output : '', Boolean(us)].join('|');
        if (!numbers.has(key)) numbers.set(key, outcomes.push(outcome) - 1);
        return { outcome: numbers.get(key), us };
    });

    const rows = summarize(controls, cells);
    if (rows.length > MAX_ROWS) return unknown({ reason: 'TOO_COMPLEX' });
    return rows.map((row) => {
        const { ids, expected: want, equal, reason = null, detail = '', passage } = outcomes[row.outcome];
        let status = 'same';
        if (passage) status = 'passage';
        else if (reason) status = 'unknown';
        else if (!expected) status = 'shown';
        else if (ids.join() !== want.join() || !equal) status = ids.length || (knob && !equal) ? 'different' : 'none';
        return { channel, where: whereText(controls, row.parts, names), us: row.us, ids, expected: want, status, reason, detail };
    });
}

// Is a mode on in every position, over all of its channels (several ranges: OR)? null = not known.
function alwaysOn(id, actual, budget) {
    const all = [...new Set(actual.ranges.filter((r) => r.id === id).map(channelOf))].map((ch) => actual.channel(ch));
    const known = all.filter((c) => !c.reason);
    const controls = new Map(known.flatMap((c) => c.controls).map((c) => [c.id, c]));
    let off = false;
    let unsure = false;
    const done = eachCombination([...controls.values()], budget, (_, state) => {
        const now = known.map((c) => c.in(state));
        if (now.some((r) => !r.reason && r.ids.includes(id))) return true;
        if (now.some((r) => r.reason)) unsure = true;
        else off = true;
        return !off;
    });
    if (!done) return null;
    if (off) return known.length < all.length ? null : false;
    return unsure ? null : true;
}

// Why the wizard cannot say what the positions are meant to do; null = it can.
function noExpectation(wizard, board) {
    const boards = Object.values(TEMPLATE_RADIO_BOARDS).flat();
    if (!boards.includes(board)) return 'NO_TEMPLATE';
    if (!wizard || !(TEMPLATE_RADIO_BOARDS[wizard.transmitter] || []).includes(board)) return 'OTHER_RADIO';
    if (!wizard.yaml || wizard.hasErrors) return 'WIZARD_ERRORS';
    return null;
}

const blockedBy = (code, detail = '', reason = null) => ({ state: 'blocked', code, detail, reason });

// compareRadioModel({ modelText, radioText, reference, fc, wizard, linkChannels })
//   modelText, radioText: MODELS/model<n>.yml and RADIO/radio.yml of the same card
//   reference: 'fc' | 'wizard'
//   fc:        { ranges: FC.MODE_RANGES as stored, rcmap: 'AETR', rangeLogic: 'OR' | 'AND', conditions:
//              logic conditions }, each null while it is not read: then nothing is compared (ranges: with 'fc');
//              minCheck: min_check, null = its default
//   wizard:    { transmitter, yaml, ranges, hasErrors } of the model chosen in the wizard, null without one;
//              not looked at with 'fc'
//   linkChannels: RC channels the link transmits (radioWizardKnobs.js)
// Returns { state: 'blocked', code, detail, reason (MODEL_NOT_EVALUABLE) } or
// { state: 'done', result, counts: { different, open }, noModule, rows, modes, sticks }
//   noModule: the model has no RF module yet; not counted, the wizard's own export has none either
//   rows:   { channel, where, us: [min, max] | null, ids (on now; with status unknown and no us: on this
//           channel), expected, status, reason, detail }
//           status: unknown (reason), with 'wizard' same | different (other mode, or other value of a knob)
//                   | none (nothing triggered), with 'fc' shown | free (channel without a mode; not counted);
//                   passage (a knob crosses the border between two clear ranges; not counted)
//   modes:  modes of the reference with a problem { id, channels, status, level: 'error' | 'warn' | 'info' }, status:
//           unreachable (no position reaches it) | unknown | always (on in every position, only 'fc'; not counted
//           as 'info')
//   sticks: { channel, expected, actual, reversed, us: [min, max] | null, status same | different | unknown, reason,
//           detail }; different with a reason: the right stick, but it does not move the channel far enough
//   result: 'differs' with any deviation, else 'open' with anything unknown, else 'match' ('wizard': all the
//           same) or 'reachable' ('fc': every mode can be reached, COMPARE_FIRST switched off, sticks right)
export function compareRadioModel({ modelText, radioText, reference, fc, wizard, linkChannels }) {
    const againstWizard = reference === 'wizard';
    const stored = fc && Array.isArray(fc.ranges) && fc.ranges.length > 0;
    if ((!againstWizard && !stored) || !fc || !fc.rcmap || !fc.rangeLogic || !Array.isArray(fc.conditions)) return blockedBy('FC_UNREAD');
    let model;
    let radio;
    try {
        radio = parseEdgetxYaml(radioText);
    } catch (e) {
        if (!(e instanceof UnreadableYaml)) throw e;
        return blockedBy('RADIO_UNREADABLE', e.message);
    }
    try {
        model = parseEdgetxYaml(modelText);
    } catch (e) {
        if (!(e instanceof UnreadableYaml)) throw e;
        return blockedBy('MODEL_UNREADABLE', e.message);
    }
    const board = String(text(radio, 'board', '') || '').toLowerCase();
    const missing = againstWizard ? noExpectation(wizard, board) : null;
    if (missing) return blockedBy(missing, board);
    const ranges = usable(againstWizard ? wizard.ranges : fc.ranges);
    if (!againstWizard && !ranges.length) return blockedBy('NO_MODES');

    const ready = tryTo(() => {
        const found = moduleLink(model);
        return { link: found, evaluator: createEvaluator({ model, radio, board, start: found.start }) };
    });
    if (ready.reason) return blockedBy('MODEL_NOT_EVALUABLE', ready.detail, ready.reason);
    const { evaluator, link } = ready;

    const taken = overriddenChannels(fc.conditions);
    const replaced = (ch) => (taken === null || taken.includes(ch) ? { reason: 'FC_OVERRIDE', detail: `CH${ch}` } : null);
    // With AND a mode needs all of its ranges at once (updateActivatedModes, inav rc_modes.c:254-300)
    const several = (id, list) => fc.rangeLogic !== 'OR' && list.filter((r) => r.id === id).length > 1;
    const actual = system({
        evaluator, start: link.start, ranges, linkChannels,
        blocked: (ch) => {
            if (ch > linkChannels || ch > RC_CHANNEL_COUNT) return { reason: 'LINK', detail: linkChannels };
            if (ch === FIRST_AUX_CHANNEL && link.armSwitch) return { reason: 'ARM_SWITCH', detail: '' };
            if (replaced(ch)) return replaced(ch);
            return idsOn(ranges, ch).some((id) => several(id, ranges)) ? { reason: 'RANGE_LOGIC', detail: '' } : null;
        },
    });
    const radioTemplate = Object.values(TEMPLATES).find((t) => (TEMPLATE_RADIO_BOARDS[t.id] || []).includes(board));
    const knobs = (radioTemplate && KNOB_SOURCES[radioTemplate.edgetxBoard]) || {};
    const names = Object.fromEntries(Object.entries(knobs).map(([label, id]) => [id, label]));
    let expected = null;
    if (againstWizard) {
        const template = TEMPLATES[wizard.transmitter];
        expected = system({
            evaluator: createEvaluator({ model: parseEdgetxYaml(wizard.yaml), radio: templateRadio(template), board: template.edgetxBoard }),
            ranges: usable(wizard.ranges), linkChannels,
        });
    }

    const budget = { left: MAX_EVALUATIONS };
    const sticks = compareSticks({
        evaluator, start: link.start, rcmap: fc.rcmap, replaced, linkChannels, minCheck: fc.minCheck || MIN_CHECK_DEFAULT, budget,
    });
    const channels = new Set(Array.from({ length: Math.min(linkChannels, RC_CHANNEL_COUNT) - FIRST_AUX_CHANNEL + 1 }, (_, i) => i + FIRST_AUX_CHANNEL));
    ranges.concat(expected ? expected.ranges : []).forEach((r) => channels.add(channelOf(r)));
    const importance = (ids) => Math.min(COMPARE_FIRST.length, ...ids.map((id) => COMPARE_FIRST.indexOf(id)).filter((i) => i >= 0));
    const groups = [...channels].sort((a, b) => a - b).map((channel) => compareChannel({
        channel, fed: evaluator.feeds(link.start + channel), actual, expected, budget, names,
    }));
    const rank = (rows) => importance(againstWizard ? rows.flatMap((row) => row.ids.concat(row.expected)) : idsOn(ranges, rows[0].channel));
    const rows = groups.filter((g) => g.length).sort((a, b) => rank(a) - rank(b)).flat();

    const modes = [...new Set(ranges.map((r) => r.id))].map((id) => {
        const own = [...new Set(ranges.filter((r) => r.id === id).map(channelOf))];
        const reached = rows.some((row) => row.us && !row.reason && row.ids.includes(id));
        const open = rows.some((row) => row.status === 'unknown' && own.includes(row.channel));
        const critical = COMPARE_FIRST.includes(id);
        let status = open ? 'unknown' : 'unreachable';
        if (reached) {
            const always = againstWizard ? false : alwaysOn(id, actual, budget);
            // Many pilots keep a mode on for good; whether the others are is only worth a note
            if (always === false || (always === null && !critical)) return null;
            status = always ? 'always' : 'unknown';
        }
        return { id, channels: own, status, level: { always: critical ? 'error' : 'info', unreachable: 'error', unknown: 'warn' }[status] };
    }).filter(Boolean).sort((a, b) => importance([a.id]) - importance([b.id]));

    const all = [...rows, ...modes, ...sticks];
    const count = (...states) => all.filter((x) => states.includes(x.status) && x.level !== 'info').length;
    const counts = { different: count('different', 'none', 'unreachable', 'always'), open: count('unknown') };
    let result = againstWizard ? 'match' : 'reachable';
    if (counts.different) result = 'differs';
    else if (counts.open || !rows.length) result = 'open';
    return { state: 'done', result, counts, noModule: link.none, rows, modes, sticks };
}
