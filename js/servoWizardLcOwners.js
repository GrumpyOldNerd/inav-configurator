'use strict';

/*
 * Logic conditions that belong to the servo wizard (the Programming tab must not offer them):
 * the motor lock, the differential thrust, the triggers with fixed roles the Modes tab sets
 * (camber speed / thermal / neutral, butterfly), the wizard's helpers and the two that retract
 * the spoilers in failsafe. They come from the
 * configurator store of this FC (servoWizardBuilds[fc].result: lc, lcRoles, lcRules, written
 * on Apply, tabs/servoWizard.js) and count only while the FC still holds them: a role in a
 * role form (logicRoleMatches), every other one exactly as stored. A store older than the FC
 * (FC reset, slots reused by the user) thus never claims the user's conditions.
 *
 * The Programming tab shows them locked and labelled; the JavaScript Programming tab leaves
 * them out of the script and puts its own conditions only into the other slots
 * (remapLogicLines).
 */

import { logicRoleMatches, sameLogicCondition, isSpoilerCondition, lcLinks, DIFF_THRUST_OPS } from './servoWizardGenerator.js';
import { readPerFc } from './fcIdentity.js';
import { readVtolSwitch } from './vtolSwitch.js';
import { LOGIC_OPERATORS } from './logicConditionOperators.js';
import { writesOf, writtenOperand, directReads } from './transpiler/transpiler/decompile_order.js';
import { OPERAND_TYPE } from './transpiler/transpiler/inav_constants.js';

const STORE_BUILDS = 'servoWizardBuilds';
const LC_COUNT = 64; // MAX_LOGIC_CONDITIONS, src/main/programming/logic_condition.h:29

// { role: slot } -> { slot: role }
const roleBySlot = (slots) => Object.fromEntries(Object.entries(slots || {}).map(([role, i]) => [i, role]));

// Owner of the stored condition c while the FC still holds it, else null
function storedOwner(c, lcAt, roles, roleAt, ruleAt) {
    const role = roleAt[c.index];
    if (role) return logicRoleMatches(role, lcAt(c.index), roles) ? { kind: 'role', role } : null;
    if (!sameLogicCondition(lcAt(c.index), c)) return null;
    if (ruleAt[c.index]) return { kind: 'helper', role: ruleAt[c.index] };
    // NOT(butterfly) (operation 12 on the butterfly role) feeds the camber helpers
    if (c.operation === 12 && c.operandAType === 4 && roleAt[c.operandAValue] === 'butterfly') {
        return { kind: 'helper', role: 'notButterfly' };
    }
    if (isSpoilerCondition(c)) return { kind: 'spoilerFailsafe' };
    // the motor lock uses none of these operations
    return { kind: DIFF_THRUST_OPS.includes(c.operation) ? 'diffThrust' : 'motorLock' };
}

/*
 * RC failsafe (AUX channels hold their last value, rx.c:504-510): butterfly
 * off and camber neutral. The butterfly, camberSpeed and camberThermal roles have one
 * gate NOT(FLIGHT IS_FAILSAFE) as activator, operation 12 on operand type FLIGHT (2)
 * value 24; a false activator gives 0 (logic_condition.c:568-597), so the NOR role
 * camberMid turns true. Written by the wizard on Apply or by the Modes tab, it is known by
 * the roles' activator.
 * roleOnFc(name): the owned role condition on the FC, or null.
 */
function addFailsafeGates(owners, roleOnFc, lcAt) {
    for (const name of ['butterfly', 'camberSpeed', 'camberThermal']) {
        const r = roleOnFc(name);
        if (!r || !(r.activatorId >= 0) || owners.has(r.activatorId)) continue;
        const g = lcAt(r.activatorId);
        if (g && g.enabled && g.operation === 12 && g.operandAType === 2 && g.operandAValue === 24) {
            owners.set(r.activatorId, { kind: 'modes', role: 'failsafeGate' });
        }
    }
}

// A butterfly role that is AND(7) of two conditions (operand type 4) has a range in the
// middle: those two are the Modes tab's, the one testing GREATER_THAN (2) the low end
function addButterflyRange(owners, butterfly, lcAt) {
    if (!butterfly || butterfly.operation !== 7 || butterfly.operandAType !== 4 || butterfly.operandBType !== 4) return;
    for (const i of [butterfly.operandAValue, butterfly.operandBValue]) {
        const h = lcAt(i);
        if (!h || !h.enabled || owners.has(i)) continue;
        owners.set(i, { kind: 'modes', role: h.operation === 2 ? 'butterflyLow' : 'butterflyHigh' });
    }
}

