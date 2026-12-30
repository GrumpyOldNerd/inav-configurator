#!/usr/bin/env node
/**
 * Random logic conditions, with and without those of the servo wizard and of the VTOL switch, opened in the
 * JavaScript Programming tab and saved unchanged. What the flight controller holds afterwards is compared
 * with what it held before: every difference must be named beforehand.
 *
 * JS_RANDOM_SETS and JS_RANDOM_SEED run more or other sets, JS_RANDOM_REPORT=n prints the numbers and the
 * first n defects. Counted but not failed, as no logic condition is lost: `order`, where the script's
 * conditions come to lie before or behind the wizard's and another override wins, `restarted` and `earlier`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from './helpers/harness.mjs';
import { emptySlots, linesOf, loadTab, namedIn, vtolSet, wizardSet } from './helpers/js-programming-tab.mjs';
import { LogicConditionSimulator } from './transpiler/lc_cycle.mjs';
import { isConfigured } from '../js/transpiler/transpiler/decompiler.js';
import { LOGIC_OPERATORS } from '../js/logicConditionOperators.js';

const { rewriteAndWrite } = makeHarness(import.meta.url, 'javascript-programming-random.test.mjs', 'js-programming-random-');
const tab = await loadTab(rewriteAndWrite);
const SETS = Number(process.env.JS_RANDOM_SETS ?? 600);
const SEED = Number(process.env.JS_RANDOM_SEED ?? 20261230);

// mulberry32
const generator = (seed) => () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const GLIDER = { ailerons: 3, flaps: 1, butterfly: true, camberFlaps: true, fullSpanAilerons: true, spoilers: 'wing',
    tail: 'conventional', drive: 'edf', gear: true };
const OWNED = [
    (at) => wizardSet(GLIDER, at),
    (at) => wizardSet({ ...GLIDER, butterfly: false, camberFlaps: false, fullSpanAilerons: false }, at), // motor lock
    (at) => wizardSet({ ...GLIDER, camberFlaps: false, fullSpanAilerons: false, drive: 'nose' }, at), // butterfly
    (at) => vtolSet({ channel: 7, helper: 16, controller: true }, at),
    (at) => vtolSet({ channel: 7, helper: 16, controller: false }, at),
];
const CONDITIONS = [0, 1, 2, 3, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 51];
const VALUES = [14, 15, 16, 17, 40, 43, 44];
const STATEFUL = [13, 13, 13, 47, 48, 49, 50];
const ACTIONS = [18, 18, 19, 20, 23, 29, 29, 25, 32, 38, 39, 41, 45, 46, 53, 56];
const UNKNOWN = [57, 58, 61, 62, 63, 200, 21];
const unreadable = new Set([...ACTIONS, ...UNKNOWN, 49]);

function randomSet(random) {
    const int = (n) => Math.floor(random() * n);
    const pick = (list) => list[int(list.length)];
    const chance = (p) => random() < p;
    const slots = emptySlots();
    let wizard = null;
    let owned = [];
    if (chance(0.6)) {
        const first = pick([0, int(34), 49, int(20)]);
        const free = Array.from({ length: 64 }, (_, i) => i).filter(i => i >= first && (first === 49 || !chance(0.15)));
        wizard = pick(OWNED)(free);
        owned = wizard.conditions.map(c => c.index);
        wizard.conditions.forEach(({ index, role: _role, ...lc }) => { slots[index] = lc; });
    }
    const spread = chance(0.7) ? 24 : 64;
    const count = 1 + int(14);
    const variableMap = chance(0.4)
        ? { let_variables: {}, var_variables: { speed: { gvar: 7 - int(3) }, limit: { gvar: 7 - int(8) } }, latch_variables: {} } : null;
    const gvar = () => (variableMap && chance(0.5) ? 5 + int(3) : int(4));
    const own = Array.from({ length: spread }, (_, i) => i).filter(i => !owned.includes(i))
        .sort(() => random() - 0.5).slice(0, count).sort((a, b) => a - b);
    const link = wizard && chance(0.08);
    const lcBefore = (at) => {
        // the result of an action or of an unknown operation has no name in JavaScript: such code does not compile
        const earlier = own.filter(i => i < at && (chance(0.03) || !unreadable.has(slots[i].operation)));
        if (link && chance(0.3)) return pick(owned);
        if (chance(0.01)) return pick(own); // itself or a later one
        return earlier.length ? pick(earlier) : null;
    };
    const value = (at, constant) => {
        const lc = chance(0.45) ? lcBefore(at) : null;
        if (lc !== null) return [4, lc];
        return pick([[0, constant], [0, constant], [1, 5 + int(4)], [5, gvar()], [2, 1 + int(3)]]);
    };
    for (const at of own) {
        const activator = chance(0.5) ? lcBefore(at) : null;
        const kind = random();
        let operation = pick(kind < 0.4 ? CONDITIONS : kind < 0.5 ? VALUES : kind < 0.65 ? STATEFUL : kind < 0.95 ? ACTIONS : UNKNOWN);
        let a = value(at, pick([0, 1, 5, 1500]));
        let b = value(at, pick([0, 1, 5, 1500]));
        // a latch, edge or delay without a logic condition to read becomes a condition
        if ([13, 47, 48].includes(operation) && lcBefore(at) === null) operation = 6;
        if (operation === 13) [a, b] = [[4, lcBefore(at) ?? own[0]], [4, lcBefore(at) ?? own[0]]];
        if ([47, 48].includes(operation)) [a, b] = [[4, lcBefore(at) ?? own[0]], [0, pick([0, 100, 500])]];
        if ([4, 5, 6].includes(operation)) a = [1, 5 + int(4)]; // `5.high` does not compile
        // A xor B compares the numbers in the firmware, and whether they are 0 once compiled: a difference of
        // its own that saving in the tab has always made, left out here
        if (operation === 9 && ![a, b].every(([type, i]) => type === 4 && slots[i].operation < 13)) operation = 8;
        if (operation === 49) [a, b] = [[0, 200], [0, 300]];
        if (operation === 50) b = [0, 1 + int(5)];
        if ([18, 19, 20].includes(operation)) a = [0, gvar()];
        if (operation === 38) a = [0, 5 + int(4)];
        if ([45, 46].includes(operation)) a = [0, int(3)];
        if (!LOGIC_OPERATORS[operation]?.hasOperand[1]) b = [0, 0];
        slots[at] = {
            enabled: chance(0.95) ? 1 : 0, activatorId: activator ?? (chance(0.02) ? 63 : -1), operation,
            operandAType: a[0], operandAValue: a[1], operandBType: b[0], operandBValue: b[1], flags: chance(0.03) ? 1 : 0,
        };
    }
    return { slots, wizard, variableMap };
}

/** Content of an LC with everything it refers to, whatever the slots are */
function contentOf(slots) {
    const known = new Map();
    const content = (i, path) => {
        const lc = slots[i];
        if (!lc?.enabled) return 'off';
        if (path.includes(i)) return `cycle${path.length - path.indexOf(i)}`;
        if (known.has(i)) return known.get(i);
        const operand = (type, value) => (type === 4 ? `(${content(value, [...path, i])})` : `${type}:${value}`);
        const [hasA, hasB] = LOGIC_OPERATORS[lc.operation]?.hasOperand ?? [true, true];
        const text = [lc.operation, lc.flags & 1, lc.activatorId < 0 ? '' : `[${content(lc.activatorId, [...path, i])}]`,
            hasA ? operand(lc.operandAType, lc.operandAValue) : '', hasB ? operand(lc.operandBType, lc.operandBValue) : ''].join(' ');
        if (path.length === 0) known.set(i, text);
        return text;
    };
    return (i) => content(i, []);
}

