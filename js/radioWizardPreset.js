'use strict';

// Preset models (js/radioSetup/presets.js via presetExport() in js/radioWizardPanel.js) in the
// Modes & Radio Wizard panel: which switch feeds which channel, for the avatar, the switch table
// and the SD card check. Pure: no DOM, no FC, no MSP.

import { TEMPLATES, EDGETX_BOARDS, findElement } from './radioSetup/index.js';

// Template element of an EdgeTX switch position as the preset lines name it ("SA1", "SD2",
// "SW12"): the position digit is the last character. A custom function switch (SW1..SW6) of a
// group stands for the template's group element GR<n> (EDGETX_BOARDS[board].customSwitches).
// null when the template has no such element.
export function presetElementName(template, position) {
    const text = String(position);
    const sw = text.slice(0, -1);
    if (findElement(template, sw)) return sw;
    const board = template && EDGETX_BOARDS[template.edgetxBoard];
    const custom = board && board.customSwitches ? board.customSwitches.find((c) => c.sw === sw) : null;
    if (custom && custom.group > 0 && findElement(template, `GR${custom.group}`)) return `GR${custom.group}`;
    return null;
}

// { element name: [channels, ascending] } of a preset: a direct source feeds its channel, every
// switch in a line's condition feeds that line's channel. channels: presetExport().channels.
export function presetSwitchChannels(templateId, channels) {
    const template = TEMPLATES[templateId];
    const out = {};
    const add = (name, channel) => {
        if (!name || !Number.isInteger(channel)) return;
        out[name] = out[name] || [];
        if (!out[name].includes(channel)) out[name].push(channel);
    };
    (channels || []).forEach((c) => {
        if (c.source) add(c.source, c.channel);
        (c.lines || []).forEach((l) => (l.when || []).forEach((pos) => add(presetElementName(template, pos), c.channel)));
    });
    Object.keys(out).forEach((name) => out[name].sort((a, b) => a - b));
    return out;
}

// Switches the preset model uses (for compareRadioWithTemplate's usedSwitches), sorted.
export function presetUsedSwitches(templateId, channels) {
    return Object.keys(presetSwitchChannels(templateId, channels)).sort();
}

// The wizard view of the preset's stage (buildWizardView without overrides) with the preset's
// channels: row.channel = lowest channel the switch feeds (null = not used), row.channels = all of
// them. Rows are ordered as buildWizardView orders them: by channel, free switches last.
export function presetAvatarView(view, channels) {
    const bySwitch = presetSwitchChannels(view.transmitter, channels);
    const rows = view.rows.map((row) => {
        const list = bySwitch[row.sw] || [];
        return { ...row, channel: list.length ? list[0] : null, channels: list };
    });
    rows.sort((a, b) => (a.channel || Infinity) - (b.channel || Infinity) || a.order - b.order);
    return { ...view, rows };
}

// RC channels (5..24) the servo mixer rules read. rules: [{ used, input }] with the firmware's
// input ids: CH5-CH8 = 8-11, CH9-CH16 = 15-22, CH17-CH24 = 42-49 (inav servos.h:35-76).
export function servoRuleRcChannels(rules) {
    const channelOf = (input) => {
        if (input >= 8 && input <= 11) return input - 3;
        if (input >= 15 && input <= 22) return input - 6;
        if (input >= 42 && input <= 49) return input - 25;
        return null;
    };
    const out = new Set();
    (rules || []).forEach((r) => {
        const ch = r && r.used ? channelOf(r.input) : null;
        if (ch !== null) out.add(ch);
    });
    return [...out].sort((a, b) => a - b);
}

// Channels both a mode range and a servo function use: a mode switch would move that surface.
// ranges: [{ channel }], reserved: channel numbers. Ascending, without duplicates.
export function servoChannelConflicts(ranges, reserved) {
    const taken = new Set(reserved || []);
    return [...new Set((ranges || []).map((r) => r.channel).filter((ch) => taken.has(ch)))].sort((a, b) => a - b);
}
