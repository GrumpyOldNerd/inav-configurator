'use strict';

// Saved models of the Modes & Radio Wizard: the pilot's own Custom assignments and his presets with his own knobs
// and sliders, each saved under a name for the transmitter template they were made on and offered in the Model
// dropdown of that template only. Pure: no DOM, no FC, no MSP; the tab (tabs/auxiliary.js) asks before it
// overwrites, removes or discards anything.
//
// Two models are worked on per transmitter, both in the setup (js/radioWizardPanel.js normalizeWizardSetup):
//   the Custom model: its overrides, its name as typed (names) and the saved Custom model it is a copy of (saved);
//   the preset:       its name as typed (presetNames) and the saved preset model it is a copy of (presetSaved);
//                     which preset it is, is the model choice (js/radioWizard.js RADIO_WIZARD_MODELS).
// Knobs and sliders come from the knob store (js/radioWizardKnobs.js) and are shared by both, as they always were.
// A saved Custom model is a copy of overrides and knobs under a name, a saved preset model a copy of the preset it
// rests on, its switch changes (setup.presetChanges, kept per preset, js/radioWizardEdit.js applyControl()) and the knobs.
// Choosing a saved model copies it back. Changes stay where they are
// until saved: switching the transmitter keeps them (each template has its own), choosing another saved model
// replaces them, and lostChanges() says when that would lose something.
//
// state: { transmitter, model, setup, knobs } as in js/radioWizardEdit.js, plus customs
// (normalizeCustomModels). Every function returns a new one.

import { TEMPLATES, PROFILES, EDGETX_BOARDS, radioTemplateId, sanitizeKnobs, invalidNameChars } from './radioSetup/index.js';
import { RADIO_WIZARD_MODEL_ASSIGNMENT, RADIO_WIZARD_MODELS, wizardModelPreset } from './radioWizard.js';
import { CUSTOM_NAME_STORE_MAX, sanitizeOverrides, presetCellChanges, sanitizeChannelPins } from './radioWizardPanel.js';

// { <TEMPLATES key>: [{ name, overrides, knobs, channels } | { name, preset, knobs, changes }] }: a Custom model, or a preset
// model (preset: key of the preset it rests on, changes: the pilot's switch changes on it, radioWizardPanel.js
// presetCellChanges(), since 10.12.2026; an entry without them is the preset as it is). Entries without preset are
// Custom models, as in stores from before the preset models. channels: the pilot's own channels of switches of a Custom
// model (setup.channels, radioWizardPanel.js sanitizeChannelPins()), only when there are some: missing = all automatic.
export const RADIO_WIZARD_CUSTOM_STORE_KEY = 'radioWizardCustomModels';

// Option value of a saved model in the Model dropdown: prefix + name, for both kinds (one name is one model of a
// template). 'assignment' is the Custom model being worked on, the presets have their keys (RADIO_WIZARD_MODELS).
export const CUSTOM_SAVED_PREFIX = 'saved:';

const PRESETS = RADIO_WIZARD_MODELS.filter(wizardModelPreset);

function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Spaces at the ends dropped, runs of white space as one space.
export function cleanCustomName(text) {
    return String(text ?? '').replace(/\s+/g, ' ').trim();
}

// Two names are the same model when they only differ in case or white space.
const keyOf = (name) => cleanCustomName(name).toLowerCase();

const isPresetEntry = (entry) => Boolean(entry) && typeof entry.preset === 'string';

// A Custom entry with its own channels, the key only when there are some (stores from before have none)
const withChannels = (entry, channels) => (channels && Object.keys(channels).length ? { ...entry, channels } : entry);

// Longest model name the radio of the template takes (EDGETX_BOARDS[board].modelNameMax), 0 = no template.
export function customNameMax(templateId) {
    const template = TEMPLATES[templateId];
    const board = template && EDGETX_BOARDS[template.edgetxBoard];
    return board ? board.modelNameMax : 0;
}