/** What the program does in some cycles: its effects, and the value of every LC; null if not simulated */
function run(slots, random) {
    const inputs = { rc: {}, flight: { 1: 3, 2: 5, 3: 1500, 24: 0 } };
    const simulator = new LogicConditionSimulator(linesOf(slots), [3, 0, 1500, 7, 0, 0, 0, 0], inputs);
    const effects = [];
    const values = Array.from({ length: 64 }, () => []);
    try {
        for (let cycle = 0; cycle < 40; cycle++) {
            for (const channel of [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]) {
                if (cycle === 0 || random() < 0.15) inputs.rc[channel] = [1000, 1500, 2000][Math.floor(random() * 3)];
            }
            if (random() < 0.1) inputs.flight[24] = 1 - inputs.flight[24];
            simulator.cycle(1000 + cycle * 100);
            if (simulator.overflowed) return null;
            // the firmware tests whether the operand is above 0, which the code writes as true
            if (53 in simulator.overrides) simulator.overrides[53] = Number(simulator.overrides[53] > 0);
            effects.push(JSON.stringify([simulator.gvars, sorted(simulator.rcOverrides), sorted(simulator.flightOverrides), sorted(simulator.overrides), simulator.profile]));
            simulator.values.forEach((value, i) => values[i].push(value));
        }
    } catch (error) {
        if (/not simulated|no defined result/.test(error.message)) return null;
        throw error;
    }
    return { effects, values: values.map(list => list.join()) };
}
const truth = (list) => `truth ${list.replace(/[^,]+/g, (value) => (value === '0' ? 0 : 1))}`;
const sorted = (map) => Object.entries(map).sort(([a], [b]) => (a < b ? -1 : 1));

