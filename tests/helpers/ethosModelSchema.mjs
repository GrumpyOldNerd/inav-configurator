// The part of FrSky's Ethos model schema that the wizard's Ethos model sets (its name and free mixes), and a small
// JSON Schema validator for it. Trimmed from
// https://raw.githubusercontent.com/FrSkyRC/ethos-tools/main/model-schema/ethos-model.schema.json (Ethos 26.2):
// properties name and mixes of the model, $defs Mix (its 'free' branch only; the other mix kinds have their own
// required keys), FreeMixAction (the branches weight, differential, offset, slow), SourceRef (without the member names
// of the named categories such as system or special), Condition, OptionalValue, Value, MultiRate as published;
// descriptions left out.

export const ETHOS_MODEL_SCHEMA_PART = Object.freeze({
    type: 'object',
    properties: {
        name: { type: 'string', maxLength: 15 },
        mixes: { type: 'array', items: { $ref: '#/$defs/Mix' } },
    },
    additionalProperties: false,
    $defs: {
        Mix: {
            type: 'object',
            properties: {
                name: { type: 'string', maxLength: 15 },
                activeFlightModes: { type: 'array', items: { type: 'integer', minimum: 0 } },
                activeCondition: { $ref: '#/$defs/Condition' },
                key: {
                    type: 'string',
                    enum: ['ailerons', 'elevators', 'rudders', 'ail_to_flaps', 'heli_ailerons', 'heli_elevators', 'heli_rudders', 'multi_aileron',
                        'multi_elevator', 'multi_rudder', 'flaps', 'heli_pitch', 'bank', 'airbrake', 'butterfly', 'camber', 'flaps_to_ele',
                        'ele_to_camber', 'heli_gyro', 'pitch_to_rud', 'snaproll', 'ail_to_rud', 'rud_to_ail', 'rud_to_ele', 'thr_to_ele',
                        'thr_to_rud', 'free', 'throttle', 'test', 'offset', 'sequencer', 'steering', 'steering_brake', 'brake'],
                },
            },
            required: ['activeCondition', 'activeFlightModes', 'key', 'name'],
            allOf: [{
                if: { properties: { key: { const: 'free' } }, required: ['key'] },
                then: {
                    properties: {
                        channels: {
                            type: 'array',
                            items: {
                                type: 'object',
                                properties: { index: { type: ['integer', 'null'], minimum: 1 }, invert: { type: 'boolean' } },
                                required: ['index', 'invert'],
                                additionalProperties: false,
                            },
                        },
                        input: { $ref: '#/$defs/OptionalValue' },
                        operation: { type: 'integer', minimum: 0, maximum: 3 },
                        actions: { type: 'array', items: { $ref: '#/$defs/FreeMixAction' } },
                    },
                    required: ['actions', 'channels', 'input', 'operation'],
                },
            }],
            unevaluatedProperties: false,
        },
        FreeMixAction: {
            type: 'object',
            properties: {
                activeCondition: { $ref: '#/$defs/Condition' },
                key: { type: 'string', enum: ['curve', 'weight', 'differential', 'offset', 'slow', 'trim'] },
            },
            required: ['activeCondition', 'key'],
            allOf: [
                { if: { properties: { key: { const: 'weight' } }, required: ['key'] }, then: { properties: { weight: { $ref: '#/$defs/MultiRate' } }, required: ['weight'] } },
                { if: { properties: { key: { const: 'differential' } }, required: ['key'] }, then: { properties: { differential: { $ref: '#/$defs/Value' } }, required: ['differential'] } },
                {
                    if: { properties: { key: { const: 'offset' } }, required: ['key'] },
                    then: { properties: { offsetActive: { $ref: '#/$defs/Value' }, offsetInactive: { $ref: '#/$defs/Value' } }, required: ['offsetActive', 'offsetInactive'] },
                },
                {
                    if: { properties: { key: { const: 'slow' } }, required: ['key'] },
                    then: { properties: { slowUp: { $ref: '#/$defs/Value' }, slowDown: { $ref: '#/$defs/Value' } }, required: ['slowDown', 'slowUp'] },
                },
            ],
            unevaluatedProperties: false,
        },
        Condition: { oneOf: [{ type: 'null' }, { $ref: '#/$defs/SourceRef' }] },
        SourceRef: {
            type: 'object',
            properties: {
                category: {
                    type: 'string',
                    enum: ['always_on', 'direction', 'whole_flight_data', 'all_timers', 'whole_telemetry', 'analog', 'switch', 'switch_position',
                        'six_pos_switch', 'function_switch', 'logic_switch', 'trim', 'trim_position', 'channel', 'var', 'gyro', 'gyro_switch', 'trainer',
                        'timer', 'telemetry_sensor', 'telemetry_sensor_alive', 'flight_mode', 'flight', 'system', 'system_event', 'special', 'lua'],
                },
                member: { type: ['integer', 'string'] },
                options: { type: 'integer', minimum: 1 },
            },
            required: ['category', 'member'],
            additionalProperties: false,
        },
        OptionalValue: { oneOf: [{ type: 'null' }, { type: 'number' }, { $ref: '#/$defs/SourceRef' }] },
        Value: { oneOf: [{ type: 'number' }, { $ref: '#/$defs/SourceRef' }] },
        MultiRate: {
            type: 'object',
            properties: {
                defaultValue: { $ref: '#/$defs/Value' },
                rates: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: { condition: { $ref: '#/$defs/Condition' }, value: { $ref: '#/$defs/Value' } },
                        required: ['condition', 'value'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['defaultValue', 'rates'],
            additionalProperties: false,
        },
    },
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function typeOk(type, value) {
    switch (type) {
    case 'null': return value === null;
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return Number.isInteger(value);
    case 'array': return Array.isArray(value);
    case 'object': return isObject(value);
    default: throw new Error(`type ${type} not handled`);
    }
}

const HANDLED = new Set(['type', 'properties', 'required', 'additionalProperties', 'unevaluatedProperties', 'items', 'enum', 'const', 'minimum',
    'maximum', 'maxLength', '$ref', 'oneOf', 'allOf', 'if', 'then', '$defs', 'description']);

// Errors of value against schema (draft 2020-12 for the keywords above; any other keyword throws, so nothing is skipped
// unnoticed): [] = valid. Returns { errors, evaluated } internally; validateSchema() returns the errors.
function check(schema, value, path, root) {
    const errors = [];
    const evaluated = new Set();
    Object.keys(schema).forEach((k) => { if (!HANDLED.has(k)) throw new Error(`keyword ${k} not handled`); });
    if (schema.$ref) {
        const name = schema.$ref.replace('#/$defs/', '');
        if (!root.$defs[name]) throw new Error(`no $defs ${name}`);
        const r = check(root.$defs[name], value, path, root);
        errors.push(...r.errors);
        r.evaluated.forEach((k) => evaluated.add(k));
    }
    if (schema.type !== undefined) {
        const types = [].concat(schema.type);
        if (!types.some((t) => typeOk(t, value))) {
            errors.push(`${path}: not ${types.join(' or ')}`);
            return { errors, evaluated };
        }
    }
    if (schema.const !== undefined && value !== schema.const) errors.push(`${path}: not ${JSON.stringify(schema.const)}`);
    if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: ${JSON.stringify(value)} not in enum`);
    if (typeof value === 'number') {
        if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: below ${schema.minimum}`);
        if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: above ${schema.maximum}`);
    }
    if (typeof value === 'string' && schema.maxLength !== undefined && [...value].length > schema.maxLength) errors.push(`${path}: longer than ${schema.maxLength}`);
    if (Array.isArray(value) && schema.items) {
        value.forEach((item, i) => errors.push(...check(schema.items, item, `${path}[${i}]`, root).errors));
    }
    if (isObject(value)) {
        (schema.required || []).forEach((k) => { if (!Object.hasOwn(value, k)) errors.push(`${path}: ${k} missing`); });
        Object.entries(schema.properties || {}).forEach(([k, sub]) => {
            evaluated.add(k);
            if (Object.hasOwn(value, k)) errors.push(...check(sub, value[k], `${path}.${k}`, root).errors);
        });
        if (schema.additionalProperties === false) {
            Object.keys(value).filter((k) => !Object.hasOwn(schema.properties || {}, k)).forEach((k) => errors.push(`${path}: ${k} not allowed`));
        }
    }
    (schema.allOf || []).forEach((sub) => {
        const r = check(sub, value, path, root);
        errors.push(...r.errors);
        r.evaluated.forEach((k) => evaluated.add(k));
    });
    if (schema.if) {
        const cond = check(schema.if, value, path, root);
        if (cond.errors.length === 0) {
            cond.evaluated.forEach((k) => evaluated.add(k));
            if (schema.then) {
                const r = check(schema.then, value, path, root);
                errors.push(...r.errors);
                r.evaluated.forEach((k) => evaluated.add(k));
            }
        }
    }
    if (schema.oneOf) {
        const results = schema.oneOf.map((sub) => check(sub, value, path, root));
        const passing = results.filter((r) => r.errors.length === 0);
        if (passing.length !== 1) errors.push(`${path}: matches ${passing.length} of oneOf`);
        else passing[0].evaluated.forEach((k) => evaluated.add(k));
    }
    if (schema.unevaluatedProperties === false && isObject(value)) {
        Object.keys(value).filter((k) => !evaluated.has(k)).forEach((k) => errors.push(`${path}: ${k} not evaluated`));
    }
    return { errors, evaluated };
}

export function validateSchema(schema, value, root = schema) {
    return check(schema, value, '$', root).errors;
}