// Why a name cannot be saved, null when it can: { code, params }, text auxiliaryRadioWizardCustomName_<code>.
//   EMPTY     nothing but white space
//   TOO_LONG  longer than the radio takes ($1 = the most it takes)
//   CHARS     characters EdgeTX does not keep ($1 = those characters); the radio file would change them
// A saved name therefore goes into the radio file exactly as it is.
export function customNameProblem(templateId, raw) {
    const name = cleanCustomName(raw);
    if (!name) return { code: 'EMPTY', params: [] };
    const max = customNameMax(templateId);
    if (name.length > max) return { code: 'TOO_LONG', params: [String(max)] };
    const chars = invalidNameChars(name);
    if (chars.length) return { code: 'CHARS', params: [chars.join(' ')] };
    return null;
}

// Saved models of every template, read from the store. Entries without a name, of no template, of a preset this
// configurator does not know, or with a name that is already there (case, white space, also of the other kind) are
// left out; overrides and knobs are cleaned as the working ones are. A name the radio would not take as it is
// stays: the model is still there to be used and renamed, only saving under that name is refused.
export function normalizeCustomModels(stored) {
    const state = isObject(stored) ? stored : {};
    const out = {};
    Object.keys(TEMPLATES).forEach((id) => {
        out[id] = [];
        (Array.isArray(state[id]) ? state[id] : []).forEach((entry) => {
            if (!isObject(entry) || typeof entry.name !== 'string') return;
            const name = cleanCustomName(entry.name.slice(0, CUSTOM_NAME_STORE_MAX));
            if (!name || out[id].some((e) => keyOf(e.name) === keyOf(name))) return;
            const knobs = sanitizeKnobs(TEMPLATES[id], entry.knobs);
            if (entry.preset === undefined || entry.preset === null) {
                out[id].push(withChannels({ name, overrides: sanitizeOverrides(TEMPLATES[id], PROFILES[id], entry.overrides), knobs },
                    sanitizeChannelPins(TEMPLATES[id], entry.channels)));
            } else if (PRESETS.includes(entry.preset)) {
                out[id].push({ name, preset: entry.preset, knobs, changes: presetCellChanges(id, entry.preset, entry.changes) });
            }
        });
    });
    return out;
}

// What goes into the store: the saved models, and whatever the store holds for a template this
// configurator does not know (a newer one may), untouched.
export function customStoreValue(customs, stored) {
    const kept = {};
    if (isObject(stored)) {
        Object.keys(stored).filter((id) => !TEMPLATES[id]).forEach((id) => { kept[id] = stored[id]; });
    }
    return { ...kept, ...customs };
}

// The saved model of that name, of either kind, null = none.
export function findCustom(customs, templateId, name) {
    return ((customs && customs[templateId]) || []).find((e) => keyOf(e.name) === keyOf(name)) || null;
}

// The setup with saved[id] set to the stored name of that Custom model and presetSaved[id] to that of that preset
// model, null where it is gone or of the other kind.
export function linkCustoms(setup, customs) {
    const link = (map, preset) => {
        const out = {};
        Object.keys(map || {}).forEach((id) => {
            const entry = map[id] === null ? null : findCustom(customs, id, map[id]);
            out[id] = entry && isPresetEntry(entry) === preset ? entry.name : null;
        });
        return out;
    };
    const next = { ...setup, saved: link(setup.saved, false) };
    if (setup.presetSaved) next.presetSaved = link(setup.presetSaved, true);
    return next;
}

function templateOf(state) {
    return radioTemplateId(state.transmitter);
}

function linkedOf(state, preset) {
    const id = templateOf(state);
    const map = preset ? state.setup.presetSaved : state.setup.saved;
    const name = id && map ? map[id] : null;
    const entry = name ? findCustom(state.customs, id, name) : null;
    return entry && isPresetEntry(entry) === preset ? entry : null;
}

// The saved Custom model the Custom model of this transmitter is a copy of, null = none.
export function linkedCustom(state) {
    return linkedOf(state, false);
}