const reads = (lc, i) => lc.enabled && ((lc.operandAType === 4 && lc.operandAValue === i) || (lc.operandBType === 4 && lc.operandBValue === i) || lc.activatorId === i);

const isWriter = (lc) => lc.operation === 18 || lc.operation === 19 || lc.operation === 20 || lc.operation >= 23;
/**
 * Whether LC i is an edge, delay or delta or depends on one. Written where it is read, that starts at another
 * time or reads a value already changed. Known, and the same without the changes these tests are for.
 */
const readsState = (slots, i, path = []) => slots[i] !== undefined && !path.includes(i) && ([47, 48, 50].includes(slots[i].operation) ||
    [...Array(64).keys()].some(k => reads(slots[i], k) && readsState(slots, k, [...path, i])));

// An LC before a latch or timer reads it as of the cycle before; the code writes it behind, one cycle earlier
const readsLaterLatch = (slots, own) => own.some(i => own.some(k => k >= i && [13, 49].includes(slots[k].operation) && reads(slots[i], k)));

/** For each override that both write: the order of the pilot's (p) and the wizard's (slot) conditions */
function competition(slots, owned) {
    const order = {};
    slots.forEach((lc, i) => {
        if (!lc.enabled || lc.operation < 23 || (lc.operation >= 40 && [40, 42, 43, 44, 47, 48, 49, 50, 51].includes(lc.operation))) return;
        const key = [38, 45, 46].includes(lc.operation) ? `${lc.operation}.${lc.operandAValue}` : lc.operation;
        (order[key] ??= []).push(owned.has(i) ? i : 'p');
    });
    return Object.fromEntries(Object.entries(order).filter(([, list]) => list.includes('p') && list.some(i => i !== 'p')).map(([key, list]) => [key, list.join(' ')]));
}

