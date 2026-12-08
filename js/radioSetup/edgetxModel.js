'use strict';

// EdgeTX model file generator for the Modes & Radio Wizard: resolved radio setup -> text of an
// EdgeTX model .yml (x10 family incl. TX16S, GX12 and RadioMaster Pocket). Pure: no DOM, no file
// system, no MSP. The caller writes the text to <SD root>/<path> later; nothing here touches the radio.
//
// Every key and encoding below is taken from the EdgeTX v2.12.5 source (radio/src/...):
//   schema x10:  storage/yaml/yaml_datastructs_x10.cpp   schema gx12: .../yaml_datastructs_gx12.cpp
//   schema 128x64 (Pocket): .../yaml_datastructs_128x64.cpp, chosen in yaml_datastructs.cpp:75-85
//   - header.name           x10:462-463 (max 15 chars)    gx12:419-420 (max 10 chars)
//                           128x64:395-397 (max 10 chars)
//   - mixData list          x10:918, 490-510              gx12:869, 445-465
//                           128x64:831, 421-441
//       destCh (0-based channel) x10:491 / gx12:446 / 128x64:422, srcRaw x10:492 / gx12:447 /
//       128x64:423, weight x10:500 / gx12:455 / 128x64:431. MixData has no YAML_IDX -> "-" list.
//   - limitData map by index x10:919, 511-523 (name max 6) gx12:870, 466-478 (name max 4)
//                           128x64:832, 442-454 (name max 4)
//       only `name` is emitted; YAML_IDX -> written as "<index>:" keys.
//   Text layout copies EdgeTX's own writer (storage/yaml/yaml_tree_walker.cpp generate(), :477):
//   3 spaces per level (:610, :655), list element marker " -" on its own line (:645), index
//   keys "<n>:" (:623), CRLF line ends (:202); strings quoted (yaml_output_string, :115-139),
//   srcRaw quoted (yaml_datastructs_funcs.cpp:463-468).
//   Source names: sticks "Rud" "Ele" "Thr" "Ail" = EdgeTX MAIN_CONTROL_LUT labels
//   (radio/util/hw_defs/generator.py, read on GitHub at tag v2.12.5; parsed by
//   analogLookupCanonicalIdx, yaml_datastructs_funcs.cpp:290-291); switches by their default
//   name "SA".. (yaml_datastructs_funcs.cpp:296-297 -> switchLookupIdx, radio/src/switches.cpp:292-303).
//   Knobs and sliders: names and logical switches see knobs.js; logicalSw keys see presets.js.
//
// Why everything else is left out: readModelYaml() zeroes the whole model before parsing
// (storage/sdcard_yaml.cpp:343), and zero is the wanted default for every omitted key:
//   - limits min/max/offset 0 = -100 % / +100 % / 0 (myeeprom.h:120-133), extendedLimits 0
//     -> mixer value -1024..+1024 = 988..2012 us, inside INAV's 900..2100 mode window
//   - mix offset 0, mltpx 0 = ADD, flightModes 0 = all (mixer.cpp:885), swtch 0 = always on,
//     curve value 0 = no curve (mixer.cpp:1051, 1066)
//   - carryTrim 0 = trim on, but trims only exist for stick/input sources
//     (getSourceTrimOrigin, mixer.cpp:722-730): switch channels never get a trim.
//   - no expoData (inputs): the mixer reads the sticks directly; no special functions, no curves;
//     logical switches only for a knob or slider that selects steps.
//   - moduleData is NOT written (module unknown): it stays 0 = TYPE_NONE
//     (yaml_datastructs_x10.cpp:23) -> the radio transmits nothing until the module is set.
//     Reported as finding MODULE_NOT_SET; the UI must handle it.
//   - semver: write-only in EdgeTX (YAML_CUSTOM with null reader, x10:897 / gx12:848).
//
// Never produces models.yml: EdgeTX maintains its model list itself and moves models not listed
// there to MODELS/UNUSED (storage/modelslist.cpp:1131-1193).