// The saved preset model the preset of this transmitter is a copy of, null = none.
export function linkedPreset(state) {
    return linkedOf(state, true);
}

// That of the two the dropdown shows.
export function linkedModel(state) {
    return linkedOf(state, wizardModelPreset(state.model) !== null);
}

// Objects compared regardless of the order of their keys
function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (isObject(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
    return JSON.stringify(value === undefined ? null : value);
}

const same = (a, b) => canonical(a) === canonical(b);
const isEmpty = (value) => Object.keys(value).length === 0;

function ownCustom(state, id) {
    return {
        name: cleanCustomName(state.setup.names ? state.setup.names[id] : ''),
        overrides: sanitizeOverrides(TEMPLATES[id], PROFILES[id], state.setup.overrides[id]),
        knobs: sanitizeKnobs(TEMPLATES[id], state.knobs[id]),
        channels: sanitizeChannelPins(TEMPLATES[id], state.setup.channels ? state.setup.channels[id] : null),
    };
}

const channelsOf = (entry) => (entry && entry.channels) || {};

function ownPresetName(state, id) {
    return cleanCustomName(state.setup.presetNames ? state.setup.presetNames[id] : '');
}

// The pilot's switch changes on a preset of the template, {} = none
function ownPresetChanges(state, id, preset) {
    const all = state.setup.presetChanges && state.setup.presetChanges[id];
    return presetCellChanges(id, preset, all ? all[preset] : null);
}

function withOwnPresetChanges(setup, id, preset, changes) {
    const own = { ...((setup.presetChanges && setup.presetChanges[id]) || {}) };
    if (Object.keys(changes).length) own[preset] = structuredClone(changes);
    else delete own[preset];
    return { ...setup, presetChanges: { ...(setup.presetChanges || {}), [id]: own } };
}

// Would something be lost if the Custom model of this transmitter were replaced? A copy of a saved model:
// its name, cells, own channels or knobs differ from the saved ones. Otherwise: it has a name, a cell, an own channel or
// a knob at all.
export function customUnsaved(state) {
    const id = templateOf(state);
    if (!id) return false;
    const own = ownCustom(state, id);
    const entry = linkedCustom(state);
    if (!entry) return own.name !== '' || !isEmpty(own.overrides) || !isEmpty(own.knobs) || !isEmpty(own.channels);
    return own.name !== entry.name || !same(own.overrides, entry.overrides) || !same(own.knobs, entry.knobs) || !same(own.channels, channelsOf(entry));
}

// The same for the preset of this transmitter: a copy of a saved preset model whose name, preset, switch changes or
// knobs differ from the saved ones; otherwise a name, a switch change or a knob at all.
export function presetUnsaved(state) {
    const id = templateOf(state);
    if (!id) return false;
    const name = ownPresetName(state, id);
    const knobs = sanitizeKnobs(TEMPLATES[id], state.knobs[id]);
    const preset = wizardModelPreset(state.model);
    const entry = linkedPreset(state);
    const changes = ownPresetChanges(state, id, preset || (entry ? entry.preset : null));
    if (!entry) return name !== '' || !isEmpty(knobs) || (preset !== null && !isEmpty(changes));
    return name !== entry.name || (preset !== null && state.model !== entry.preset) || !same(knobs, entry.knobs)
        || !same(changes, entry.changes || {});
}

// That of the model the dropdown shows: what the name, "(unsaved changes)" and Save Model go by.
export function modelUnsaved(state) {
    return wizardModelPreset(state.model) !== null ? presetUnsaved(state) : customUnsaved(state);
}

// What goes when the state before becomes the state after (same template): null = nothing, else { name } of the
// saved model whose changes go, name null = changes never saved. Gone means replaced by something else while it is
// in no saved model being worked on: the Custom cells, the Custom name, the Custom model's own channels, the preset name,
// the knobs.
export function lostChanges(before, after) {
    const id = templateOf(before);
    if (!id || templateOf(after) !== id) return null;
    const custom = linkedCustom(before);
    const preset = linkedPreset(before);
    const was = ownCustom(before, id);
    const now = ownCustom(after, id);
    const wasPreset = ownPresetName(before, id);
    if (!same(was.overrides, now.overrides) && !isEmpty(was.overrides) && !(custom && same(was.overrides, custom.overrides))) return { name: custom ? custom.name : null };
    if (was.name !== now.name && was.name !== '' && !(custom && was.name === custom.name)) return { name: custom ? custom.name : null };
    if (!same(was.channels, now.channels) && !isEmpty(was.channels) && !(custom && same(was.channels, channelsOf(custom)))) return { name: custom ? custom.name : null };
    if (wasPreset !== ownPresetName(after, id) && wasPreset !== '' && !(preset && wasPreset === preset.name)) return { name: preset ? preset.name : null };
    // the switch changes of a preset, replaced while they are in no saved preset model being worked on
    const lostPreset = PRESETS.find((p) => {
        const was = ownPresetChanges(before, id, p);
        return !isEmpty(was) && !same(was, ownPresetChanges(after, id, p)) && !(preset && preset.preset === p && same(was, preset.changes || {}));
    });
    if (lostPreset) return { name: preset && preset.preset === lostPreset ? preset.name : null };
    const knobsSaved = [custom, preset].some((entry) => entry && same(was.knobs, entry.knobs));
    if (!same(was.knobs, now.knobs) && !isEmpty(was.knobs) && !knobsSaved) {
        const shown = linkedModel(before) || custom || preset;
        return { name: shown ? shown.name : null };
    }
    return null;
}

const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

// The Model dropdown: { choices: [{ value, kind: 'custom' | 'saved' | 'preset', group: 'custom' | 'preset', name,
// preset, changed }], value }. Group custom: Custom, then the saved Custom models of this template by name; group
// preset: the presets, then the saved preset models by name (preset: the preset it rests on). changed: the saved
// model being worked on would show changes that are not saved when chosen. No template: no choices.
export function modelChoices(state) {
    const id = templateOf(state);
    if (!id) return { choices: [], value: null };
    const custom = linkedCustom(state);
    const preset = linkedPreset(state);
    const customChanged = custom !== null && customUnsaved(chooseModel(state, CUSTOM_SAVED_PREFIX + custom.name).state);
    const presetChanged = preset !== null && presetUnsaved(chooseModel(state, CUSTOM_SAVED_PREFIX + preset.name).state);
    const saved = (state.customs[id] || []).slice().sort(byName);
    const choices = [{ value: RADIO_WIZARD_MODEL_ASSIGNMENT, kind: 'custom', group: 'custom', name: null, preset: null, changed: false }]
        .concat(
            saved.filter((e) => !isPresetEntry(e))
                .map((e) => ({ value: CUSTOM_SAVED_PREFIX + e.name, kind: 'saved', group: 'custom', name: e.name, preset: null, changed: e === custom && customChanged })),
            PRESETS.map((p) => ({ value: p, kind: 'preset', group: 'preset', name: null, preset: p, changed: false })),
            saved.filter(isPresetEntry)
                .map((e) => ({ value: CUSTOM_SAVED_PREFIX + e.name, kind: 'saved', group: 'preset', name: e.name, preset: e.preset, changed: e === preset && presetChanged })),
        );
    let value = RADIO_WIZARD_MODEL_ASSIGNMENT;
    if (wizardModelPreset(state.model)) value = preset && preset.preset === state.model ? CUSTOM_SAVED_PREFIX + preset.name : state.model;
    else if (custom) value = CUSTOM_SAVED_PREFIX + custom.name;
    return { choices, value };
}

function withCustom(setup, id, { overrides, name, saved, channels }) {
    const next = { ...setup, names: { ...setup.names }, saved: { ...setup.saved } };
    if (overrides !== undefined) next.overrides = { ...setup.overrides, [id]: overrides };
    if (channels !== undefined) next.channels = { ...(setup.channels || {}), [id]: channels };
    if (name !== undefined) next.names[id] = name;
    if (saved !== undefined) next.saved[id] = saved;
    return next;
}

function withPreset(setup, id, { name, saved }) {
    const next = { ...setup, presetNames: { ...setup.presetNames }, presetSaved: { ...setup.presetSaved } };
    if (name !== undefined) next.presetNames[id] = name;
    if (saved !== undefined) next.presetSaved[id] = saved;
    return next;
}

// A choice of the Model dropdown: { state, discards }. discards: something would be lost (lostChanges()); the tab
// asks first and keeps the old state on No.
//   a preset:            shown instead, no longer a copy of a saved preset model and without its name, so saving
//                        makes a new model; the knobs and the Custom model stay as they are, nothing is lost
//   Custom:              the Custom model as it is, no longer a copy of a saved one and without its name; the
//                        knobs stay, nothing is lost
//   a saved model:       its overrides and own channels (Custom) or its preset (preset model), its knobs and its name, unless that
//                        model already is the one worked on: then its changes stay, and its knobs come back
//                        when those on show are the unchanged ones of the saved model of the other kind
export function chooseModel(state, value) {
    const id = templateOf(state);
    if (!id) return { state, discards: false };
    let next = null;
    if (PRESETS.includes(value)) {
        next = { ...state, model: value, setup: linkedPreset(state) ? withPreset(state.setup, id, { name: '', saved: null }) : state.setup };
    } else if (value === RADIO_WIZARD_MODEL_ASSIGNMENT) {
        next = { ...state, model: RADIO_WIZARD_MODEL_ASSIGNMENT, setup: linkedCustom(state) ? withCustom(state.setup, id, { name: '', saved: null }) : state.setup };
    } else {
        const entry = String(value).startsWith(CUSTOM_SAVED_PREFIX) ? findCustom(state.customs, id, String(value).slice(CUSTOM_SAVED_PREFIX.length)) : null;
        if (!entry) return { state, discards: false };
        const preset = isPresetEntry(entry);
        const model = preset ? entry.preset : RADIO_WIZARD_MODEL_ASSIGNMENT;
        if ((preset ? linkedPreset(state) : linkedCustom(state)) === entry) {
            next = { ...state, model };
            // Back from a saved model of the other kind whose knobs are on show unchanged: this one's knobs again
            const shown = linkedModel(state);
            if (shown && shown !== entry && same(sanitizeKnobs(TEMPLATES[id], state.knobs[id]), shown.knobs)) {
                next.knobs = { ...state.knobs, [id]: structuredClone(entry.knobs) };
            }
        } else {
            next = {
                ...state,
                model,
                setup: preset ? withOwnPresetChanges(withPreset(state.setup, id, { name: entry.name, saved: entry.name }), id, entry.preset, entry.changes || {})
                    : withCustom(state.setup, id, { overrides: structuredClone(entry.overrides), name: entry.name, saved: entry.name, channels: structuredClone(channelsOf(entry)) }),
                knobs: { ...state.knobs, [id]: structuredClone(entry.knobs) },
            };
        }
    }
    return { state: next, discards: lostChanges(state, next) !== null };
}

// The name field, of the model shown: stored as typed, cut to what the store keeps.
export function setCustomName(state, text) {
    const id = templateOf(state);
    if (!id) return state;
    const name = String(text ?? '').slice(0, CUSTOM_NAME_STORE_MAX);
    const setup = wizardModelPreset(state.model) ? withPreset(state.setup, id, { name }) : withCustom(state.setup, id, { name });
    return { ...state, setup };
}

// The name field as typed, of the model shown.
export function customNameText(state) {
    const id = templateOf(state);
    if (!id) return '';
    const names = wizardModelPreset(state.model) ? state.setup.presetNames : state.setup.names;
    return (names && names[id]) || '';
}

// Name of the model in the radio file: that of the model shown, '' without a name (the tab then takes the craft
// name of the FC).
export function customModelName(state) {
    const id = templateOf(state);
    if (!id) return '';
    return wizardModelPreset(state.model) ? ownPresetName(state, id) : cleanCustomName(state.setup.names ? state.setup.names[id] : '');
}

// Save the model shown under a name. null when there is nothing to save (no template), else
// { ok: false, code, params } (customNameProblem) or { ok: true, name, overwrites }: overwrites = name of the
// saved model this one would replace, of either kind, null = a new one.
export function planCustomSave(state, raw) {
    const id = templateOf(state);
    if (!id) return null;
    const problem = customNameProblem(id, raw);
    if (problem) return { ok: false, ...problem };
    const name = cleanCustomName(raw);
    const existing = findCustom(state.customs, id, name);
    return { ok: true, name, overwrites: existing ? existing.name : null };
}

// Saves the model shown under the name of an ok plan; a model of that name, of either kind, is replaced in its
// place. A Custom model is saved with its cells, own channels and knobs, a preset with the preset, its switch changes and the knobs. The model shown
// is then a copy of it, under exactly that name; the other one is no copy of a model replaced by it any more.
export function saveCustom(state, name) {
    const id = templateOf(state);
    const preset = wizardModelPreset(state.model);
    const own = ownCustom(state, id);
    const entry = preset ? { name, preset, knobs: structuredClone(own.knobs), changes: structuredClone(ownPresetChanges(state, id, preset)) }
        : withChannels({ name, overrides: structuredClone(own.overrides), knobs: structuredClone(own.knobs) }, structuredClone(own.channels));
    const list = (state.customs[id] || []).slice();
    const at = list.findIndex((e) => keyOf(e.name) === keyOf(name));
    if (at >= 0) list[at] = entry;
    else list.push(entry);
    const linkedTo = (map) => Boolean(map && map[id]) && keyOf(map[id]) === keyOf(name);
    let setup;
    if (preset) {
        setup = withPreset(state.setup, id, { name, saved: name });
        if (linkedTo(setup.saved)) setup = withCustom(setup, id, { saved: null });
    } else {
        setup = withCustom(state.setup, id, { name, saved: name });
        if (linkedTo(setup.presetSaved)) setup = withPreset(setup, id, { saved: null });
    }
    return { ...state, model: preset || RADIO_WIZARD_MODEL_ASSIGNMENT, customs: { ...state.customs, [id]: list }, setup };
}

// Removes a saved model from the store, nothing else: the model being worked on stays as it is, with its name,
// and is no longer a copy of it.
export function removeCustom(state, name) {
    const id = templateOf(state);
    if (!id || !findCustom(state.customs, id, name)) return state;
    const custom = linkedCustom(state);
    const preset = linkedPreset(state);
    let setup = state.setup;
    if (custom && keyOf(custom.name) === keyOf(name)) setup = withCustom(setup, id, { saved: null });
    if (preset && keyOf(preset.name) === keyOf(name)) setup = withPreset(setup, id, { saved: null });
    return {
        ...state,
        customs: { ...state.customs, [id]: state.customs[id].filter((e) => keyOf(e.name) !== keyOf(name)) },
        setup,
    };
}

// "Reset changes" of the switch table: the model shown loses what the pilot changed on it. A Custom model its cells, its
// own channels of switches (all automatic again) and the knobs; a preset its switch changes and the knobs, the Custom
// model's cells and channels are not in sight there and stay. Name and saved model stay. null without a template.
export function resetModelChanges(state) {
    const id = templateOf(state);
    if (!id) return null;
    const preset = wizardModelPreset(state.model);
    const setup = preset ? withOwnPresetChanges(state.setup, id, preset, {}) : withCustom(state.setup, id, { overrides: {}, channels: {} });
    return { ...state, setup, knobs: { ...state.knobs, [id]: {} } };
}
