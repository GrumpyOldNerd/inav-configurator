'use strict';

// View model and apply logic of the Modes & Radio Wizard panel in the Modes tab (tabs/auxiliary.js).
// Pure: no DOM, no FC, no MSP. The tab renders what this returns, moves the planned ranges into
// its own sliders and writes the EdgeTX text to a file; nothing here reaches the flight controller.
//
// Findings: { level: 'error' | 'warn' | 'info', code, text, i18n? }. Core findings carry the English
// text of js/radioSetup/; findings made here also carry i18n: { key, params } for the tab.

import {
    TEMPLATES, PROFILES, STAGES, MODES, ACRO, BOX, modeById, isSwitch,
    buildModeRanges, toFcModeRanges, validateStage, validateProfile, generateEdgetxModel,
    MAX_MODE_ACTIVATION_CONDITION_COUNT, FIRST_AUX_CHANNEL, DEFAULT_RCMAP, DEFAULT_MODEL_NAME,
    generatePresetModel, PRESET_STAGE,
} from './radioSetup/index.js';

// Stage and cell changes, separate from RADIO_WIZARD_STORE_KEY (js/radioWizard.js) so that
// state shape stays as it is.
export const RADIO_WIZARD_SETUP_STORE_KEY = 'radioWizardSetup';
export const DEFAULT_STAGE = 'none';

function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function modeName(id) {
    const mode = modeById(id);
    return mode ? mode.name : `box #${id}`;
}

// Cells of the fixed core (ARM, RTH, all positions of the stabilisation switch) as "sw:pos".
export function coreCells(profile) {
    const { ARM, RTH, STAB } = profile.core;
    const cells = new Set([`${ARM.sw}:${ARM.pos}`, `${RTH.sw}:${RTH.pos}`]);
    STAB.modes.forEach((_, pos) => cells.add(`${STAB.sw}:${pos}`));
    return cells;
}

// A cell the user may change: a position of a switch of the template, not part of the core.
export function isEditableCell(template, profile, sw, pos) {
    const element = template.inventory.find((e) => e.name === sw);
    return isSwitch(element) && Number.isInteger(pos) && pos >= 0 && pos < element.positions.length
        && !coreCells(profile).has(`${sw}:${pos}`);
}

// What a user cell may hold: free (null), one mode or several modes. ARM only ever sits on its
// core cell, ACRO only on the stabilisation switch, so neither is offered.
function isAllowedValue(value) {
    const allowedId = (id) => Number.isInteger(id) && id !== BOX.ARM && modeById(id) !== null;
    if (value === null) return true;
    if (Array.isArray(value)) return value.length > 0 && value.every(allowedId);
    return allowedId(value);
}

// Options of an editable cell, in the order of the core's mode list. label null = free.
export function cellChoices() {
    return [{ value: '', label: null }].concat(
        MODES.filter((m) => m.id !== BOX.ARM).map((m) => ({ value: String(m.id), label: m.name })));
}

// Cell value <-> option value: null '' / ACRO 'ACRO' / id '12' / several ids '12+28'.
export function encodeCell(value) {
    if (value === null || value === undefined) return '';
    if (value === ACRO) return ACRO;
    return Array.isArray(value) ? value.join('+') : String(value);
}

export function decodeCell(text) {
    if (text === '' || text === null || text === undefined) return null;
    if (text === ACRO) return ACRO;
    const ids = String(text).split('+').map(Number);
    if (ids.some((id) => !Number.isInteger(id))) return undefined;
    return ids.length === 1 ? ids[0] : ids;
}

export function cellText(value) {
    if (value === null || value === undefined) return '';
    if (value === ACRO) return ACRO;
    return (Array.isArray(value) ? value : [value]).map(modeName).join(' + ');
}

