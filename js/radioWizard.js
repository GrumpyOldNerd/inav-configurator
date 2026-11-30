'use strict';

// State of the opt-in "Modes & Radio Wizard" in the Modes tab. Kept in the local store only;
// nothing here is sent to the flight controller.

export const RADIO_WIZARD_STORE_KEY = 'radioWizard';

// Transmitters the wizard knows, first one is the default. Labels are product names, not translated.
export const RADIO_WIZARD_TRANSMITTERS = [
    { id: 'horus', label: 'Horus style (X10S / TX16S)' },
    { id: 'gx12', label: 'RadioMaster GX12' },
    { id: 'pocket', label: 'RadioMaster Pocket' },
];

// Unknown or missing fields fall back to the defaults: wizard off, first transmitter, voice on.
// videoSystem is a video system name or null (null = take the FC's setting).
export function normalizeWizardState(stored) {
    const state = (stored && typeof stored === 'object') ? stored : {};
    const knownTransmitter = RADIO_WIZARD_TRANSMITTERS.some(function (tx) {
        return tx.id === state.transmitter;
    });
    return {
        enabled: state.enabled === true,
        transmitter: knownTransmitter ? state.transmitter : RADIO_WIZARD_TRANSMITTERS[0].id,
        videoSystem: typeof state.videoSystem === 'string' ? state.videoSystem : null,
        voice: state.voice !== false,
    };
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