/*
 * result: the stored wizard result; lcAt(index): that slot on the FC as { enabled, activatorId, operation,
 * operandAType, operandAValue, operandBType, operandBValue } or null.
 * Returns Map index -> { kind: 'role' | 'helper' | 'motorLock' | 'spoilerFailsafe' | 'diffThrust' | 'modes', role? } (role for
 * 'role', for a helper the role whose rules it carries, for 'modes' butterflyLow / High /
 * failsafeGate / vtolSwitch).
 * The Modes tab's own helpers come from the FC, not the store (as agreed with the radio
 * wizard): addFailsafeGates, addButterflyRange.
 */
function lcOwners(result, lcAt) {
    const owners = new Map();
    if (!result || !Array.isArray(result.lc)) return owners;
    const roles = result.lcRoles || {};
    const roleAt = roleBySlot(roles);
    const ruleAt = roleBySlot(result.lcRules);
    for (const c of result.lc) {
        const owner = c && Number.isInteger(c.index) ? storedOwner(c, lcAt, roles, roleAt, ruleAt) : null;
        if (owner) owners.set(c.index, owner);
    }
    const roleOnFc = (name) => (roles[name] !== undefined && owners.has(roles[name]) ? lcAt(roles[name]) : null);
    // read before the gates are added
    const butterfly = roleOnFc('butterfly');
    addFailsafeGates(owners, roleOnFc, lcAt);
    addButterflyRange(owners, butterfly, lcAt);
    return owners;
}

// Slot i of FC.LOGIC_CONDITIONS (js/fc.js) as a plain object, or null
function fcLogicConditionAt(FC) {
    const list = FC.LOGIC_CONDITIONS && FC.LOGIC_CONDITIONS.get ? FC.LOGIC_CONDITIONS.get() : [];
    return (i) => {
        const c = list[i];
        return c ? { enabled: c.getEnabled(), activatorId: c.getActivatorId(), operation: c.getOperation(), operandAType: c.getOperandAType(),
            operandAValue: c.getOperandAValue(), operandBType: c.getOperandBType(), operandBValue: c.getOperandBValue() } : null;
    };
}

// The owners for the connected FC (by its unique ID, js/fcIdentity.js; none without it), from
// the configurator store and FC.LOGIC_CONDITIONS (both passed in: js/store.js, js/fc.js), and
// those of the VTOL switch, known by what the FC holds (FC.MODE_RANGES)
function wizardLcOwners(store, FC) {
    const entry = readPerFc(store, STORE_BUILDS, FC);
    const at = fcLogicConditionAt(FC);
    const owners = lcOwners(entry && entry.result, at);
    const conditions = Array.from({ length: LC_COUNT }, (_, i) => at(i));
    if (!conditions.includes(null)) readVtolSwitch(conditions, FC.MODE_RANGES || [])?.slots.forEach((i) => owners.set(i, { kind: 'modes', role: 'vtolSwitch' }));
    return owners;
}

/*
 * Slots outside owned that are linked to an owned one: enabled ones whose activator or LC
 * operand (type 4) is an owned slot, and any slot an owned one has as activator or LC operand
 * (the script may move its own conditions into a slot it does not show). The
 * JavaScript Programming tab leaves the owned slots out of the script and moves the script's
 * conditions, so such a link breaks: a condition activated by an owned slot has no activator the
 * decompiler can show and would be deleted; an owned slot's activator or operand would point at
 * whatever the script puts into the moved slot. Returns the sorted slots outside owned.
 */
function wizardLinkedSlots(lcAt, owned, total = LC_COUNT) {
    const out = new Set();
    for (let i = 0; i < total; i++) {
        const c = lcAt(i);
        if (!c || !c.enabled) continue;
        if (owned.has(i)) {
            lcLinks(c).forEach((j) => { if (!owned.has(j) && j < total) out.add(j); });
        } else if (lcLinks(c).some((j) => owned.has(j))) {
            out.add(i);
        }
    }
    return [...out].sort((a, b) => a - b);
}

/*
 * The slots to write when the JavaScript Programming tab saves around owned slots. MSP writes
 * by position (MSPHelper.sendLogicConditions), so every slot up to the last used one is given:
 * the script's condition (conditionMap: slot -> condition) where it has one and the slot is
 * not owned, otherwise the slot as it was (before[slot]), or empty() when there was none.
 */
function placeAroundOwners(conditionMap, owned, before, empty) {
    const last = Math.max(-1, ...conditionMap.keys(), ...owned);
    const out = [];
    for (let i = 0; i <= last; i++) {
        out.push(conditionMap.has(i) && !owned.has(i) ? conditionMap.get(i) : (before[i] || empty()));
    }
    return out;
}