// Stored overrides of one transmitter, reduced to editable cells with allowed values. A stored
// change on a core cell is dropped, so the store can never bypass the lock of the panel.
export function sanitizeOverrides(template, profile, raw) {
    const out = {};
    if (!isObject(raw)) return out;
    Object.keys(raw).forEach((sw) => {
        if (!isObject(raw[sw])) return;
        Object.keys(raw[sw]).forEach((key) => {
            const pos = Number(key);
            const value = raw[sw][key];
            if (!isEditableCell(template, profile, sw, pos) || !isAllowedValue(value)) return;
            out[sw] = out[sw] || {};
            out[sw][pos] = Array.isArray(value) ? value.slice() : value;
        });
    });
    return out;
}

// Stage and the overrides of every transmitter; unknown or broken parts fall back to defaults.
export function normalizeWizardSetup(stored) {
    const state = isObject(stored) ? stored : {};
    const storedOverrides = isObject(state.overrides) ? state.overrides : {};
    const overrides = {};
    Object.keys(TEMPLATES).forEach((id) => {
        overrides[id] = sanitizeOverrides(TEMPLATES[id], PROFILES[id], storedOverrides[id]);
    });
    return { stage: STAGES.includes(state.stage) ? state.stage : DEFAULT_STAGE, overrides };
}

// New overrides with the cell set to the chosen option (encoded as by encodeCell). The choice is
// stored as is, also '' (= cell explicitly free), and applies to every stage, like the core's
// overrides do. A core cell or an unknown value leaves the overrides unchanged.
export function setCellOverride(template, profile, overrides, sw, pos, encoded) {
    const value = decodeCell(encoded);
    const next = sanitizeOverrides(template, profile, overrides);
    if (value === undefined || !isEditableCell(template, profile, sw, pos) || !isAllowedValue(value)) {
        return next;
    }
    next[sw] = next[sw] || {};
    next[sw][pos] = value;
    return next;
}

// Findings shown for the chosen stage: the stage's own findings, plus the profile-wide ones
// (core differing between stages, no switches). An element whose output values are not verified
// (UNVERIFIED, info in the core) is an error here: its ranges rest on assumed values, so they
// must not reach the FC. layout as in channelMap().
export function wizardFindings(template, profile, stage, overrides = {}, layout = null) {
    const out = validateStage(template, profile, stage, overrides, layout).map((f) => {
        if (f.code !== 'UNVERIFIED') return f;
        return { level: 'error', code: f.code, text: f.text, i18n: { key: 'auxiliaryRadioWizardUnverified', params: [f.text] } };
    });
    validateProfile(template, profile, overrides, layout)
        .filter((f) => f.code === 'CORE_DIFFERS' || f.stage === undefined)
        .forEach((f) => out.push(f));
    return out;
}

// Mode ranges as the preview shows them.
export function previewRanges(ranges) {
    return ranges.map((r) => ({ id: r.id, name: modeName(r.id), channel: r.channel, sw: r.sw, start: r.range.start, end: r.range.end }));
}

const hasError = (findings) => findings.some((f) => f.level === 'error');

// Everything the panel shows for a transmitter, stage and its overrides.
//   rows:     one per switch; switches with a channel first (by channel), then the free ones in
//             inventory order. cells: { pos, label, value (encoded), text, src, locked }
//   ranges:   preview, { id, name, channel (1-based), sw, start, end }
//   fcRanges: the same ranges in the shape of FC.MODE_RANGES
// layout: as for channelMap().
export function buildWizardView({ transmitter, stage, overrides = {}, layout = null }) {
    const template = TEMPLATES[transmitter];
    const profile = PROFILES[transmitter];
    if (!template || !profile) {
        throw new Error(`Unknown transmitter "${transmitter}"`);
    }
    const built = buildModeRanges(template, profile, stage, overrides, layout);
    const core = coreCells(profile);
    const rows = template.inventory.filter(isSwitch).map((element, order) => ({
        sw: element.name,
        type: element.type,
        channel: built.channels[element.name] || null,
        order,
        cells: element.positions.map((label, pos) => {
            const cell = built.assignment.cells[element.name][pos];
            const value = cell ? cell.value : null;
            return {
                pos, label, value: encodeCell(value), text: cellText(value),
                src: cell ? cell.src : null, locked: core.has(`${element.name}:${pos}`),
            };
        }),
    }));
    rows.sort((a, b) => (a.channel || Infinity) - (b.channel || Infinity) || a.order - b.order);
    const findings = wizardFindings(template, profile, stage, overrides, layout);
    return {
        transmitter,
        stage,
        rows,
        findings,
        hasErrors: hasError(findings),
        ranges: previewRanges(built.ranges),
        fcRanges: toFcModeRanges(built.ranges),
    };
}

