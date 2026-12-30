/**
 * Saving in the JavaScript Programming tab replaces every logic condition with the compiled code.
 * The decompiler must report each one that the code it writes does not contain.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Transpiler } from '../../js/transpiler/transpiler/index.js';
import { Decompiler } from '../../js/transpiler/transpiler/decompiler.js';
import examples from '../../js/transpiler/examples/index.js';
import { toLcs } from './lc_cycle.mjs';

const decompile = (commands) => new Decompiler().decompile(toLcs(commands));
const lost = (commands) => decompile(commands).lostLcs.map(lc => lc.index);
const compile = (code) => new Transpiler().transpile(code);

const RC5_HIGH = 'logic 0 1 -1 6 1 5 0 0 0';
const GVAR0_ABOVE_1 = 'logic 0 1 -1 2 5 0 0 1 0';
const GVAR0_BELOW_1 = 'logic 1 1 -1 3 5 0 0 1 0';

// 200 stands for an operation of a later firmware
for (const operation of [57, 61, 62, 63, 200]) {
    test(`operation ${operation} is reported, with or without an activator`, () => {
        assert.deepEqual(lost([RC5_HIGH, `logic 1 1 0 ${operation} 0 0 0 0 0`]), [1]);
        assert.deepEqual(lost([`logic 0 1 -1 ${operation} 0 0 0 0 0`]), [0]);
    });
}

test('a logic condition read only by an unknown operation is reported with it', () => {
    assert.deepEqual(lost([GVAR0_ABOVE_1, 'logic 1 1 -1 200 4 0 0 0 0']), [0, 1]);
});

test('what an unknown operation gates does not compile to something that always runs', () => {
    const { code, lostLcs } = decompile(['logic 0 1 -1 200 0 0 0 0 0', 'logic 1 1 0 25 0 3 0 0 0']);
    assert.deepEqual(lostLcs.map(lc => lc.index), [0]);
    assert.equal(compile(code).success, false, code);
});

test('a logic condition the code has only in a comment is reported', () => {
    const commands = [GVAR0_ABOVE_1, 'logic 1 1 -1 6 1 5 0 0 0', 'logic 2 1 1 47 4 0 0 100 0'];
    const { code, lostLcs } = decompile(commands);
    assert.match(code, /\/\* LC 2: edge\(/);
    assert.doesNotMatch(compile(code).commands.join('\n'), /^logic \d+ 1 -?\d+ 47 /m);
    assert.deepEqual(lostLcs.map(lc => lc.index), [0, 2]);
});

test('an else with nothing in it is reported, because the compiler drops it', () => {
    const commands = [GVAR0_ABOVE_1, 'logic 1 1 0 25 0 3 0 0 0', 'logic 2 1 -1 12 4 0 0 0 0'];
    assert.deepEqual(compile(decompile(commands).code).commands, commands.slice(0, 2));
    assert.deepEqual(lost(commands), [2]);
});

test('logic conditions that activate each other do not stop the decompiler', () => {
    assert.deepEqual(lost(['logic 0 1 2 2 5 3 5 3 0', 'logic 1 1 0 3 5 2 4 0 0', 'logic 2 1 0 47 4 1 0 700 0',
        'logic 3 1 -1 8 4 1 5 0 0']), []);
});

test('an unread value and timer are reported', () => {
    assert.deepEqual(lost([RC5_HIGH, 'logic 1 1 0 14 5 0 0 1 0']), [1]);
    assert.deepEqual(lost(['logic 0 1 -1 49 0 100 0 200 0']), [0]);
});

test('an operand that the operation ignores does not count as reading a logic condition', () => {
    assert.deepEqual(lost([GVAR0_ABOVE_1, 'logic 1 1 -1 22 4 0 0 0 0']), [0]);
});

test('a sticky that nothing in the program reads is kept', () => {
    const commands = [GVAR0_ABOVE_1, GVAR0_BELOW_1, 'logic 2 1 -1 13 4 0 4 1 0'];
    assert.deepEqual(compile(decompile(commands).code).commands, commands);
    assert.deepEqual(lost(commands), []);
});

test('inlined and unread conditions are not reported', () => {
    assert.deepEqual(lost([
        GVAR0_ABOVE_1, GVAR0_BELOW_1,
        'logic 2 1 -1 8 4 0 4 1 0', // read by LC 3's activator only
        'logic 3 1 2 25 0 3 0 0 0',
        'logic 4 1 -1 6 1 5 0 0 0', // read by nothing
    ]), []);
    assert.deepEqual(lost(['logic 0 0 -1 0 0 0 0 0 0']), []);
});

test('an else in an if and an if moved behind a write are not reported', () => {
    assert.deepEqual(lost([RC5_HIGH, 'logic 1 1 0 2 5 0 0 1 0', 'logic 2 1 1 25 0 3 0 0 0', 'logic 3 1 0 12 4 1 0 0 0',
        'logic 4 1 3 25 0 1 0 0 0']), []);
    assert.deepEqual(lost([GVAR0_ABOVE_1, 'logic 1 1 -1 18 0 1 0 5 0', 'logic 2 1 0 18 0 2 5 1 0']), []);
});

test('an unknown operation that nothing reads does not keep the rest from compiling', () => {
    for (const activator of [-1, 9]) {
        const commands = [RC5_HIGH, `logic 1 1 ${activator} 200 0 0 0 0 0`];
        assert.deepEqual(compile(decompile(commands).code).commands, [RC5_HIGH]);
    }
});

test('being read does not keep an action whose if is not written', () => {
    assert.ok(lost([RC5_HIGH, 'logic 1 1 0 2 5 0 0 1 0', 'logic 2 1 1 25 0 3 0 0 0', 'logic 3 1 0 47 4 1 0 100 0',
        'logic 4 1 -1 1 4 2 0 1 0']).includes(2));
});

test('a timer that is written only in a comment is not read as a variable', () => {
    const { code, lostLcs } = decompile([RC5_HIGH, 'logic 1 1 0 49 0 100 0 200 0', 'logic 2 1 -1 3 4 1 0 1 0',
        'logic 3 1 2 29 0 1000 0 0 0']);
    assert.deepEqual(lostLcs.map(lc => lc.index), [1]);
    assert.equal(compile(code).success, false, code);
});

// The value of each depends on itself, so there is no expression for it
test('an edge in a cycle of activators and operands does not stop the decompiler', () => {
    for (const operation of [47, 48]) {
        const { code } = decompile(['logic 0 1 1 3 4 1 0 1 0', `logic 1 1 0 ${operation} 4 0 0 500 0`,
            'logic 2 1 -1 3 4 1 0 1 0', 'logic 3 1 2 29 0 1000 0 0 0']);
        assert.equal(compile(code).success, false, code);
        // two that read each other directly
        const pair = decompile([`logic 0 1 -1 ${operation} 4 1 0 500 0`, `logic 1 1 -1 ${operation} 4 0 0 500 0`,
            'logic 2 1 -1 3 4 1 0 1 0', 'logic 3 1 2 29 0 1000 0 0 0']);
        assert.equal(compile(pair.code).success, false, pair.code);
    }
});

// The compiler removes an if whose condition is never true, with everything in it
test('what is in an if that is never true is reported', () => {
    const never = 'logic 0 1 -1 1 0 5 0 6 0'; // 5 === 6
    const throttle = 'logic 1 1 0 29 0 1500 0 0 0';
    assert.deepEqual(compile(decompile([never, throttle]).code).commands, []);
    assert.deepEqual(lost([never]), [0]);
    assert.deepEqual(lost([never, throttle]), [0, 1]);
    assert.deepEqual(lost(['logic 0 1 -1 1 0 5 0 5 0', throttle]), []);
    // its else always runs, and is kept with the condition it reads
    assert.deepEqual(lost([never, throttle, 'logic 2 1 -1 12 4 0 0 0 0', 'logic 3 1 2 25 0 3 0 0 0']), [1]);
});

// The compiler gives a var the highest gvar that the code does not use by number
test('a variable keeps its gvar when only a lost logic condition used a higher one', () => {
    const variables = { let_variables: {}, var_variables: { speed: { gvar: 6 } }, latch_variables: {} };
    const write = 'logic 0 1 -1 18 0 6 0 5 0';
    const { code, lostLcs } = new Decompiler().decompile(toLcs([write, 'logic 1 1 -1 57 5 7 0 0 0']), variables);
    assert.deepEqual(lostLcs.map(lc => lc.index), [1]);
    assert.deepEqual(compile(code).commands, [write]);
    // nor when the higher one is only in an operand that the operation ignores: True, with gvar 7 left in it
    const ignored = new Decompiler().decompile(toLcs([write, 'logic 1 1 -1 0 5 7 0 0 0']), variables);
    assert.ok(compile(ignored.code).commands.includes(write), ignored.code);
});

// The firmware never runs these: a disabled or missing activator is always 0, and a cycle stays 0
for (const [name, gate] of [
    ['disabled', ['logic 1 0 -1 6 1 6 0 0 0', 'logic 2 1 1 29 0 1000 0 0 0']],
    ['missing', ['logic 2 1 1 29 0 1000 0 0 0']],
    ['cyclic', ['logic 1 1 2 6 1 6 0 0 0', 'logic 2 1 1 29 0 1000 0 0 0']],
]) {
    test(`what a ${name} activator gates is reported, not written without it`, () => {
        const { code, lostLcs } = decompile([RC5_HIGH, ...gate]);
        assert.deepEqual(compile(code).commands, [RC5_HIGH]);
        assert.deepEqual(lostLcs.map(lc => lc.index), gate.map(command => Number(command.split(' ')[1])));
    });
}

// An action's result has no JavaScript name, so what it gates cannot be written with its gate
test('what an action gates is reported, not written without it', () => {
    const action = 'logic 1 1 0 25 0 3 0 0 0';
    const gated = [
        ['logic 2 1 1 29 0 1000 0 0 0'],
        ['logic 2 1 1 6 1 6 0 0 0', 'logic 3 1 2 29 0 1000 0 0 0'],
    ];
    for (const rows of gated) {
        const { code, lostLcs } = decompile([RC5_HIGH, action, ...rows]);
        assert.deepEqual(compile(code).commands, [RC5_HIGH, action]);
        assert.deepEqual(lostLcs.map(lc => lc.index), rows.map((_, i) => i + 2));
    }
    assert.deepEqual(lost(['logic 0 1 -1 25 0 3 0 0 0', 'logic 1 1 0 29 0 1000 0 0 0']), [1]);
});

// With bit 0 of the flags an LC that was true once keeps its value. JavaScript cannot write it.
test('a logic condition with the latch flag is reported, and what it gates or feeds does not compile', () => {
    const latched = 'logic 0 1 -1 6 1 5 0 0 1';
    const action = 'logic 1 1 -1 29 0 1000 0 0 1';
    assert.deepEqual(lost([latched, action]), [0, 1]);
    assert.deepEqual(compile(decompile([latched, action]).code).commands, []);
    for (const rows of [
        [latched, 'logic 1 1 0 29 0 1000 0 0 0'],
        [latched, 'logic 1 1 -1 12 4 0 0 0 0', 'logic 2 1 1 29 0 1000 0 0 0'],
        [action, 'logic 2 1 1 25 0 3 0 0 0'],
        [GVAR0_ABOVE_1, GVAR0_BELOW_1, 'logic 2 1 -1 13 4 0 4 1 1', 'logic 3 1 2 29 0 1000 0 0 0'],
    ]) {
        const { code, lostLcs } = decompile(rows);
        const flagged = toLcs(rows).filter(lc => lc.flags).map(lc => lc.index);
        assert.ok(flagged.every(index => lostLcs.some(lc => lc.index === index)));
        assert.equal(compile(code).success, false, code);
    }
});

test('the flags of approxEqual and flags without the latch bit are not reported', () => {
    const approx = ['logic 0 1 -1 51 5 0 0 500 5', 'logic 1 1 0 25 0 3 0 0 0'];
    // written without them, which a warning of its own says (approx_equal.test.cjs)
    assert.deepEqual(compile(decompile(approx).code).commands, [approx[0].replace(/5$/, '0'), approx[1]]);
    assert.ok(decompile(approx).warnings.some(w => w.includes('flags 5')));
    assert.deepEqual(lost(approx), []);
    assert.deepEqual(lost(['logic 0 1 -1 6 1 5 0 0 2', 'logic 1 1 0 25 0 3 0 0 0']), []);
});

test('a sticky with a missing activator is not read as a variable', () => {
    const { code, lostLcs } = decompile([GVAR0_ABOVE_1, GVAR0_BELOW_1, 'logic 2 1 9 13 4 0 4 1 0',
        'logic 3 1 -1 3 4 2 0 1 0', 'logic 4 1 3 29 0 1000 0 0 0']);
    assert.deepEqual(lostLcs.map(lc => lc.index), [0, 1, 2]);
    assert.equal(compile(code).success, false, code);
});

test('Set IO Port is reported, with an else that has nothing else in it', () => {
    const commands = [GVAR0_ABOVE_1, 'logic 1 1 0 25 0 3 0 0 0', 'logic 2 1 -1 12 4 0 0 0 0', 'logic 3 1 2 21 0 1 0 1 0'];
    assert.deepEqual(compile(decompile(commands).code).commands, commands.slice(0, 2));
    assert.deepEqual(lost(commands), [2, 3]);
});

test('a disabled logic condition is reported, an empty slot is not', () => {
    const slots = ['logic 1 0 -1 6 1 6 0 0 0', 'logic 2 0 -1 0 0 0 0 0 0', 'logic 3 0 0 0 0 0 0 0 0'];
    assert.deepEqual(lost([RC5_HIGH, ...slots]), [1, 3]);
    assert.deepEqual(lost(slots), [1, 3]);
});

for (const [id, example] of Object.entries(examples)) {
    test(`nothing of the ${id} example is reported`, () => {
        assert.deepEqual(lost(compile(example.code).commands), []);
    });
}

// The value of each depends on itself, so there is no expression for it
test('an edge in a cycle of activators and operands does not stop the decompiler', () => {
    for (const operation of [47, 48]) {
        const { code } = decompile(['logic 0 1 1 3 4 1 0 1 0', `logic 1 1 0 ${operation} 4 0 0 500 0`,
            'logic 2 1 -1 3 4 1 0 1 0', 'logic 3 1 2 29 0 1000 0 0 0']);
        assert.equal(compile(code).success, false, code);
        // two that read each other directly
        const pair = decompile([`logic 0 1 -1 ${operation} 4 1 0 500 0`, `logic 1 1 -1 ${operation} 4 0 0 500 0`,
            'logic 2 1 -1 3 4 1 0 1 0', 'logic 3 1 2 29 0 1000 0 0 0']);
        assert.equal(compile(pair.code).success, false, pair.code);
    }
});

// The compiler removes an if whose condition is never true, with everything in it
test('what is in an if that is never true is reported', () => {
    const never = 'logic 0 1 -1 1 0 5 0 6 0'; // 5 === 6
    const throttle = 'logic 1 1 0 29 0 1500 0 0 0';
    assert.deepEqual(compile(decompile([never, throttle]).code).commands, []);
    assert.deepEqual(lost([never]), [0]);
    assert.deepEqual(lost([never, throttle]), [0, 1]);
    assert.deepEqual(lost(['logic 0 1 -1 1 0 5 0 5 0', throttle]), []);
    // its else always runs, and is kept with the condition it reads
    assert.deepEqual(lost([never, throttle, 'logic 2 1 -1 12 4 0 0 0 0', 'logic 3 1 2 25 0 3 0 0 0']), [1]);
});

test('a condition that reads itself does not stop the decompiler', () => {
    assert.deepEqual(lost(['logic 0 1 1 12 4 0 0 0 0']), [0]);
    assert.deepEqual(lost([RC5_HIGH, 'logic 2 1 1 7 4 3 4 0 0', 'logic 3 1 1 7 4 2 4 0 0']), [0, 2, 3]);
});
