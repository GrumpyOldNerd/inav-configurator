#!/usr/bin/env node
/**
 * The JavaScript Programming tab next to the servo wizard: the logic conditions a save would delete are
 * named, the wizard's are never among them and stay byte for byte in their slots.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Decompiler } from '../js/transpiler/transpiler/decompiler.js';
import { makeHarness } from './helpers/harness.mjs';
import { emptySlots, linesOf, loadTab, namedIn, slotsOf, vtolSet, wizardSet } from './helpers/js-programming-tab.mjs';

const { rewriteAndWrite } = makeHarness(import.meta.url, 'javascript-programming-wizard-slots.test.mjs', 'js-programming-wizard-');
const tab = await loadTab(rewriteAndWrite);

// Butterfly alone: the role condition and the failsafe gate that activates it
const GLIDER = { ailerons: 3, flaps: 1, butterfly: true, camberFlaps: false, fullSpanAilerons: false,
    spoilers: 'none', tail: 'conventional', drive: 'nose', gear: true };
const pair = (first) => {
    const { conditions, result } = wizardSet(GLIDER, [first, first + 1]);
    const slots = emptySlots();
    conditions.forEach(({ index, role: _role, ...lc }) => { slots[index] = lc; });
    return { slots, stored: result, at: [first, first + 1], lines: linesOf(slots) };
};
const wizardLines = (slots, { at }) => linesOf(slots).filter(line => at.includes(Number(line.split(' ')[1])));

const RC7_HIGH = (slot) => `logic ${slot} 1 -1 6 1 7 0 0 0`;
const RTH = (slot, activator) => `logic ${slot} 1 ${activator} 62 0 0 0 0 0`;
const THROTTLE = (slot, activator) => `logic ${slot} 1 ${activator} 29 0 1500 0 0 0`;

for (const [name, first, own] of [
    ['the start', 0, [2, 3, 4]],
    ['the middle', 1, [0, 3, 4]],
    ['the end', 62, [0, 1, 2]],
]) {
    test(`with the wizard's at ${name}: what JavaScript cannot write is named, the wizard's are kept`, async () => {
        const wizard = pair(first);
        assert.equal(wizard.lines.length, 2);
        const [a, b, c] = own;
        const { shown } = tab.open(slotsOf([RC7_HIGH(a), RTH(b, a), THROTTLE(c, a)], wizard.slots), wizard);
        assert.deepEqual([...tab.owners().keys()].sort((x, y) => x - y), wizard.at);
        assert.deepEqual(namedIn(shown[0]), [b]);

        const saved = await tab.save();
        assert.deepEqual(saved.errors, []);
        assert.deepEqual(namedIn(saved.question), [b]);
        assert.equal(saved.slots.length, 64);
        assert.deepEqual(wizardLines(saved.slots, wizard), wizard.lines);
        assert.deepEqual(linesOf(saved.slots).filter(line => !wizard.lines.includes(line)), [RC7_HIGH(a), THROTTLE(b, a)]);

        // again without a new load: nothing left to delete, nothing moves
        const again = await tab.save();
        assert.deepEqual(namedIn(again.question), []);
        assert.deepEqual(again.slots, saved.slots);

        // a longer script, a shorter one and an empty one
        const longer = await tab.save('if (inav.rc[7].high) { inav.gvar[0] = 1; inav.gvar[1] = 2; inav.gvar[2] = 3; }');
        assert.equal(linesOf(longer.slots).length, 6);
        assert.deepEqual(wizardLines(longer.slots, wizard), wizard.lines);
        const shorter = await tab.save('inav.gvar[0] = 1;');
        assert.equal(linesOf(shorter.slots).length, 3);
        assert.deepEqual(wizardLines(shorter.slots, wizard), wizard.lines);
        const none = await tab.save('// nothing');
        assert.deepEqual(none.slots, pair(first).slots);
    });
}

test('disabled conditions of the pilot are named and cleared, those of the wizard are neither', async () => {
    const wizard = pair(1);
    tab.open(slotsOf(['logic 0 0 -1 5 1 6 0 0 0', RC7_HIGH(5)], wizard.slots), wizard);
    const saved = await tab.save();
    assert.deepEqual(namedIn(saved.question), [0]);
    assert.deepEqual(linesOf(saved.slots), [RC7_HIGH(0), ...wizard.lines]);
});

test('after a failed decompile all are named except the wizard\'s', async () => {
    const wizard = pair(1);
    const slots = slotsOf([RC7_HIGH(0), THROTTLE(3, 0)], wizard.slots);
    const { decompile } = Decompiler.prototype;
    Decompiler.prototype.decompile = () => { throw new Error('broken'); };
    try {
        tab.open(slots, wizard);
    } finally {
        Decompiler.prototype.decompile = decompile;
    }
    const saved = await tab.save('// nothing');
    assert.deepEqual(namedIn(saved.question), [0, 3]);
    assert.deepEqual(linesOf(saved.slots), wizard.lines);
});

test('nothing but the wizard\'s: nothing is named, and a save keeps them', async () => {
    const wizard = pair(4);
    const { shown } = tab.open(wizard.slots, wizard);
    assert.deepEqual(namedIn(shown.join('\n')), []);
    const saved = await tab.save();
    assert.deepEqual(namedIn(saved.question), []);
    assert.deepEqual(saved.slots, wizard.slots);
});

test('conditions linked to the wizard\'s: the save is refused, so nothing is said to be deleted', async () => {
    for (const linked of [THROTTLE(3, 2), 'logic 3 1 -1 12 4 2 0 0 0', RTH(3, 2)]) {
        const wizard = pair(1);
        const before = slotsOf([RC7_HIGH(0), linked, RTH(4, 0)], wizard.slots);
        const { shown } = tab.open(before, wizard);
        assert.equal(shown[0], 'javascriptWizardLinkedLoad: 3');
        assert.ok(shown.every(text => namedIn(text).length === 0), shown.join('\n'));
        const saved = await tab.save('// nothing');
        assert.equal(saved.question, null);
        assert.deepEqual(saved.errors, ['javascriptWizardLinkedSave: 3']);
        assert.deepEqual(saved.slots, before);
    }
});

// An OSD element, a servo rule or a PID can read a latch that no other logic condition reads
test('an activated latch that only something outside the script reads is kept next to the wizard\'s', async () => {
    const latch = [RC7_HIGH(0), 'logic 3 1 -1 2 5 0 0 1 0', 'logic 4 1 -1 3 5 0 0 1 0', 'logic 5 1 0 13 4 3 4 4 0'];
    const wizard = pair(1);
    const { code, shown } = tab.open(slotsOf(latch, wizard.slots), wizard);
    assert.deepEqual(shown, []);
    assert.match(code, /var latch1;/);
    const saved = await tab.save();
    assert.deepEqual(namedIn(saved.question), []);
    // the latch keeps its activator and both its inputs
    const lcs = saved.slots;
    const sticky = lcs.filter(lc => lc.enabled && lc.operation === 13);
    assert.equal(sticky.length, 1, code);
    const [on, off] = [lcs[sticky[0].operandAValue], lcs[sticky[0].operandBValue]];
    assert.deepEqual([on.operation, off.operation, lcs[sticky[0].activatorId].operation], [2, 3, 6]);
    assert.deepEqual(wizardLines(lcs, wizard), wizard.lines);
});

// The motor lock: throttle 0 while the mast is in, read from channel 10. The last throttle override wins
const MOTOR_LOCK = { ...GLIDER, butterfly: false, drive: 'edf' };
function motorLock(at) {
    const { conditions, result } = wizardSet(MOTOR_LOCK, at);
    const slots = emptySlots();
    conditions.forEach(({ index, role: _role, ...lc }) => { slots[index] = lc; });
    return { slots, stored: result, at, lines: linesOf(slots), override: at[3] };
}
const slotsWith = (slots, operation, { at }) => slots.flatMap((lc, i) => (lc.enabled && lc.operation === operation && !at.includes(i) ? [i] : []));

test('a throttle override behind the motor lock stays behind it, one before it stays before it', async () => {
    const lock = motorLock([4, 5, 6, 7]);
    for (const [slot, isBehind] of [[20, true], [2, false]]) {
        tab.open(slotsOf([THROTTLE(slot, -1)], motorLock(lock.at).slots), lock);
        const saved = await tab.save();
        assert.deepEqual(saved.errors, []);
        const [at] = slotsWith(saved.slots, 29, lock);
        assert.equal(at > lock.override, isBehind, `now in slot ${at}`);
        assert.deepEqual(wizardLines(saved.slots, lock), lock.lines);
        // also when the script gets longer, as long as there is room
        const longer = await tab.save('if (inav.rc[5].high) { inav.gvar[0] = 1; }\ninav.override.throttle = 1200;');
        assert.deepEqual(longer.errors, []);
        assert.equal(slotsWith(longer.slots, 29, lock)[0] > lock.override, isBehind);
    }
});

test('throttle overrides on both sides of the motor lock stay on their sides', async () => {
    const lock = motorLock([4, 5, 6, 7]);
    tab.open(slotsOf([THROTTLE(0, -1), RC7_HIGH(20), THROTTLE(21, 20)], lock.slots), lock);
    const { slots } = await tab.save();
    const [first, second] = slotsWith(slots, 29, lock);
    assert.ok(first < lock.override && second > lock.override, `${first}, ${second}`);
    // one of them gone: nobody knows which side the other one belongs to
    const refused = await tab.save('inav.override.throttle = 1500;');
    assert.deepEqual(refused.errors, ['javascriptWizardOrder: 7']);
    assert.deepEqual(refused.slots, slots);
});

// Found by a random run: LC 18 is written before LC 15 here, so their order does not tell which one is behind the lock
test('throttle overrides on both sides of the motor lock are refused when the script swaps them', async () => {
    const lock = motorLock([12, 13, 16, 17]);
    const before = slotsOf(['logic 0 1 -1 2 0 0 0 1500 0', 'logic 1 1 -1 13 4 0 4 0 0', 'logic 3 1 -1 56 0 5 0 0 0', 'logic 5 1 -1 7 0 1500 0 1500 0',
        'logic 7 1 -1 47 4 5 0 500 0', 'logic 8 1 0 13 4 7 4 7 0', 'logic 9 1 -1 1 0 1 2 2 0', 'logic 10 1 -1 12 0 0 0 0 0',
        'logic 11 1 1 53 0 1500 0 0 0', 'logic 15 1 9 29 0 1500 0 0 0', 'logic 18 1 10 29 0 1500 0 0 0', 'logic 19 1 -1 56 4 5 0 0 0'], lock.slots);
    tab.open(before, lock);
    const saved = await tab.save();
    assert.deepEqual(saved.errors, ['javascriptWizardOrder: 17']);
    assert.deepEqual(saved.slots, before);
});

test('without room before the motor lock the save is refused and the list unchanged', async () => {
    const lock = motorLock([3, 4, 5, 6]);
    const before = slotsOf([THROTTLE(0, -1)], lock.slots);
    tab.open(before, lock);
    const saved = await tab.save('if (inav.rc[5].high && inav.rc[6].high && inav.rc[8].high) { inav.override.throttle = 1200; }');
    assert.equal(saved.question, null);
    assert.deepEqual(saved.errors, ['javascriptWizardOrder: 6']);
    assert.deepEqual(saved.slots, before);
});

test('blank lines give way when an override needs their slots', async () => {
    const lock = motorLock([3, 4, 5, 6]);
    tab.open(slotsOf([RC7_HIGH(0), THROTTLE(1, 0)], lock.slots), lock);
    const saved = await tab.save('inav.gvar[0] = 1;\n\n\n\ninav.gvar[1] = 1;\n\n\n\ninav.override.throttle = 1200;');
    assert.deepEqual(saved.errors, []);
    assert.deepEqual(slotsWith(saved.slots, 29, lock), [2]);
});

test('a channel override behind the condition of the motor lock that reads the channel stays behind it', async () => {
    const lock = motorLock([4, 5, 6, 7]);
    const mast = lock.slots[4].operandAValue;
    tab.open(slotsOf([`logic 20 1 -1 38 0 ${mast} 0 2000 0`, 'logic 21 1 -1 38 0 15 0 2000 0'], lock.slots), lock);
    const { slots } = await tab.save();
    assert.ok(slotsWith(slots, 38, lock)[0] > 4);
    tab.open(slotsOf(['logic 21 1 -1 38 0 15 0 2000 0'], motorLock(lock.at).slots), lock);
    assert.deepEqual(slotsWith((await tab.save()).slots, 38, lock), [0], 'another channel may go anywhere');
});

test('a condition that reads the helper channel of the VTOL switch stays behind what writes it', async () => {
    const { conditions, ranges } = vtolSet({ channel: 7, helper: 16, controller: true }, [4, 5, 6, 7, 8]);
    const slots = emptySlots();
    conditions.forEach(({ index, ...lc }) => { slots[index] = lc; });
    tab.open(slotsOf(['logic 20 1 -1 2 1 16 0 1700 0'], slots), { modeRanges: ranges });
    assert.equal(tab.owners().size, 5);
    const saved = await tab.save();
    assert.deepEqual(saved.errors, []);
    assert.ok(slotsWith(saved.slots, 2, { at: [4, 5, 6, 7, 8] })[0] > 8);
});

test('conditions that read the helper channel on both sides of its owner stay on their sides', async () => {
    const { conditions, ranges } = vtolSet({ channel: 7, helper: 16, controller: true }, [4, 5, 6, 7, 8]);
    const slots = emptySlots();
    conditions.forEach(({ index, ...lc }) => { slots[index] = lc; });
    const [LOW, HIGH] = ['3 1 16 0 1300 0', '2 1 16 0 1700 0'];
    const sides = (list) => ['3', '2'].map(op => list.findIndex((lc, i) => lc.enabled && lc.operation === Number(op) && (i < 4 || i > 8)) > 8);
    tab.open(slotsOf([`logic 1 1 -1 ${LOW}`, `logic 20 1 -1 ${HIGH}`], slots), { modeRanges: ranges });
    const saved = await tab.save('if (inav.rc[16] > 1700) { inav.gvar[0] = 1; }\nif (inav.rc[16] < 1300) { inav.gvar[1] = 1; }');
    // 5, 6 and 8 write the channel. The later one is first in the script now; the order of reads is not the order of the slots
    assert.deepEqual([saved.errors, sides(saved.slots)], [['javascriptWizardOrder: 5, 6, 8'], [false, true]]);
    // a new read has no side
    tab.open(slotsOf([`logic 1 1 -1 ${LOW}`, `logic 20 1 -1 ${HIGH}`], slots), { modeRanges: ranges });
    const more = await tab.save('if (inav.rc[16] < 1300) { inav.gvar[1] = 1; }\nif (inav.rc[16] > 1700) { inav.gvar[0] = 1; }\nif (inav.rc[16] > 1500) { inav.gvar[2] = 1; }');
    assert.deepEqual([more.errors, more.slots.filter(lc => lc.enabled && lc.operation === 2 && lc.operandBValue === 1500).length], [[], 1]);
    // the same read on both sides: which is which is not in the script
    tab.open(slotsOf([`logic 1 1 -1 ${HIGH}`, `logic 20 1 -1 ${HIGH}`], slots), { modeRanges: ranges });
    assert.match((await tab.save()).errors[0], /^javascriptWizardOrder/);
    // one of them is written in another way (`x || 0` as `x`), so its side is not known either
    tab.open(slotsOf(['logic 1 1 -1 8 1 16 0 0 0', `logic 20 1 -1 ${HIGH}`], slots), { modeRanges: ranges });
    assert.deepEqual((await tab.save('if (inav.rc[16]) { inav.gvar[0] = 1; }\nif (inav.rc[16] > 1700) { inav.gvar[1] = 1; }')).errors, ['javascriptWizardOrder: 5']);
});

test('an override that the save deletes has no say in the order', async () => {
    const lock = motorLock([4, 5, 6, 7]);
    tab.open(slotsOf([THROTTLE(0, 60), THROTTLE(20, -1)], lock.slots), lock); // LC 60 is empty, so the first never runs
    const saved = await tab.save();
    assert.deepEqual(namedIn(saved.question), [0]);
    assert.ok(slotsWith(saved.slots, 29, lock)[0] > lock.override);
});

// Found by a random run: the script needs more slots than its conditions had, and the override ended up in slot 9
test('a script that grows does not carry its throttle override past the motor lock', async () => {
    const lock = motorLock([5, 6, 7, 8]);
    tab.open(slotsOf(['logic 0 1 -1 8 1 7 5 1 0', 'logic 1 1 0 49 0 200 0 300 0', 'logic 4 1 -1 29 4 0 0 0 0',
        'logic 14 1 -1 47 4 0 0 500 0', 'logic 16 1 -1 8 5 2 4 0 0', 'logic 17 1 -1 41 5 1 0 0 0', 'logic 18 1 -1 47 4 16 0 500 0'], lock.slots), lock);
    const saved = await tab.save();
    assert.deepEqual(saved.errors, []);
    assert.ok(slotsWith(saved.slots, 29, lock)[0] < lock.override);
});
