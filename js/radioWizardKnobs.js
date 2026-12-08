'use strict';

// Knobs and sliders in the Modes & Radio Wizard panel: the two models of the panel (own assignment,
// preset) together with the assigned knobs, and what the choice boxes offer. Pure: no DOM, no FC, no
// MSP. Channels, steps and limits: js/radioSetup/knobs.js.

import {
    TEMPLATES, MODES, PRESET_STAGE, FIRST_AUX_CHANNEL, RC_CHANNEL_COUNT, KNOB_STEP_COUNTS, modeById, toFcModeRanges,
    isKnobChannel, isKnobMode, knobLayout, planKnobs, sanitizeKnobs,
} from './radioSetup/index.js';
import { buildWizardView, edgetxExport, presetExport, previewRanges } from './radioWizardPanel.js';
import { presetAvatarView } from './radioWizardPreset.js';
import { modeRangesChanged } from './radioWizardVideo.js';

// { <TEMPLATES key>: { <knob>: assignment } }, own store key, so a setup stored before knobs could be
// assigned stays as it is. Read through normalizeKnobs().
export const RADIO_WIZARD_KNOBS_STORE_KEY = 'radioWizardKnobs';

// { <FC key>: 8 | 12 | 16 }, RC channels the radio link of that aircraft transmits (js/fcIdentity.js).
export const RADIO_WIZARD_LINK_STORE_KEY = 'radioWizardLinkChannels';
export const LINK_CHANNELS = Object.freeze([8, 12, 16]);
const DEFAULT_LINK_CHANNELS = 12;

export function normalizeLinkChannels(value) {
    return LINK_CHANNELS.includes(value) ? value : DEFAULT_LINK_CHANNELS;
}

// ---- what a channel does ---------------------------------------------------------------------------

// Functions of the Servo Wizard's channel plan (its radioChannelPlan) with a name in the locale file.
export const SERVO_FUNCTIONS = Object.freeze(['camber', 'butterfly', 'spoiler', 'gear', 'mast', 'gimbalTilt', 'gimbalPan', 'gimbalRoll']);

// { channel: [{ function } or { name }] } from the stored Servo Wizard build of this FC ({ build,
// result }), only while the FC still has the rules that wizard wrote, by servo and input in their
// order (weights are tuned in the Mixer tab); else {}. The plan only gives names: which channels are
// needed always comes from the FC's rules. rules: used servo rules of the FC [{ target, input }].
export function servoPlanFunctions(entry, rules) {
    const result = entry && entry.result;
    const plan = result && result.radio && result.radio.channels;
    if (!Array.isArray(plan) || !Array.isArray(result.rules) || !Array.isArray(rules)) return {};
    const written = result.rules.map((r) => (Array.isArray(r) ? [Number(r[0]), Number(r[1])] : null));
    if (JSON.stringify(written) !== JSON.stringify(rules.map((r) => [Number(r.target), Number(r.input)]))) return {};
    const out = {};
    plan.forEach((c) => {
        if (!c || !Number.isInteger(c.channel)) return;
        let what = null;
        if (SERVO_FUNCTIONS.includes(c.function)) what = { function: c.function };
        else if (typeof c.name === 'string' && c.name.trim()) what = { name: c.name.trim() };
        if (what) (out[c.channel] = out[c.channel] || []).push(what);
    });
    return out;
}

// ---- choices ---------------------------------------------------------------------------------------

// Assignment <-> option value: none '' / proportional 'ch9' / steps 'steps3'.
export function encodeKnob(entry) {
    if (!entry) return '';
    return entry.steps ? `steps${entry.steps.length}` : `ch${entry.channel}`;
}

// Options of a knob: free, every channel the FC's servo rules read (none while they are not read),
// the step counts. A stored channel the FC does not read stays listed for its own knob, so the box
// shows what is set. [{ value, channel?, steps? }]
export function knobChoices(entry, servoChannels) {
    const channels = (servoChannels || []).filter(isKnobChannel);
    if (entry && entry.channel && !channels.includes(entry.channel)) channels.push(entry.channel);
    return [{ value: '' }]
        .concat(channels.map((channel) => ({ value: `ch${channel}`, channel })))
        .concat(KNOB_STEP_COUNTS.map((steps) => ({ value: `steps${steps}`, steps })));
}

// Options of one step: free and every mode that may sit on a knob. As cellChoices().
export function knobStepChoices() {
    return [{ value: '', label: null }].concat(MODES.filter((m) => isKnobMode(m.id)).map((m) => ({ value: String(m.id), label: m.name })));
}

// New assignments with a choice of knobChoices(); another step count keeps the modes that still have
// a step. Anything that is no choice changes nothing.
export function setKnob(template, knobs, name, value, servoChannels) {
    const next = sanitizeKnobs(template, knobs);
    const choice = knobChoices(next[name], servoChannels).find((c) => c.value === value);
    if (!choice) return next;
    const before = next[name] && next[name].steps ? next[name].steps : [];
    delete next[name];
    if (choice.channel) next[name] = { channel: choice.channel };
    if (choice.steps) next[name] = { steps: Array.from({ length: choice.steps }, (_, p) => before[p] ?? null) };
    return sanitizeKnobs(template, next);
}

