import * as servoWizardLcOwners from '../../js/servoWizardLcOwners.js';
import { planLogicConditions } from '../../js/servoWizardGenerator.js';
import { planVtolSwitch } from '../../js/vtolSwitch.js';
import { LOGIC_OPERATORS } from '../../js/logicConditionOperators.js';
import { Transpiler } from '../../js/transpiler/transpiler/index.js';
import { Decompiler, isConfigured } from '../../js/transpiler/transpiler/decompiler.js';
import { toLcs } from '../transpiler/lc_cycle.mjs';

/**
 * The real tabs/javascript_programming.js, transpiler, decompiler and js/servoWizardLcOwners.js on a flight
 * controller of 64 slots. Everything else the tab imports is a stub.
 */

const FIELDS = ['enabled', 'activatorId', 'operation', 'operandAType', 'operandAValue', 'operandBType', 'operandBValue', 'flags'];
const EMPTY = { enabled: 0, activatorId: -1, operation: 0, operandAType: 0, operandAValue: 0, operandBType: 0, operandBValue: 0, flags: 0 };
const STATIC_IMPORT = /^import\s+(?:\*\s+as\s+(\w+)|(\{[^}]*\})|(\w+))\s+from\s+'([^']+)';?[ \t]*$/gm;

export const emptySlots = () => Array.from({ length: 64 }, () => ({ ...EMPTY }));

/** 64 slots holding these `logic ...` CLI lines */
export function slotsOf(lines, slots = emptySlots()) {
    for (const { index, ...lc } of toLcs(lines)) slots[index] = lc;
    return slots;
}

/** `logic ...` CLI lines of the slots that hold anything */
export const linesOf = (slots) => slots.flatMap((lc, i) => (isConfigured(lc) ? [['logic', i, ...FIELDS.map(f => lc[f])].join(' ')] : []));

// The wizard and the Modes tab take the lowest free slots, so all others count as used
const onlyFree = (at) => emptySlots().map((c, i) => (at.includes(i) ? c : { ...c, enabled: 1 }));

/** What the servo wizard writes for a build into the slots `at`, and what it stores about it */
export function wizardSet(build, at) {
    const plan = planLogicConditions(build, onlyFree(at), null);
    if (plan.problems.length) throw new Error(JSON.stringify(plan.problems));
    return { conditions: plan.conditions, result: { lc: plan.all, lcRoles: plan.roles, lcRules: plan.ruleConditions } };
}

/** What the Modes tab writes for a VTOL switch into the slots `at`, and its mode ranges */
export function vtolSet(wanted, at) {
    const plan = planVtolSwitch(wanted, { conditions: onlyFree(at), ranges: [], current: null, maxRanges: 40 });
    if (plan.problems.length) throw new Error(JSON.stringify(plan.problems));
    return plan;
}

export async function loadTab(rewriteAndWrite) {
    let slots = [];
    let variables = null;
    let result = null;
    const questions = [];
    const collection = {
        get: () => slots, getCount: () => slots.length, getMaxLogicConditionCount: () => 64,
        flush: () => { slots = []; }, put: (lc) => slots.push(lc),
    };
    const FC = { LOGIC_CONDITIONS: collection, MODE_RANGES: [], CONFIG: { boardIdentifier: 'SITL', uid: [0, 1, 2] } };
    globalThis.__jsProgrammingTabStubs = {
        './../js/dialog.js': { confirm: async (message) => { questions.push(message); return true; } },
        './../js/localization.js': { getMessage: (id, values) => (values ? `${id}: ${values[1] ?? values[0]}` : id) },
        './../js/gui.js': { log() {} },
        './../js/fc.js': FC,
        './../js/store.js': { get: () => (result ? { 'SITL-0-1-2': { result } } : {}) },
        './../js/servoWizardLcOwners.js': servoWizardLcOwners,
        './../js/transpiler/transpiler/decompiler.js': { isConfigured },
        './../js/logicConditionOperators.js': { LOGIC_OPERATORS },
        './../js/msp/MSPHelper.js': { logicConditionsComplete: () => true },
        './../js/msp/MSPchainer.js': class {
            setChain() {}
            setExitPoint(done) { this.done = done; }
            execute() { this.done(); }
        },
        './../js/settingsCache.js': { get: () => variables, set: (_key, value) => { variables = value; } },
    };
    globalThis.self = globalThis;
    globalThis.document = { createElement: () => ({}) };
    globalThis.$ = () => ({ html() {}, show() {}, hide() {} });
    const { default: tab } = await import(rewriteAndWrite('tabs/javascript_programming.js', [
        [STATIC_IMPORT, (_m, ns, named, def, spec) =>
            `const ${ns || named || def} = globalThis.__jsProgrammingTabStubs[${JSON.stringify(spec)}] ?? {};`,
        'static imports'],
    ], 'javascript_programming'));

    const quietly = (run) => {
        const { log, error } = console;
        Object.assign(console, { log() {}, error() {} });
        try { return run(); } finally { Object.assign(console, { log, error }); }
    };
    const asObject = (lc) => Object.fromEntries(FIELDS.map(f => [f, lc[`get${f[0].toUpperCase()}${f.slice(1)}`]()]));
    let code = '';
    let shown = [];
    let errors = [];
    const t = Object.assign(Object.create(tab), {
        editor: { getValue: () => code, setValue: (value) => { code = value; } },
        transpiler: { transpile: (text) => quietly(() => new Transpiler().transpile(text)) },
        decompiler: { decompile: (...args) => quietly(() => new Decompiler().decompile(...args)) },
        showDecompilerWarnings: (warnings) => { shown = warnings; },
        showError: (message) => { errors.push(message); },
        updateSaveButtonState() {}, clearActiveHighlighting() {}, markErrors() {},
    });

    return {
        /** Puts the slots on the flight controller, with what the wizard stored, and opens the tab */
        open(fcSlots, { stored = null, modeRanges = [], variableMap = null } = {}) {
            slots = fcSlots.map(lc => Object.fromEntries(
                FIELDS.map(f => [`get${f[0].toUpperCase()}${f.slice(1)}`, () => lc[f]])));
            result = stored;
            FC.MODE_RANGES = modeRanges;
            variables = variableMap;
            return this.reload();
        },
        /** Opens the tab again on what the flight controller has now */
        reload() {
            shown = [];
            errors = [];
            quietly(() => t.onLogicConditionsLoaded());
            return { code, shown, errors };
        },
        /** Saves; `script` replaces the code first. question: the one before saving, or null if it was refused */
        async save(script = code) {
            code = script;
            questions.length = 0;
            errors = [];
            await t.saveToFC();
            return { question: questions[0] ?? null, errors, slots: slots.map(asObject) };
        },
        owners: () => servoWizardLcOwners.wizardLcOwners(globalThis.__jsProgrammingTabStubs['./../js/store.js'], FC),
        variables: () => variables,
    };
}

/** The slots a message names as deleted */
export const namedIn = (message) => [...(message ?? '').matchAll(/LC (\d+) \(/g)].map(m => Number(m[1]));