// What a condition writes and reads itself, as the keys of decompile_order.js, but per RC channel
// ('rc<n>', 'rc*' for a channel that is not a constant)
function accessOf(c) {
    const written = writtenOperand(c.operation, { type: c.operandAType, value: c.operandAValue });
    const isRc = written?.type === OPERAND_TYPE.RC_CHANNEL;
    const reads = new Set();
    const [hasA, hasB] = LOGIC_OPERATORS[c.operation]?.hasOperand ?? [true, true];
    const used = { ...c, operandAType: hasA ? c.operandAType : OPERAND_TYPE.VALUE, operandBType: hasB ? c.operandBType : OPERAND_TYPE.VALUE };
    directReads(used).forEach((key) => { if (key !== 'rc') reads.add(key); });
    if (used.operandAType === OPERAND_TYPE.RC_CHANNEL) reads.add(`rc${c.operandAValue}`);
    if (used.operandBType === OPERAND_TYPE.RC_CHANNEL) reads.add(`rc${c.operandBValue}`);
    return { writes: isRc ? new Set([`rc${written.value ?? '*'}`]) : writesOf(c), reads };
}

// The condition itself, without the slots it refers to: those change with every save
const contentOf = (c) => [c.operation, c.operandAType, c.operandAType === OPERAND_TYPE.LC ? '' : c.operandAValue,
    c.operandBType, c.operandBType === OPERAND_TYPE.LC ? '' : c.operandBValue].join(' ');

const hasKey = (keys, key) => keys.has(key) || (key.startsWith('rc') && (keys.has('rc*') || (key === 'rc*' && [...keys].some((k) => k.startsWith('rc')))));

/*
 * The conditions run in slot order, and the last override of a value wins. So each condition of the
 * script that writes what an owned one writes or reads, or reads what an owned one writes, has to
 * stay before or behind it, as the user's conditions on the FC are. lines: transpiler output before
 * remapLogicLines; before: [{ index, ...condition }], the user's conditions on the FC that the script
 * replaces. Where those lie on both sides: the script's writes take their places in order, which
 * takes the same number of them and a script that keeps their order (not isReordered); a read, whose
 * order the script does not keep, takes the side of the same reads on the FC. New ones without a
 * counterpart on the FC may go anywhere.
 * Returns Map script slot -> { after, before, own, owned }: between which owned slots it has to lie,
 * and the user's and owned slots this comes from. Throws orderError() if the sides are not clear.
 */
function sidesOfOwners(lines, before, owned, lcAt, isReordered = false) {
    const script = lines.filter((l) => l.startsWith('logic ')).map((l) => {
        const [index, enabled, activatorId, operation, operandAType, operandAValue, operandBType, operandBValue] = l.split(' ').slice(1).map(Number);
        return { index, enabled, activatorId, operation, operandAType, operandAValue, operandBType, operandBValue };
    }).filter((c) => c.enabled).sort((a, b) => a.index - b.index);
    const withAccess = (list) => list.map((c) => ({ index: c.index, content: contentOf(c), ...accessOf(c) }));
    const [now, then] = [withAccess(script), withAccess(before.filter((c) => c.enabled))];
    const sides = new Map();
    const bind = (index, isBefore, w, own) => {
        const s = sides.get(index) ?? { after: -1, before: Infinity, own: new Set(), owned: new Set() };
        if (isBefore) s.before = Math.min(s.before, w);
        else s.after = Math.max(s.after, w);
        own.forEach((i) => s.own.add(i));
        s.owned.add(w);
        sides.set(index, s);
    };
    for (const w of owned) {
        const c = lcAt(w);
        if (!c?.enabled) continue;
        const { writes, reads } = accessOf(c);
        for (const key of writes) {
            const [old, current] = [then, now].map((list) => list.filter((x) => hasKey(x.reads, key)));
            const isMixed = old.some((x) => x.index < w) && old.some((x) => x.index > w);
            const isAllThere = old.every((x) => current.some((y) => y.content === x.content));
            for (const x of current) {
                const same = isMixed ? old.filter((y) => y.content === x.content) : old;
                if (!same.length && isAllThere) continue;
                const own = (same.length ? same : old).map((y) => y.index);
                if (own.some((i) => i < w) && own.some((i) => i > w)) throw orderError(own, [w]);
                bind(x.index, own[0] < w, w, own);
            }
        }
        for (const key of new Set([...writes, ...reads])) {
            const isRival = (x) => hasKey(x.writes, key);
            const old = then.filter(isRival).map((x) => x.index);
            const current = now.filter(isRival).map((x) => x.index);
            const early = old.filter((i) => i < w).length;
            const isMixed = early > 0 && early < old.length;
            if (isMixed && current.length > 0 && (isReordered || current.length !== old.length)) throw orderError(old, [w]);
            if (old.length) current.forEach((index, k) => bind(index, isMixed ? k < early : early > 0, w, old));
        }
    }
    return sides;
}