// New assignments with the mode of one step ('' = none), as chosen from knobStepChoices().
export function setKnobStep(template, knobs, name, pos, value) {
    const next = sanitizeKnobs(template, knobs);
    const steps = next[name] && next[name].steps;
    if (!steps || !Number.isInteger(pos) || pos < 0 || pos >= steps.length || !knobStepChoices().some((c) => c.value === value)) return next;
    steps[pos] = value === '' ? null : Number(value);
    return next;
}

// ---- models ----------------------------------------------------------------------------------------

// Rows of the avatar and the table, one per knob:
//   value (option of knobChoices), steps (true = one cell per step), channel (null = not mixed),
//   edges (of the steps), functions (what the proportional channel does, servoPlanFunctions) and
//   cells: the steps as the cells of a switch; one empty cell for a proportional knob, none when free.
function knobRows(plan, functions) {
    return plan.knobs.map(({ name, type, entry, channel, edges }) => {
        const cell = (id, pos) => ({
            pos, label: String(pos + 1), value: id === null ? '' : String(id), text: id === null ? '' : modeById(id).name,
            modes: id === null ? [] : [id], src: id === null ? null : 'user', locked: false,
        });
        const steps = Boolean(entry && entry.steps);
        let cells = [];
        if (entry) cells = (steps ? entry.steps : [null]).map(cell);
        return {
            sw: name, type, value: encodeKnob(entry), steps, channel, edges, cells,
            wanted: entry && entry.channel ? entry.channel : null,
            functions: (entry && entry.channel && functions[entry.channel]) || [],
        };
    });
}

// What ExpressLRS 4.1.0 leaves on a channel it does not transmit (src/...): CH14 is a copy of the arm
// state (lib/OTA/OTA.cpp:353-354, 458), CH15 the link quality and CH16 the RSSI
// (src/rx-serial/SerialCRSF.cpp:51-66). The others are never set (common.cpp:193-197, 0xffff = 2047 in
// the 11 bit of CRSF = 2159 us), which INAV drops as an invalid pulse and stays at 1500 us
// (rx.c:274-275, 491-492). Full Res 8ch transmits CH1-8 only (OTA.cpp:243-278, 428 ff., 489-491).
const NOT_TRANSMITTED = Object.freeze([
    { key: 'center', first: 1, last: 13, text: 'stays at 1500 us' },
    { key: 'arm', first: 14, last: 14, text: 'follows ARM' },
    { key: 'quality', first: 15, last: 15, text: 'follows the link quality' },
    { key: 'rssi', first: 16, last: RC_CHANNEL_COUNT, text: 'follows the signal strength' },
]);

// Errors for switches, knobs and preset channels that switch a mode or move a servo above the channels
// of the link: a mode there would be on all the time, or go on with ARM or a weak link.
function linkFindings(ranges, mixes, linkChannels) {
    const used = ranges.concat(mixes.filter((m) => !m.weights).map((m) => ({ sw: m.name, channel: m.channel })))
        .filter((u) => u.channel > linkChannels)
        .sort((a, b) => a.channel - b.channel);
    return NOT_TRANSMITTED.map(({ key, first, last, text }) => {
        const list = [...new Set(used.filter((u) => u.channel >= first && u.channel <= last).map((u) => `${u.sw} (CH${u.channel})`))].join(', ');
        return list && {
            level: 'error', code: 'LINK_CHANNELS', text: `${list}: the radio link transmits only ${linkChannels} channels; with ExpressLRS the channel ${text}`,
            i18n: { key: `auxiliaryRadioWizardLink_${key}`, params: [list, String(linkChannels)] },
        };
    }).filter(Boolean);
}

// Ranges and findings of the knobs and the radio link added to a view (buildWizardView) or preset
// (presetExport). The note on Hybrid only concerns a link with 12 channels.
function withKnobs(model, plan, link) {
    const linkChannels = normalizeLinkChannels(link);
    const ranges = model.ranges.concat(previewRanges(plan.ranges)).sort((a, b) => a.channel - b.channel || a.start - b.start || a.id - b.id);
    const findings = plan.findings.filter((f) => f.code !== 'ELRS_HYBRID' || linkChannels === DEFAULT_LINK_CHANNELS)
        .concat(linkFindings(ranges, plan.mixes, linkChannels));
    return {
        ...model,
        findings: model.findings.concat(findings),
        hasErrors: model.hasErrors || findings.some((f) => f.level === 'error'),
        ranges,
        fcRanges: toFcModeRanges(ranges.map((r) => ({ id: r.id, auxChannelIndex: r.channel - FIRST_AUX_CHANNEL, range: { start: r.start, end: r.end } }))),
    };
}