// What "Apply to Modes" puts into the tab's sliders, checked against the connected FC.
//   knownIds:          box permanent ids that have a row in the tab (FC.AUX_CONFIG_IDS)
//   currentModeRanges: FC.MODE_RANGES; ranges of ids without a row are kept by the tab's Save
//   auxChannelCount:   AUX channels the tab offers (FC.RC.active_channels - 4)
//   slotCount:         mode range slots of the FC (FC.MODE_RANGES.length), 0 = unknown
// Returns { ok, ranges, wanted, findings, preserved }. wanted: the ranges this FC can take, also
// while ok is false. ranges is the complete new slider content (every
// range of a mode with a row is replaced, so no old ARM or duplicate survives); it is empty when
// ok is false. A mode the FC does not offer is reported and left out, never silently dropped.
export function planApply({ view, knownIds = [], currentModeRanges = [], auxChannelCount = 0, slotCount = 0 }) {
    const known = new Set(knownIds);
    const findings = [];
    const applicable = [];
    view.fcRanges.forEach((r) => {
        const channel = r.auxChannelIndex + FIRST_AUX_CHANNEL;
        const name = modeName(r.id);
        if (!known.has(r.id)) {
            findings.push({
                level: 'warn', code: 'MODE_NOT_ON_FC',
                text: `${name} is not available on this flight controller (CH${channel} ${r.range.start}-${r.range.end}); this range is not applied`,
                i18n: { key: 'auxiliaryRadioWizardModeMissing', params: [name, channel, r.range.start, r.range.end] },
            });
            return;
        }
        if (r.auxChannelIndex >= auxChannelCount) {
            findings.push({
                level: 'error', code: 'CHANNEL_NOT_AVAILABLE',
                text: `${name} needs CH${channel}, the receiver provides ${auxChannelCount + FIRST_AUX_CHANNEL - 1} channels`,
                i18n: { key: 'auxiliaryRadioWizardChannelMissing', params: [name, channel, auxChannelCount + FIRST_AUX_CHANNEL - 1] },
            });
            return;
        }
        applicable.push({ id: r.id, auxChannelIndex: r.auxChannelIndex, range: { start: r.range.start, end: r.range.end } });
    });

    const preserved = currentModeRanges.filter((r) => !known.has(r.id)).length;
    const limit = slotCount > 0 ? slotCount : MAX_MODE_ACTIVATION_CONDITION_COUNT;
    const total = applicable.length + preserved;
    if (total > limit) {
        findings.push({
            level: 'error', code: 'TOO_MANY_RANGES',
            text: `${total} mode ranges needed (${preserved} of them kept for modes without a row), the flight controller holds ${limit}; nothing is applied`,
            i18n: { key: 'auxiliaryRadioWizardTooManyRanges', params: [total, preserved, limit] },
        });
    }
    const ok = !view.hasErrors && !hasError(findings);
    return { ok, ranges: ok ? applicable : [], wanted: applicable, findings, preserved };
}