import { isSwitch, findElement } from './templates.js';
import { PROFILES } from './profiles.js';
import { channelMap } from './radioSetup.js';
import { NON_AUX_CHANNEL_COUNT } from './ranges.js';

export const EDGETX_BOARDS = Object.freeze({
    x10: Object.freeze({
        schema: 'radio/src/storage/yaml/yaml_datastructs_x10.cpp',
        modelNameMax: 15,      // x10:463
        channelNameMax: 6,     // x10:521
        // Colour radio, STORAGE_MODELSLIST (targets/horus/CMakeLists.txt:15): free file name.
        storage: 'list',
    }),
    gx12: Object.freeze({
        schema: 'radio/src/storage/yaml/yaml_datastructs_gx12.cpp',
        modelNameMax: 10,      // gx12:420
        channelNameMax: 4,     // gx12:476
        // B&W radio without STORAGE_MODELSLIST: fixed slots MODELS/model00..59.yml
        // (getModelNumberStr, storage/sdcard_yaml.cpp:400-406; MAX_MODELS 60, dataconstants.h:76-77).
        storage: 'slots',
        slots: 60,
        // Custom function switches (FUNCTION_SWITCHES, targets/taranis/CMakeLists.txt:325). Their
        // per-model config lives in the model file (customSwitches gx12:909, cfsGroupOn gx12:910).
        // Since EdgeTX 2.12.5 readModelYaml zeroes the model and then calls initCustomSwitches()
        // before parsing (storage/sdcard_yaml.cpp:343-349), so an omitted block would already get
        // these defaults. Without that call (older firmware, not checked per version) the zeroed
        // model leaves every switch at type NONE (enum 0, gx12:93): the six front buttons and SA/SD
        // dead, GR1 at 1500 us. The block is therefore kept; it writes the EdgeTX default of a new model
        // (initCustomSwitches, model_init.cpp:105-131): SW1..SW6 2POS, group 1, SW1 starts on,
        // the others off, on colour white, off colour black; group 1 always on; SA (custom index 7,
        // hal.h:648) and SD (index 6, hal.h:906) GLOBAL = radio setting, start previous.
        customSwitches: Object.freeze([
            ...['SW1', 'SW2', 'SW3', 'SW4', 'SW5', 'SW6'].map((sw) => Object.freeze({
                sw, type: '2POS', group: 1, start: sw === 'SW1' ? 'START_ON' : 'START_OFF', onColor: [255, 255, 255],
            })),
            Object.freeze({ sw: 'SD', type: 'GLOBAL', group: 0, start: 'START_PREVIOUS', onColor: [255, 255, 255] }),
            Object.freeze({ sw: 'SA', type: 'GLOBAL', group: 0, start: 'START_PREVIOUS', onColor: [255, 255, 255] }),
        ]),
        cfsGroupsAlwaysOn: Object.freeze([1]),
    }),
    // RadioMaster Pocket: PCB X7, PCBREV POCKET (targets/taranis/CMakeLists.txt:99-108, 342-356),
    // no RADIO_* exception -> schema 128x64 (yaml_datastructs.cpp:75-85).
    pocket: Object.freeze({
        schema: 'radio/src/storage/yaml/yaml_datastructs_128x64.cpp',
        modelNameMax: 10,      // 128x64:396
        channelNameMax: 4,     // 128x64:452
        // B&W radio without STORAGE_MODELSLIST (only colour targets set it, e.g.
        // targets/horus/CMakeLists.txt:15; not the taranis targets): slots MODELS/model00..59.yml
        // (getModelNumberStr, storage/sdcard_yaml.cpp:396-406; MAX_MODELS 60 for PCBTARANIS,
        // dataconstants.h:76-77; PCBTARANIS from targets/taranis/CMakeLists.txt:20).
        storage: 'slots',
        slots: 60,
        // No customSwitches block: the Pocket has no FUNCTION_SWITCHES (not set for POCKET,
        // CMakeLists.txt:342-356; defined only at :563-565) and the 128x64 model schema has no such
        // key (struct_ModelData 128x64:809-878). The switch type comes from the radio settings
        // (ModelData::getSwitchType -> g_eeGeneral.switchType, datastructs_model.cpp:25-32), so
        // a zeroed model leaves SA-SE working with the types of radio.yml (factory default
        // generalDefaultSwitches, edgetx.cpp:305-308: SA/SD 2POS, SB/SC 3POS, SE TOGGLE,
        // radio/util/hw_defs/switch_config.py:754-762).
    }),
});

