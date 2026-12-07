'use strict';

// State of the opt-in "Modes & Radio Wizard" in the Modes tab. Kept in the local store only;
// nothing here is sent to the flight controller.

import { RADIOS, DEFAULT_RADIO_ID } from './radioSetup/radios.js';

export const RADIO_WIZARD_STORE_KEY = 'radioWizard';

// Transmitters with a template (TEMPLATES key = id), first one is the default. The dropdown lists
// every row of RADIOS (js/radioSetup/radios.js); these ids are rows of it as well.
export const RADIO_WIZARD_TRANSMITTERS = [
    { id: 'horus', label: 'Horus style (X10S / TX16S)' },
    { id: 'gx12', label: 'RadioMaster GX12' },
    { id: 'pocket', label: 'RadioMaster Pocket' },
];

// Unknown or missing fields fall back to the defaults: wizard off, X10 row, voice on. Any row of
// the dropdown is kept, also one without a template. videoSystem is a video system name or null
// (null = take the FC's setting).
export function normalizeWizardState(stored) {
    const state = (stored && typeof stored === 'object') ? stored : {};
    const knownTransmitter = RADIOS.some(function (tx) {
        return tx.id === state.transmitter;
    });
    return {
        enabled: state.enabled === true,
        transmitter: knownTransmitter ? state.transmitter : DEFAULT_RADIO_ID,
        videoSystem: typeof state.videoSystem === 'string' ? state.videoSystem : null,
        voice: state.voice !== false,
    };
}

// Which model the wizard builds: the pilot's own assignment from the avatar (one channel per
// switch) or a channel-saving preset (js/radioSetup/presets.js PRESETS). The choice decides the
// mode ranges of "Apply to Modes" and the radio file alike, so FC and radio always get the same
// model. Own store key, default the own assignment.
export const RADIO_WIZARD_MODEL_STORE_KEY = 'radioWizardModel';
export const RADIO_WIZARD_MODEL_ASSIGNMENT = 'assignment';
export const RADIO_WIZARD_MODELS = Object.freeze([RADIO_WIZARD_MODEL_ASSIGNMENT, 'maidenTuning', 'flightNav']);

export function normalizeWizardModel(stored) {
    return RADIO_WIZARD_MODELS.includes(stored) ? stored : RADIO_WIZARD_MODEL_ASSIGNMENT;
}

// Preset key of a model choice, or null for the own assignment.
export function wizardModelPreset(model) {
    const normalized = normalizeWizardModel(model);
    return normalized === RADIO_WIZARD_MODEL_ASSIGNMENT ? null : normalized;
}

// Fold-out parts of the panel, each shown by its own toggle and remembered under its own store
// key (the state above keeps its shape). Everything starts folded.
export const RADIO_WIZARD_EXPANDED_STORE_KEY = 'radioWizardExpanded';
export const RADIO_WIZARD_EXPANDABLE = Object.freeze(['assignment', 'findings', 'ranges', 'edgetx', 'sd']);

// Only an explicit true unfolds a part; unknown keys are dropped.
export function normalizeWizardExpanded(stored) {
    const state = (stored && typeof stored === 'object') ? stored : {};
    const out = {};
    RADIO_WIZARD_EXPANDABLE.forEach(function (key) {
        out[key] = state[key] === true;
    });
    return out;
}

// Video system to preselect, as a choice from videoSystemChoices(): the one stored earlier if it is
// still selectable, else the FC's current one (index fcType) if selectable, else AUTO if selectable,
// else the first selectable one. null when nothing is selectable.
export function pickVideoSystem(choices, storedName, fcType) {
    const enabled = choices.filter(function (choice) {
        return choice.enabled;
    });
    return enabled.find(function (choice) { return choice.name === storedName; })
        || enabled.find(function (choice) { return choice.type === fcType; })
        || enabled.find(function (choice) { return choice.name === 'AUTO'; })
        || enabled[0]
        || null;
}
