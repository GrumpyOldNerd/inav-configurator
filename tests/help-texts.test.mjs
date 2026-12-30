#!/usr/bin/env node
/**
 * Help texts of the servo tester, the "Reorder motors" button and the craft name in the
 * first-start dialog: the keys exist in English and German, and the craft name help keeps
 * exactly one tooltip.
 *
 * GUI.content_ready attaches a tooltip to every .cf_tip in the document with every tab. The
 * first-start dialog is outside #content and stays, so a .cf_tip there would collect them.
 * The real js/defaults_dialog.js and the real content_ready run here over the icon of the
 * real index.html, with a jBox that only counts.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeHarness } from './helpers/harness.mjs';

const { rewriteAndWrite } = makeHarness(import.meta.url, 'help-texts.test.mjs', 'help-texts-');
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const KEYS = ['servoTesterLowEndTitle', 'servoTesterHighEndTitle', 'servoTesterNeutralTitle',
    'motorReorderOpenHelp', 'defaultsDialogCraftNameHelp'];

test('every help text is there in English and German', () => {
    const [en, de] = ['en', 'de'].map((l) => JSON.parse(read(`locale/${l}/messages.json`)));
    for (const key of KEYS) {
        assert.ok(en[key]?.message, `en ${key}`);
        assert.ok(de[key]?.message, `de ${key}`);
        assert.notEqual(en[key].message, de[key].message, key);
    }
});

test('the reorder help is outside the button, which takes no mouse while it is locked', () => {
    assert.match(read('tabs/outputs.html'),
        /id="motor-reorder-open"[^>]*><\/a>\s*<\/div>\s*<div class="helpicon cf_tip" data-i18n_title="motorReorderOpenHelp"><\/div>/);
});

test('the servo tester shows the neutral help at the value and at the button', () => {
    assert.equal(read('tabs/servo_tester.js').split("'servoTesterNeutralTitle'").length - 1, 2);
});

// ---- the craft name help ---------------------------------------------------------------
const nameRow = read('index.html').match(/<div class="defaults-dialog__craft-name">([\s\S]*?)<\/div>\s*<div class="defaults-dialog__options">/)[1];
const iconClasses = nameRow.match(/<div class="([^"]*\bhelpicon\b[^"]*)"/)[1].split(' ');

const icon = { tips: [] };
class JBox {
    constructor(type, options) {
        this.type = type;
        this.options = options;
        if (options.attach === icon) icon.tips.push(this);
    }
    destroy() { icon.tips = icon.tips.filter((tip) => tip !== this); }
}

// Every jQuery call chains; only the icon and the .cf_tip selection matter
const anything = (own = {}) => new Proxy(own, { get: (o, p) => (p in o ? o[p] : () => anything(own)) });
const nameField = anything({ val: () => 'PLANE' });
const container = anything({ find: (s) => {
    if (/helpicon/.test(s)) return icon;
    return s === '#defaults-craft-name' ? nameField : anything();
} });
const $ = (what) => {
    if (typeof what === 'function') return what();
    if (what === '#defaults-wrapper') return container;
    if (what === '.cf_tip') return { each: (fn) => iconClasses.includes('cf_tip') && fn.call(icon) };
    if (what === icon) return { jBox: (type, options) => new JBox(type, { ...options, attach: icon }) };
    return anything({ ready: (fn) => fn($), data: () => true });
};
globalThis.$ = $;
globalThis.document = {};

const craftName = await import(new URL('../js/craftName.js', import.meta.url).href);
globalThis.__helpTextStubs = {
    jbox: JBox,
    './fc': { CONFIG: { name: 'PLANE' } },
    './craftName': craftName,
    './msp/MSPHelper': { getSetting: async () => ({ value: 0 }) },
    './localization': { getMessage: (key) => key },
    './defaults_dialog_entries.js': [],
};
const { default: defaultsDialog } = await import(rewriteAndWrite('js/defaults_dialog.js', [
    [/^import\s+(\w+|\{[^}]*\})\s+from\s+'([^']+)';?[ \t]*$/gm,
        (_m, names, from) => `const ${names} = globalThis.__helpTextStubs[${JSON.stringify(from)}] ?? {};`, 'static imports'],
], 'defaults_dialog'));

const contentReady = new Function('$', 'jQuery', 'i18n', 'document',
    `return ${read('js/gui.js').match(/GUI_control\.prototype\.content_ready = (function[\s\S]*?\n\});/)[1]}`)(
    $, $, { getMessage: (key) => key }, {});
const openTab = () => contentReady.call({ switchery() {} });

const oneTip = (when) => {
    assert.equal(icon.tips.length, 1, when);
    assert.equal(icon.tips[0].type, 'Tooltip');
    assert.equal(icon.tips[0].options.content, 'defaultsDialogCraftNameHelp');
};

test('the craft name help has one tooltip before the first tab, after tabs, and when the dialog comes again', async () => {
    await defaultsDialog.init();
    oneTip('before the first tab');
    openTab();
    openTab();
    oneTip('after two tabs');
    const first = icon.tips[0];
    await defaultsDialog.init();
    oneTip('dialog opened again');
    assert.notEqual(icon.tips[0], first, 'made new: a tab may have removed the wrapper of the first');
    openTab();
    oneTip('and after the next tab');
});