/** Checks one set; returns what became of it */
async function check(seed) {
    const random = generator(seed);
    const { slots: before, wizard, variableMap } = randomSet(random);
    const { code, shown } = tab.open(before, { stored: wizard?.result, modeRanges: wizard?.ranges, variableMap });
    const owned = new Set(tab.owners().keys());
    const dump = (after) => `seed ${seed}\nbefore:\n${linesOf(before).join('\n')}\nowned: ${[...owned]}\nshown: ${shown.join('\n')}\n${code}\n${
        after ? `after:\n${linesOf(after).join('\n')}` : ''}`;
    if (wizard) assert.deepEqual([...owned].sort((a, b) => a - b), wizard.conditions.map(c => c.index).sort((a, b) => a - b), dump());
    assert.ok(!namedIn(shown.join('\n')).some(i => owned.has(i)), `the wizard's is named as deleted\n${dump()}`);

    const saved = await tab.save();
    const { slots: after, question } = saved;
    if (question === null) { // refused: nothing may have changed
        assert.deepEqual(after, before, dump(after));
        const reason = { javascriptWizardLinkedSave: 'refusedLinked', javascriptWizardOrder: 'refusedOrder' }[saved.errors[0].split(':')[0]];
        return { refused: reason ?? 'refusedCode', dump: dump() };
    }
    const named = new Set(namedIn(question));
    assert.ok(![...named].some(i => owned.has(i)), `the wizard's is named as deleted\n${dump(after)}`);
    assert.equal(after.length, 64);
    for (const i of owned) assert.deepEqual(after[i], before[i], `the wizard's LC ${i} changed\n${dump(after)}`);

    // Saving again without a new load asks nothing new and changes nothing
    const again = await tab.save();
    assert.deepEqual(namedIn(again.question), []);
    assert.deepEqual(again.slots, after, dump(after));

    const kept = before.map((lc, i) => (named.has(i) ? emptySlots()[0] : lc));
    const contentBefore = contentOf(kept);
    const contentAfter = contentOf(after);
    const own = before.flatMap((lc, i) => (isConfigured(lc) && !owned.has(i) ? [i] : []));
    const written = new Set(after.flatMap((lc, i) => (lc.enabled && !owned.has(i) ? [contentAfter(i)] : [])));
    // Showing a gvar by number instead of a name is no difference
    const warned = shown.filter(text => !/^javascriptLostLogicConditions|no longer matches gvar/.test(text));
    const result = { own: own.length, named: named.size, defects: [], warned: 0, rewritten: 0, inlined: 0, restarted: 0, earlier: 0, unsimulated: 0, order: 0, overtaken: 0 };
    for (const i of named) if (written.has(contentOf(before)(i)) && !contentOf(before)(i).includes('off')) result.namedButKept = true;

    const [orderBefore, orderAfter] = [competition(kept, owned), competition(after, owned)];
    for (const key of Object.keys(orderBefore)) {
        if (orderAfter[key] !== orderBefore[key]) result.winner = result.defects.push(`${key}: ${orderBefore[key]} -> ${orderAfter[key]}`);
    }

    const inputSeed = seed ^ 0x5bd1e995;
    const [ranBefore, ranAfter] = [run(kept, generator(inputSeed)), run(after, generator(inputSeed))];
    const missing = own.filter(i => !named.has(i) && !written.has(contentBefore(i)));
    // Written in another way it has the same value or, where the code only tests it, is true at the same times
    const values = ranBefore && ranAfter ? new Set(ranAfter.values.flatMap((list, i) => (after[i].enabled && !owned.has(i) ? [list, truth(list)] : []))) : null;
    // The code of a condition that others read can be part of theirs: `x * 1` is written as `x`
    const isWritten = (i, path = []) => !missing.includes(i) || values.has(ranBefore.values[i]) || values.has(truth(ranBefore.values[i]))
        || (!path.includes(i) && isInlined(i, path));
    const isInlined = (i, path = []) => own.some(k => k !== i && !named.has(k) && reads(before[k], i) && isWritten(k, [...path, i]));
    const early = readsLaterLatch(before, own.filter(i => !named.has(i)));
    for (const i of missing) {
        if (!values) result.unsimulated++;
        else if (values.has(ranBefore.values[i]) || values.has(truth(ranBefore.values[i]))) result.rewritten++;
        else if (isInlined(i)) result.inlined++;
        else if (warned.length) result.warned++;
        else if (early) result.earlier++;
        else if (readsState(before, i)) result.restarted++;
        else result.defects.push(`LC ${i} is gone or different`);
    }
    if (ranBefore && ranAfter) {
        const cycle = ranBefore.effects.findIndex((effect, i) => effect !== ranAfter.effects[i]);
        if (cycle !== -1) {
            // Is it the program, or only its place among the wizard's?
            const alone = (slots) => run(slots.map((lc, i) => (owned.has(i) ? emptySlots()[0] : lc)), generator(inputSeed));
            const isOrder = owned.size > 0 && alone(kept).effects.join() === alone(after).effects.join();
            if (isOrder) result.order++;
            else if (warned.length) result.warned++;
            else if (early) result.earlier++;
            else if (own.some(i => !named.has(i) && isWriter(before[i]) && readsState(before, i))) result.restarted++;
            else result.defects.push(`cycle ${cycle}: ${ranBefore.effects[cycle]} -> ${ranAfter.effects[cycle]}`);
            if (isOrder) {
                // the wizard's own value was there before and is not after: the pilot's has overtaken it
                const parse = (ran) => JSON.parse(ran.effects[cycle]).slice(1, 4).map(Object.fromEntries);
                const wizards = parse(run(before.map((lc, i) => (owned.has(i) ? lc : emptySlots()[0])), generator(inputSeed)));
                const [was, is] = [parse(ranBefore), parse(ranAfter)];
                result.overtaken = Number(wizards.some((map, m) => Object.keys(map).some(k => was[m][k] === map[k] && is[m][k] !== map[k])));
                result.orderDump = `cycle ${cycle}: ${ranBefore.effects[cycle]} -> ${ranAfter.effects[cycle]}\n${dump(after)}`;
            }
        }
    } else result.unsimulated++;
    if (result.defects.length) result.dump = `${result.defects.join('\n')}\n${dump(after)}`;
    result.withWizard = owned.size > 0;
    return result;
}

