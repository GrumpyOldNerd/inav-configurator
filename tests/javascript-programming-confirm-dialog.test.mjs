#!/usr/bin/env node
/**
 * Regression tests for iNavFlight/inav-configurator#2801: a native window.confirm()
 * leaves the Windows app without keyboard input (electron/electron#31917), so every
 * prompt must go through js/dialog.js, which is async and non-modal.
 *
 * Also checks that error text, which quotes the user's code, is escaped before GUI.log
 * appends it to the log as HTML.
 *
 * The real tabs/javascript_programming.js is loaded with its static imports replaced
 * by stubs, because Monaco and the Vite ?worker / ?raw imports do not load in plain Node.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeHarness } from './helpers/harness.mjs';
import { LOGIC_OPERATORS } from '../js/logicConditionOperators.js';
import * as servoWizardLcOwners from '../js/servoWizardLcOwners.js';
import { Transpiler } from '../js/transpiler/transpiler/index.js';
import { Decompiler, isConfigured } from '../js/transpiler/transpiler/decompiler.js';

const { repoRoot, rewriteAndWrite } = makeHarness(
    import.meta.url,
    'javascript-programming-confirm-dialog.test.mjs',
    'js-programming-confirm-'
);

const STATIC_IMPORT = /^import\s+(?:\*\s+as\s+(\w+)|(\{[^}]*\})|(\w+))\s+from\s+'([^']+)';?[ \t]*$/gm;

const dialogStub = { confirm: null };
const fcStub = { LOGIC_CONDITIONS: { get: () => [], getMaxLogicConditionCount: () => 64 } };
const logged = [];
globalThis.__jsProgrammingStubs = {
    './../js/dialog.js': dialogStub,
    './../js/localization.js': { getMessage: (id, values) => values ? `${id}: ${values[1] ?? values[0]}` : id },
    './../js/gui.js': { log: (message) => logged.push(message) },
    './../js/fc.js': fcStub,
    './../js/transpiler/transpiler/decompiler.js': { isConfigured },
    './../js/logicConditionOperators.js': { LOGIC_OPERATORS },
    './../js/msp/MSPHelper.js': { logicConditionsComplete: () => true },
    './../js/msp/MSPchainer.js': class {
        setChain() {}
        setExitPoint(done) { this.done = done; }
        execute() { this.done(); }
    },
    './../js/settingsCache.js': { get: () => null, set() {} },
    './../js/servoWizardLcOwners.js': { ...servoWizardLcOwners, wizardLcOwners: () => new Map() },
};
// The module assigns self.MonacoEnvironment at load time.
globalThis.self = globalThis;

const tabUrl = rewriteAndWrite('tabs/javascript_programming.js', [
    [STATIC_IMPORT, (_m, ns, named, def, spec) =>
        `const ${ns || named || def} = globalThis.__jsProgrammingStubs[${JSON.stringify(spec)}] ?? {};`,
    'static imports'],
], 'javascript_programming');

const { default: tab } = await import(tabUrl);

test('harness stubs every static import', () => {
    const rewritten = readFileSync(fileURLToPath(tabUrl), 'utf8');
    assert.doesNotMatch(rewritten, /^import\s/m, 'a static import was not stubbed; update STATIC_IMPORT');
});

function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

function setup(isDirty, confirmImpl) {
    tab.isDirty = isDirty;
    tab.discardPrompt = null;
    const calls = [];
    dialogStub.confirm = (message) => {
        calls.push(message);
        return confirmImpl();
    };
    return calls;
}

test('confirmDiscard resolves true without a dialog when nothing is dirty', async () => {
    const calls = setup(false, () => Promise.resolve(false));

    assert.equal(await tab.confirmDiscard(), true);
    assert.equal(calls.length, 0);
});

test('confirmDiscard: dirty + Yes resolves true and clears isDirty', async () => {
    const calls = setup(true, () => Promise.resolve(true));

    assert.equal(await tab.confirmDiscard(), true);
    assert.equal(tab.isDirty, false);
    assert.equal(calls.length, 1);
    assert.equal(tab.discardPrompt, null);
});

test('confirmDiscard: dirty + No resolves false and keeps isDirty', async () => {
    const calls = setup(true, () => Promise.resolve(false));

    assert.equal(await tab.confirmDiscard(), false);
    assert.equal(tab.isDirty, true);
    assert.equal(calls.length, 1);
    assert.equal(tab.discardPrompt, null);
});

test('confirmDiscard: concurrent callers share one pending dialog', async () => {
    const answer = deferred();
    const calls = setup(true, () => answer.promise);

    const first = tab.confirmDiscard();
    const second = tab.confirmDiscard();
    assert.equal(first, second);
    assert.equal(calls.length, 1);

    answer.resolve(true);
    assert.deepEqual(await Promise.all([first, second]), [true, true]);
    assert.equal(tab.isDirty, false);
    assert.equal(tab.discardPrompt, null);
});

test('confirmDiscard: a rejected dialog resolves false and keeps isDirty', async () => {
    const calls = setup(true, () => Promise.reject(new Error('ipc failed')));
    const originalConsoleError = console.error;
    const errors = [];
    console.error = (...args) => errors.push(args);
    try {
        assert.equal(await tab.confirmDiscard(), false);
    } finally {
        console.error = originalConsoleError;
    }
    assert.equal(errors.length, 1);
    assert.equal(tab.isDirty, true);
    assert.equal(calls.length, 1);
    assert.equal(tab.discardPrompt, null);

    // The cleared prompt lets the next attempt open a fresh dialog.
    dialogStub.confirm = () => {
        calls.push('retry');
        return Promise.resolve(true);
    };
    assert.equal(await tab.confirmDiscard(), true);
    assert.equal(calls.length, 2);
});

// Minimal DOM: escapeHtml() needs textContent -> innerHTML, and showError() needs $().html()/.show()
globalThis.document = {
    createElement: () => ({
        set textContent(text) {
            this.innerHTML = String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        },
    }),
};
globalThis.$ = () => ({ html() {}, show() {}, hide() {} });

const HTML = '<img src=x onerror=alert(1)>';
const fail = () => ({ success: false, error: HTML });
const throwError = () => { throw new Error(HTML); };

for (const [name, run] of [
    ['a failed transpile', (t) => { t.transpiler = { transpile: fail }; t.transpileCode(); }],
    ['a failed decompile', (t) => { t.decompiler = { decompile: fail }; t.onLogicConditionsLoaded(); }],
    ['a decompiler exception', (t) => { t.decompiler = { decompile: throwError }; t.onLogicConditionsLoaded(); }],
]) {
    test(`the log shows the error of ${name} as text`, (t) => {
        t.mock.method(console, 'error', () => {});
        logged.length = 0;
        run(Object.assign(Object.create(tab), {
            editor: { getValue: () => '', setValue() {} },
            getLogicConditionsArray: () => [{}],
            getDefaultCode: () => '',
            updateSaveButtonState() {},
            markErrors() {},
        }));
        const errors = logged.filter(message => message.includes('onerror'));
        assert.equal(errors.length, 1);
        assert.match(errors[0], /&lt;img src=x/);
        assert.doesNotMatch(errors[0], /</);
    });
}

// Loads LCs given as { slot: 'logic' operands }, then saves; the FC is the stubbed LOGIC_CONDITIONS
async function loadAndSave(rows, { answer = true, decompiler = new Decompiler() } = {}) {
    let slots = Array.from({ length: 64 }, (_, i) => rows[i] ?? [0, -1, 0, 0, 0, 0, 0, 0]).map(row => ({
        getEnabled: () => row[0], getActivatorId: () => row[1], getOperation: () => row[2], getOperandAType: () => row[3],
        getOperandAValue: () => row[4], getOperandBType: () => row[5], getOperandBValue: () => row[6], getFlags: () => row[7],
    }));
    Object.assign(fcStub.LOGIC_CONDITIONS, {
        get: () => slots, getCount: () => slots.length, flush: () => { slots = []; }, put: (lc) => slots.push(lc),
    });
    const calls = [];
    dialogStub.confirm = (message) => { calls.push(message); return Promise.resolve(answer); };
    const shown = [];
    let code = '';
    const t = Object.assign(Object.create(tab), {
        editor: { getValue: () => code, setValue: (value) => { code = value; } },
        transpiler: new Transpiler(),
        decompiler,
        showDecompilerWarnings: (warnings) => shown.push(...warnings),
        updateSaveButtonState() {}, clearActiveHighlighting() {}, markErrors() {},
    });
    t.onLogicConditionsLoaded();
    await t.saveToFC();
    return { t, calls, shown, slots: () => slots.map(lc => [lc.getEnabled(), lc.getOperation()]) };
}

const RC5_HIGH = [1, -1, 6, 1, 5, 0, 0, 0];

test('saving names the logic conditions it deletes, and only then', async (t) => {
    t.mock.method(console, 'log', () => {});
    const altitude = [1, 0, 57, 0, 0, 0, 5000, 0];
    const later = [1, 0, 200, 0, 0, 0, 0, 0];
    const disabled = [0, -1, 5, 1, 6, 0, 0, 0];
    const rows = { 0: RC5_HIGH, 1: altitude, 2: later, 3: disabled };

    const refused = await loadAndSave(rows, { answer: false });
    const text = 'javascriptLostLogicConditions: LC 1 (Set Altitude Target), LC 2 (200), LC 3 (Mid, javascriptDisabledLogicCondition)';
    assert.deepEqual(refused.shown, [text]);
    assert.deepEqual(refused.calls, [`${text}\n\nconfirmSaveLogicConditions: 1`]);
    assert.deepEqual(refused.slots().slice(0, 4), [[1, 6], [1, 57], [1, 200], [0, 5]], 'refusing must leave the logic conditions alone');

    const accepted = await loadAndSave(rows);
    await accepted.t.saveToFC();
    assert.equal(accepted.calls[1], 'confirmSaveLogicConditions: 1', 'they are gone after the first save');

    const plain = await loadAndSave({ 0: RC5_HIGH });
    assert.deepEqual(plain.shown, []);
    assert.deepEqual(plain.calls, ['confirmSaveLogicConditions: 1']);
});

test('saving after a failed decompile names every logic condition', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { calls } = await loadAndSave({ 0: RC5_HIGH, 1: [0, -1, 5, 1, 6, 0, 0, 0] }, { decompiler: { decompile: throwError } });
    assert.match(calls[0], /^javascriptLostLogicConditions: LC 0 \(High\), LC 1 \(Mid, javascriptDisabledLogicCondition\)\n/);
});

test('a save clears every slot the code does not use', async (t) => {
    t.mock.method(console, 'log', () => {});
    const { t: loaded, slots } = await loadAndSave({ 0: RC5_HIGH, 5: [1, 0, 200, 0, 0, 0, 0, 0] });
    const saved = async (code) => {
        loaded.editor.setValue(code);
        await loaded.saveToFC();
        return slots();
    };
    const empty = (n) => Array(n).fill([0, 0]);
    assert.deepEqual(slots(), [[1, 6], ...empty(63)]);
    assert.deepEqual(await saved('if (inav.rc[5].high) { inav.gvar[0] = 1; inav.gvar[1] = 1; }'),
        [[1, 6], [1, 18], [1, 18], ...empty(61)]);
    assert.deepEqual(await saved('inav.gvar[0] = 1;'), [[1, 18], ...empty(63)]);
    assert.deepEqual(await saved('// nothing'), empty(64));
});

const SCAN_EXCLUDED_DIRS = new Set(['libraries', 'browser', 'web', 'node_modules']);
const NATIVE_DIALOG_CALL = /(?:^|[^\w$.])(?:window\.)?(?:confirm|alert|prompt)\s*\(/;
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;

function jsFilesUnder(dir, recursive) {
    const files = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (recursive && !SCAN_EXCLUDED_DIRS.has(entry.name)) {
                files.push(...jsFilesUnder(path, recursive));
            }
        } else if (entry.name.endsWith('.js')) {
            files.push(path);
        }
    }
    return files;
}

test('no native confirm/alert/prompt calls in js/ and tabs/', () => {
    const files = [
        ...jsFilesUnder(join(repoRoot, 'js'), true),
        ...jsFilesUnder(join(repoRoot, 'tabs'), false),
    ];
    assert.ok(files.length > 50, `scan found only ${files.length} files; check the scanned paths`);

    const offenders = [];
    for (const file of files) {
        readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
            if (!COMMENT_LINE.test(line) && NATIVE_DIALOG_CALL.test(line)) {
                offenders.push(`${relative(repoRoot, file).replaceAll('\\', '/')}:${index + 1}: ${line.trim()}`);
            }
        });
    }

    assert.deepEqual(offenders, [], 'use dialog.confirm/dialog.alert from js/dialog.js instead:\n' + offenders.join('\n'));
});