// The pilot's own assignment, switches and knobs: { view, edgetx } as buildWizardView() and
// edgetxExport() return them, view.knobs = rows of the knobs. One plan for the preview, the ranges of
// "Apply to Modes", the file and the SD card.
//   servoChannels, conditionChannels, triggerChannels: see planKnobs(); functions: servoPlanFunctions()
//   linkChannels: LINK_CHANNELS, anything else counts as the default
export function assignmentModel({
    transmitter, stage, overrides = {}, knobs = {}, servoChannels = null, conditionChannels = null, triggerChannels = null, functions = {},
    linkChannels, rcMap = null, existingFiles = [], modelName = '',
}) {
    const template = TEMPLATES[transmitter];
    const layout = knobLayout({ template, stage, knobs, servoChannels, conditionChannels });
    const switches = buildWizardView({ transmitter, stage, overrides, layout });
    const plan = planKnobs({
        template, knobs, servoChannels, conditionChannels, triggerChannels, takenChannels: switches.rows.filter((row) => row.channel).map((row) => row.channel),
    });
    const view = { ...withKnobs(switches, plan, linkChannels), knobs: knobRows(plan, functions) };
    return { view, edgetx: edgetxExport({ view, overrides, rcMap, existingFiles, modelName, layout, knobs: plan.mixes }) };
}

// A preset model with the pilot's knobs on channels the preset leaves free: { view, edgetx }; edgetx
// is the presetExport() result (also what planApply() reads), view the avatar view of the preset's
// stage. The preset's switches are the same with and without knobs; with knobs its channels from CH8
// on leave the same channels free as the pilot's own assignment does.
export function presetModel({
    transmitter, preset, knobs = {}, servoChannels = null, conditionChannels = null, triggerChannels = null, functions = {}, linkChannels,
    reservedChannels = [], ...rest
}) {
    const layout = knobLayout({ template: TEMPLATES[transmitter], stage: PRESET_STAGE[preset], knobs, servoChannels, conditionChannels });
    const options = { ...rest, reservedChannels: reservedChannels.concat(layout ? layout.avoid.filter(isKnobChannel) : []) };
    const bare = presetExport({ transmitter, preset, ...options });
    const plan = planKnobs({
        template: TEMPLATES[transmitter], knobs, servoChannels, conditionChannels, triggerChannels, takenChannels: bare.channels.map((c) => c.channel),
    });
    const exported = plan.mixes.length ? presetExport({ transmitter, preset, ...options, knobs: plan.mixes }) : bare;
    const edgetx = withKnobs(exported, plan, linkChannels);
    edgetx.ok = exported.ok && !edgetx.hasErrors;
    const view = presetAvatarView(buildWizardView({ transmitter, stage: PRESET_STAGE[preset] }), exported.channels);
    return { view: { ...view, knobs: knobRows(plan, functions) }, edgetx };
}

// ---- before the model goes to the radio --------------------------------------------------------------

// The radio model against the mode ranges the FC has stored, before it is saved or written. The FC
// keeps its ranges until "Apply to Modes" and Save, while the model may put another switch, knob or
// slider on their channels.
//   edgetx:       edgetxExport() or presetExport() result; plan: planApply() of the same model
//   storedRanges: FC.MODE_RANGES as last read or saved, null = not known (a save was not confirmed)
//   knobs:        view.knobs
// Returns { edgetx, findings, outdated }: edgetx with ok = false while a stored mode sits on the
// channel of a proportional knob or the FC cannot hold the ranges; findings say why (the second one
// is a finding of the plan). outdated: the FC has other ranges than Apply would give it. Modes Apply
// keeps or leaves out on this FC do not count.
export function checkStoredRanges({ edgetx, plan, storedRanges, knownIds = [], knobs = [] }) {
    const findings = [];
    const proportional = knobs.filter((k) => k.channel && !k.steps);
    if (storedRanges === null) {
        if (proportional.length) {
            findings.push({
                level: 'error', code: 'STORED_UNKNOWN', text: 'The mode ranges on the flight controller are not known',
                i18n: { key: 'auxiliaryRadioWizardStoredUnknown' },
            });
        }
    } else {
        proportional.forEach((k) => {
            const stored = storedRanges.filter((r) => r.range.start < r.range.end && r.auxChannelIndex + FIRST_AUX_CHANNEL === k.channel);
            const report = (code, key, ids) => {
                if (!ids.length) return;
                const names = [...new Set(ids)].map((id) => (modeById(id) ? modeById(id).name : `box #${id}`)).join(', ');
                findings.push({
                    level: 'error', code, text: `${k.sw} would switch ${names}: stored on CH${k.channel} of the flight controller`,
                    i18n: { key, params: [k.sw, names, String(k.channel)] },
                });
            };
            const ids = stored.map((r) => r.id);
            report('STORED_MODE', 'auxiliaryRadioWizardStoredMode', ids.filter((id) => knownIds.includes(id)));
            report('STORED_MODE_KEPT', 'auxiliaryRadioWizardStoredModeKept', ids.filter((id) => !knownIds.includes(id)));
        });
    }
    const tooMany = plan.findings.some((f) => f.code === 'TOO_MANY_RANGES');
    return {
        edgetx: { ...edgetx, ok: edgetx.ok && !tooMany && findings.length === 0 },
        findings,
        outdated: storedRanges === null || modeRangesChanged(plan.wanted, storedRanges, knownIds),
    };
}