// FC.RC_MAP (index = stick A, E, R, T; value = channel) -> stick letters in channel order, as the
// Receiver tab shows it (tabs/receiver.js strBuffer). null when missing or not a permutation.
export function rcMapToString(rcMap) {
    const letters = ['A', 'E', 'R', 'T'];
    if (!Array.isArray(rcMap) || rcMap.length !== letters.length) return null;
    const buffer = [];
    for (let i = 0; i < letters.length; i++) {
        const channel = rcMap[i];
        if (!Number.isInteger(channel) || channel < 0 || channel >= letters.length || buffer[channel]) return null;
        buffer[channel] = letters[i];
    }
    return buffer.join('');
}

// EdgeTX model for the current setup. ok = the file may be written: a path exists and neither the
// generator nor the wizard (view) lists an error. fileName = last part of path, for the dialog.
// modelName: the craft name of the FC (MSP_NAME); empty or missing falls back to the default name.
// layout, knobs: as for generateEdgetxModel(); the view must be built with the same ones.
export function edgetxExport({ view, overrides = {}, rcMap = null, existingFiles = [], modelName = '', layout = null, knobs = [] }) {
    const rcmap = rcMapToString(rcMap);
    const result = generateEdgetxModel({
        template: TEMPLATES[view.transmitter], stage: view.stage, overrides, rcmap: rcmap || DEFAULT_RCMAP, existingFiles, layout, knobs,
        modelName: String(modelName || '').trim() || DEFAULT_MODEL_NAME,
    });
    const findings = result.findings.slice();
    if (!rcmap) {
        findings.push({
            level: 'info', code: 'RCMAP_DEFAULT',
            text: `Stick order of the flight controller unknown; the model uses ${DEFAULT_RCMAP}`,
            i18n: { key: 'auxiliaryRadioWizardRcMapDefault', params: [DEFAULT_RCMAP] },
        });
    }
    const path = result.path;
    return {
        ok: Boolean(path) && !hasError(findings) && !view.hasErrors,
        path,
        fileName: path ? path.slice(path.lastIndexOf('/') + 1) : null,
        rcmap: rcmap || DEFAULT_RCMAP,
        yaml: result.yaml,
        modelName: result.name,
        findings,
    };
}

// Channel-saving preset model ('maidenTuning' | 'flightNav') for a transmitter: EdgeTX text plus the
// mode ranges that belong to it. The result has the view fields planApply() reads (fcRanges,
// hasErrors), so "Apply to Modes" works on it unchanged. ok = the file may be written.
//   reservedChannels: RC channels of the Servo Wizard (radioPlan().rcChannels), never used.
//   voice:            announce the flight modes (EdgeTX standard sound pack, English).
//   knobs:            assigned knobs and sliders, as for generatePresetModel().
export function presetExport({
    transmitter, preset, reservedChannels = [], voice = false, rcMap = null, existingFiles = [], modelName = '', knobs = [],
}) {
    const rcmap = rcMapToString(rcMap);
    const result = generatePresetModel({
        template: TEMPLATES[transmitter], preset, reservedChannels, voice, rcmap: rcmap || DEFAULT_RCMAP, existingFiles, knobs,
        modelName: String(modelName || '').trim() || DEFAULT_MODEL_NAME,
    });
    const findings = result.findings.slice();
    if (!rcmap) {
        findings.push({
            level: 'info', code: 'RCMAP_DEFAULT',
            text: `Stick order of the flight controller unknown; the model uses ${DEFAULT_RCMAP}`,
            i18n: { key: 'auxiliaryRadioWizardRcMapDefault', params: [DEFAULT_RCMAP] },
        });
    }
    const hasErrors = hasError(findings);
    const path = result.path;
    return {
        transmitter,
        preset,
        stage: PRESET_STAGE[preset] || null,
        ok: Boolean(path) && Boolean(result.yaml) && !hasErrors,
        hasErrors,
        path,
        fileName: path ? path.slice(path.lastIndexOf('/') + 1) : null,
        rcmap: rcmap || DEFAULT_RCMAP,
        yaml: result.yaml,
        modelName: result.name,
        channels: result.channels,
        ranges: previewRanges(result.modeRanges),
        fcRanges: toFcModeRanges(result.modeRanges),
        findings,
    };
}