// INAV rcmap letter -> EdgeTX stick source (canonical label, see header).
export const EDGETX_STICK_SOURCES = Object.freeze({ A: 'Ail', E: 'Ele', T: 'Thr', R: 'Rud' });

export const DEFAULT_RCMAP = 'AETR';
export const DEFAULT_MODEL_NAME = 'INAV';
export const MODELS_DIR = 'MODELS';

// storage/sdcard_common.h:27 MODEL_FILENAME_PREFIX, dataconstants.h:267 LEN_MODEL_FILENAME 16.
const MODEL_PREFIX = 'model';
const YAML_EXT = '.yml';
const LEN_MODEL_FILENAME = 16;
const MIX_WEIGHT = 100;
const DEST_CH_MAX = 31;              // destCh is 5 bits (x10:491, gx12:446)
const NAME_CHARS = /[^A-Za-z0-9 _.+#-]/g;
const EOL = '\r\n';
const INDENT = '   ';

function baseName(name) {
    const s = String(name);
    return s.slice(Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')) + 1).toLowerCase();
}

// Next free model file for the board. existingFiles: names (or paths) of the files already in
// MODELS/ on the radio's SD card. Compared case-insensitively (FAT). Returns 'MODELS/<file>'.
//   x10:  model<N>.yml with the smallest N >= 1 not taken - the same rule EdgeTX uses for a new
//         model (createModel -> findNextFileIndex, storage/sdcard_common.cpp:154-170,
//         radio/src/sdcard.cpp:163-182).
//   gx12: first free slot model00.yml .. model59.yml; throws when all 60 are taken.
export function nextModelPath(board, existingFiles = []) {
    const def = EDGETX_BOARDS[board];
    if (!def) {
        throw new Error(`Unknown EdgeTX board "${board}"`);
    }
    const taken = new Set(existingFiles.map(baseName));
    if (def.storage === 'slots') {
        for (let i = 0; i < def.slots; i++) {
            const file = `${MODEL_PREFIX}${String(i).padStart(2, '0')}${YAML_EXT}`;
            if (!taken.has(file)) return `${MODELS_DIR}/${file}`;
        }
        throw new Error(`All ${def.slots} model slots of ${board} are taken`);
    }
    for (let n = 1; ; n++) {
        const file = `${MODEL_PREFIX}${n}${YAML_EXT}`;
        if (file.length > LEN_MODEL_FILENAME) {
            throw new Error(`No free model file name on ${board}`);
        }
        if (!taken.has(file)) return `${MODELS_DIR}/${file}`;
    }
}

export function parseRcmap(rcmap) {
    const map = String(rcmap).toUpperCase();
    if (map.length !== 4 || [...'AETR'].some((c) => !map.includes(c))) {
        throw new Error(`rcmap "${rcmap}" must be a permutation of AETR`);
    }
    return [...map];
}

export function cleanName(raw, max, what, findings) {
    const text = String(raw);
    let name = text.replace(NAME_CHARS, '_');
    if (name.length > max) name = name.slice(0, max);
    if (name !== text) {
        findings.push({ level: 'warn', code: 'NAME_ADJUSTED', text: `${what} "${text}" stored as "${name}" (max ${max} characters, letters/digits/space/_.+#-)` });
    }
    return name;
}

// customSwitches / cfsGroupOn block of a board with custom function switches (GX12), [] otherwise.
// Keys and enums: struct_customSwitch gx12:824-836 (key = default switch name via
// cfs_idx_write, yaml_datastructs_funcs.cpp:2734-2741; written as "<name>:" by
// yaml_tree_walker.cpp:606-620), enum_SwitchConfig gx12:92-100, enum_fsStartPositionType
// gx12:104-108, struct_RGBLedColor gx12:289-294, struct_cfsGroupOn funcs.cpp:2743-2747.
// offColor (0,0,0), state 0 and the Lua overrides 0 are the zero default and left out.
export function customSwitchesLines(def) {
    if (!def.customSwitches) return [];
    const I2 = INDENT + INDENT;
    const lines = ['customSwitches:'];
    def.customSwitches.forEach((c) => {
        lines.push(`${INDENT}${c.sw}:`, `${I2}type: ${c.type}`, `${I2}group: ${c.group}`, `${I2}start: ${c.start}`,
            `${I2}onColor:`, `${I2}${INDENT}r: ${c.onColor[0]}`, `${I2}${INDENT}g: ${c.onColor[1]}`, `${I2}${INDENT}b: ${c.onColor[2]}`);
    });
    lines.push('cfsGroupOn:');
    def.cfsGroupsAlwaysOn.forEach((g) => lines.push(`${INDENT}${g}:`, `${I2}v: 1`));
    return lines;
}

// Mix lines of an assigned knob or slider (knobs.js planKnobs().mixes) as [key, value] pairs.
//   { channel, source }                       proportional: the source itself at 100 %
//   { channel, source, weights, thresholds }  steps: the preset technique (presets.js), "MAX x weight"
//       lines with multiplex REPLACE. Line k is on while source > thresholds[k - 1], the last active
//       line wins, so the steps are cut on the radio and every step sends one constant value.
// addLogicalSwitch([[key, value], ...]) stores a logical switch and returns its name ("L1"..).
export function knobMixes({ channel, source, weights = null, thresholds = [] }, addLogicalSwitch) {
    const destCh = ['destCh', channel - 1];
    if (!weights) return [[destCh, ['srcRaw', `"${source}"`], ['weight', MIX_WEIGHT]]];
    return weights.map((weight, k) => {
        if (k === 0) return [destCh, ['srcRaw', '"MAX"'], ['weight', weight]];
        const on = addLogicalSwitch([['func', 'FUNC_VPOS'], ['def', `"${source},${thresholds[k - 1]}"`]]);
        return [destCh, ['srcRaw', '"MAX"'], ['mltpx', 'REPL'], ['weight', weight], ['swtch', `"${on}"`]];
    });
}

// Readable channel names: the core roles by name, every other switch by its own name.
function switchChannelNames(profile) {
    const names = {};
    const { ARM, STAB, RTH } = profile.core;
    [[ARM.sw, 'ARM'], [STAB.sw, 'STAB'], [RTH.sw, 'RTH']].forEach(([sw, role]) => {
        if (!names[sw]) names[sw] = role;
    });
    return names;
}

// generateEdgetxModel({ template, profile?, stage, overrides?, modelName?, rcmap?, existingFiles? })
//   template:      TEMPLATES entry (its edgetxBoard selects the schema: 'x10' or 'gx12')
//   profile:       defaults to PROFILES[template.id]
//   stage:         checked for existence only - the radio file is identical for every stage on
//                  purpose (channelMap is stage independent; a stage change only moves FC ranges),
//                  except with a layout
//   overrides:     user cell overrides as for channelMap()
//   modelName:     header name, default 'INAV'
//   rcmap:         INAV stick channel order (default 'AETR'): letter k = source of CH(k+1)
//   existingFiles: file names already in MODELS/ (for the path)
//   layout:        as for channelMap()
//   knobs:         assigned knobs and sliders (knobs.js planKnobs().mixes)
// Returns { path, yaml, findings }. path is null when no slot is free (finding NO_FREE_SLOT).
// Findings: { level: 'error' | 'warn' | 'info', code, text }; do not write the file while an
// error finding is present. Throws on invalid arguments (unknown board, bad rcmap, no profile).
export function generateEdgetxModel({
    template, profile, stage, overrides = {}, modelName = DEFAULT_MODEL_NAME, rcmap = DEFAULT_RCMAP, existingFiles = [],
    layout = null, knobs = [],
} = {}) {
    if (!template || !EDGETX_BOARDS[template.edgetxBoard]) {
        throw new Error(`Template without supported EdgeTX board: ${template && template.edgetxBoard}`);
    }
    const board = template.edgetxBoard;
    const def = EDGETX_BOARDS[board];
    const prof = profile || PROFILES[template.id];
    if (!prof) {
        throw new Error(`No profile for template "${template.id}"`);
    }
    const sticks = parseRcmap(rcmap);
    const findings = [];

    if (!prof.stages[stage]) {
        findings.push({ level: 'error', code: 'UNKNOWN_STAGE', text: `Stage "${stage}" does not exist` });
    }

    // channel (1-based) -> { source, name }
    const channels = [];
    sticks.forEach((letter, k) => {
        const source = EDGETX_STICK_SOURCES[letter];
        channels.push({ channel: k + 1, source, name: source });
    });

    const map = channelMap(template, prof, overrides, layout);
    const roleNames = switchChannelNames(prof);
    Object.keys(map).forEach((sw) => {
        const channel = map[sw];
        const element = findElement(template, sw);
        if (channel <= NON_AUX_CHANNEL_COUNT || channel - 1 > DEST_CH_MAX) {
            findings.push({ level: 'error', code: 'BAD_CHANNEL', text: `${sw} maps to CH${channel}, outside CH${NON_AUX_CHANNEL_COUNT + 1}..CH${DEST_CH_MAX + 1}` });
            return;
        }
        if (!isSwitch(element)) {
            findings.push({ level: 'error', code: 'UNKNOWN_SWITCH', text: `CH${channel}: ${sw} is no switch on ${template.id}; channel left empty` });
            return;
        }
        if (element.verified === false) {
            findings.push({ level: 'error', code: 'UNVERIFIED_SOURCE', text: `CH${channel}: ${sw} has no verified EdgeTX source (${element.verifyNote || 'not verified'}); channel left empty, it would sit at 1500 us` });
            return;
        }
        channels.push({ channel, source: sw, name: roleNames[sw] || sw });
    });
    knobs.forEach((knob) => channels.push({ channel: knob.channel, name: knob.name, knob }));
    channels.sort((a, b) => a.channel - b.channel);

    const logical = [];
    const addLogicalSwitch = (entry) => `L${logical.push(entry)}`;
    const lines = [];
    const name = cleanName(modelName, def.modelNameMax, 'Model name', findings);
    lines.push('header:', `${INDENT}name: "${name}"`);
    lines.push('mixData:');
    channels.forEach((c) => {
        knobMixes(c.knob || c, addLogicalSwitch).forEach((mix) => lines.push(' -', ...mix.map(([k, v]) => `${INDENT}${k}: ${v}`)));
    });
    lines.push('limitData:');
    channels.forEach((c) => {
        const chName = cleanName(c.name, def.channelNameMax, `CH${c.channel} name`, findings);
        lines.push(`${INDENT}${c.channel - 1}:`, `${INDENT}${INDENT}name: "${chName}"`);
    });
    if (logical.length) lines.push('logicalSw:');
    logical.forEach((entry, i) => lines.push(`${INDENT}${i}:`, ...entry.map(([k, v]) => `${INDENT}${INDENT}${k}: ${v}`)));
    lines.push(...customSwitchesLines(def));

    findings.push({ level: 'warn', code: 'MODULE_NOT_SET', text: 'No RF module settings in the file: the model transmits nothing until the module is set up (copy it from an existing model or set it on the radio)' });

    let path = null;
    try {
        path = nextModelPath(board, existingFiles);
    } catch (e) {
        findings.push({ level: 'error', code: 'NO_FREE_SLOT', text: e.message });
    }

    return { path, yaml: lines.join(EOL) + EOL, findings, name };
}