test(`${SETS} random sets of logic conditions: every difference a save makes is named before it`, async () => {
    const total = { sets: SETS, seed: SEED, saved: 0, savedWithWizard: 0, refusedLinked: 0, refusedOrder: 0, refusedCode: 0, own: 0, named: 0,
        rewritten: 0, inlined: 0, warned: 0, restarted: 0, earlier: 0, unsimulated: 0, order: 0, overtaken: 0, winner: 0, namedButKept: 0, defects: 0 };
    const defects = [];
    let orderDump = '';
    for (let i = 0; i < SETS; i++) {
        const result = await check(SEED + i);
        if (result.refused) {
            total[result.refused]++;
            if (process.env.JS_RANDOM_ORDER && result.refused === 'refusedOrder') console.log(`REFUSED ${result.dump}`);
            continue;
        }
        total.saved++;
        if (result.withWizard) total.savedWithWizard++;
        if (result.winner) total.winner++;
        for (const key of ['own', 'named', 'rewritten', 'inlined', 'warned', 'restarted', 'earlier', 'unsimulated', 'order', 'overtaken']) total[key] += result[key];
        if (result.namedButKept) total.namedButKept++;
        if (result.orderDump && (!orderDump || result.orderDump.length < orderDump.length)) orderDump = result.orderDump;
        if (result.defects.length) { total.defects++; defects.push(result.dump); }
    }
    if (process.env.JS_RANDOM_REPORT) {
        defects.sort((a, b) => a.length - b.length);
        console.log(JSON.stringify(total));
        console.log(defects.slice(0, Number(process.env.JS_RANDOM_REPORT)).join('\n\n=====\n'));
        console.log(`\nORDER ${orderDump}`);
    }
    assert.equal(total.defects, 0, defects[0]);
});