// own, owned: the slots that cannot keep their order
const orderError = (own, owned) => Object.assign(new Error('ORDER'), { own: [...new Set(own)].sort((a, b) => a - b), owned: [...new Set(owned)].sort((a, b) => a - b) });

/*
 * Transpiler output ("logic <slot> <enabled> <activator> <op> <aType> <aValue> <bType>
 * <bValue> <flags>", slots from 0) moved to the slots that are not reserved, in order:
 * slot, activator and operands of type LC (4) follow. Other lines stay.
 * sides: from sidesOfOwners(). Where they leave too little room, the disabled lines go that only
 * stand for blank lines of the script.
 * Returns { lines, map (old slot -> new slot) }; throws when the free slots do not suffice.
 */
function remapLogicLines(lines, reserved, total = LC_COUNT, sides = new Map()) {
    const used = [];
    lines.forEach((l) => {
        if (!l.startsWith('logic ')) return;
        const slot = Number.parseInt(l.split(' ')[1], 10);
        if (!used.includes(slot)) used.push(slot);
    });
    used.sort((a, b) => a - b);
    const free = [];
    for (let i = 0; i < total && free.length < used.length; i++) if (!reserved.has(i)) free.push(i);
    if (free.length < used.length) throw new Error(`NO_FREE_SLOTS ${used.length} ${free.length}`);
    const map = sides.size ? placeBetween(used, reserved, total, sides) : new Map(used.map((s, k) => [s, free[k]]));
    if (!map) {
        const enabled = lines.filter((l) => !l.startsWith('logic ') || l.split(' ')[2] !== '0');
        if (enabled.length < lines.length) return remapLogicLines(enabled, reserved, total, sides);
        const all = [...sides.values()];
        throw orderError(all.flatMap((s) => [...s.own]), all.flatMap((s) => [...s.owned]));
    }
    const out = lines.map((l) => {
        if (!l.startsWith('logic ')) return l;
        const p = l.split(' ');
        p[1] = String(map.get(Number.parseInt(p[1], 10)));
        const act = Number.parseInt(p[3], 10);
        if (act >= 0 && map.has(act)) p[3] = String(map.get(act));
        for (const [t, v] of [[5, 6], [7, 8]]) {
            if (Number.parseInt(p[t], 10) === 4 && map.has(Number.parseInt(p[v], 10))) p[v] = String(map.get(Number.parseInt(p[v], 10)));
        }
        return p.join(' ');
    });
    return { lines: out, map };
}

// The lowest free slots in order that keep every side, as a map like in remapLogicLines, or null
function placeBetween(used, reserved, total, sides) {
    const map = new Map();
    let slot = -1;
    for (const s of used) {
        const { after, before } = sides.get(s) ?? { after: -1, before: Infinity };
        slot = Math.max(slot, after) + 1;
        while (reserved.has(slot)) slot++;
        if (slot >= Math.min(before, total)) return null;
        map.set(s, slot);
    }
    return map;
}

// Hand the owners to a logic conditions collection (js/logicConditionsCollection.js) with
// labels and the line of free slots; used by the Programming tab and the Mixer tab's overlay
// i18n key of an owner's label, after 'logicWizardOwner_'
function ownerLabelKey(o) {
    if (['motorLock', 'spoilerFailsafe', 'diffThrust'].includes(o.kind)) return o.kind;
    if (o.kind === 'modes') return `modes_${o.role}`;
    return o.kind === 'helper' && o.role !== 'notButterfly' ? `${o.role}Helper` : o.role;
}

function applyWizardLcOwners(collection, store, FC, i18n) {
    const owners = wizardLcOwners(store, FC);
    const labels = new Map([...owners].map(([i, o]) => [i, i18n.getMessage('logicWizardOwner_' + ownerLabelKey(o))]));
    collection.setOwners(labels, (free, count, owned) => i18n.getMessage('logicFreeSlots', [free, count, owned]));
}

export { LC_COUNT, lcOwners, wizardLcOwners, fcLogicConditionAt, wizardLinkedSlots, placeAroundOwners,
    sidesOfOwners, remapLogicLines, applyWizardLcOwners };
