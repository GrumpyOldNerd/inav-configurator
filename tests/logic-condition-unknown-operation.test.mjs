#!/usr/bin/env node
/**
 * A logic operation the operator table lacks (newer firmware, or a gap such as 64) must not
 * break the Programming tab: js/logicCondition.js read hasOperand and output of an undefined
 * table entry and threw, so the table stopped at that row. The condition is shown with its
 * number and raw operands and keeps its values.
 * js/fc and js/gui are stubs; $ is a fake that only records what is rendered.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dataModule } from './helpers/dataModule.mjs';
import { LC } from '../js/servoWizardGenerator.js';

const file = (name) => new URL(`../js/${name}`, import.meta.url);
globalThis.__lcGui = { operands: [] };
const source = readFileSync(file('logicCondition.js'), 'utf8')
    .replace("'./fc'", `'${dataModule('export default { LOGIC_CONDITIONS: null };')}'`)
    .replace("'./../js/gui'", `'${dataModule(`export default {
        renderOperandValue: (c, meta, operand, value) => { globalThis.__lcGui.operands.push([operand, value]); },
        renderLogicConditionSelect() {},
    };`)}'`)
    .replace("'./logicConditionOperators'", `'${file('logicConditionOperators.js').href}'`)
    .replace("'./logicConditionOperantTypes'", `'${file('logicConditionOperantTypes.js').href}'`);
const { default: LogicCondition } = await import(dataModule(source));

function fakeJquery() {
    const html = [];
    const el = {};
    for (const name of ['prop', 'change', 'on', 'addClass', 'removeClass', 'text', 'attr']) el[name] = () => el;
    el.find = () => el;
    el.html = (x) => { html.push(String(x)); return el; };
    el.append = el.html;
    globalThis.$ = () => el;
    return { el, html };
}

function render(operation, patch = {}) {
    globalThis.__lcGui.operands = [];
    const { el, html } = fakeJquery();
    const c = new LogicCondition(patch.enabled ?? true, -1, operation, 0, 42, 0, 7, 0);
    c.render(0, el, null);
    return { c, el, html: () => html.join('\n'), html0: html };
}

for (const operation of [64, 250]) {
    test(`operation ${operation} renders, updates and keeps its values`, () => {
        assert.doesNotThrow(() => render(operation));
        const r = render(operation);
        assert.match(r.html(), new RegExp(`<option value="${operation}" selected>[^<]*${operation}[^<]*</option>`));
        assert.deepEqual(globalThis.__lcGui.operands, [[0, 42], [1, 7]], 'both operands shown');
        assert.match(r.html(), /logic_cell__raw_value/);
        r.html0.length = 0;
        assert.doesNotThrow(() => r.c.update(0, 5, r.el));
        assert.deepEqual(r.html0, ['5']);
        assert.doesNotThrow(() => r.c.onEnabledChange({ currentTarget: {} }));
        assert.deepEqual([r.c.getOperation(), r.c.getOperandAValue(), r.c.getOperandBValue()], [operation, 42, 7]);
        assert.doesNotThrow(() => render(operation, { enabled: false }));
    });
}

test('a known operation is drawn as before: one selected option, only its operands', () => {
    const r = render(LC.OP_OVERRIDE_DIFF_THRUST);
    assert.deepEqual(r.html().match(/<option value="\d+" selected>[^<]*/g).filter((o) => !/Value$/.test(o)),
        [`<option value="${LC.OP_OVERRIDE_DIFF_THRUST}" selected>Override Differential Thrust`]);
    assert.deepEqual(globalThis.__lcGui.operands, [[0, 42]]);
    assert.doesNotMatch(r.html(), /Unknown/);
    render(1);
    assert.deepEqual(globalThis.__lcGui.operands, [[0, 42], [1, 7]]);
});
