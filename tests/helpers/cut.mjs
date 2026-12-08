import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

// Function of a page, cut out of its source: the modules need the whole application
export function cut(source, start, env, end = '\n}') {
    const from = source.indexOf(start);
    assert.ok(from >= 0, start);
    const name = start.match(/(?:function|const) (\w+)/)[1];
    return new Function(...Object.keys(env), `${source.slice(from, source.indexOf(end, from) + end.length)}; return ${name};`)(...Object.values(env));
}
