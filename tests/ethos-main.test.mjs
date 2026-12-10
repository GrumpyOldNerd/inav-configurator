#!/usr/bin/env node
/**
 * Ethos, main process: the simulator's download, cache and run (js/main/ethosSim.js), the write gate
 * (writeCheckedModel()), the radio's drive (js/main/ethosStorage.js) and the guard of the simulator's process
 * (js/main/ethosSimChild.js installGuard()). The simulator itself is stood in for by a fake child process; a synthetic
 * zip with its own hashes stands in for FrSky's asset. Every case that must not write checks that nothing was written.
 *
 * Integration with the real simulator: only when INAV_ETHOS_SIM_ZIP names the X20S-FCC-WebSimulator.zip of the pinned
 * release (its hash is checked as in the app); it runs the simulator, so run it in a sandbox without network.
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as realFs from 'node:fs/promises';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { execFileSync, fork as realFork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { createEthosSim, writeCheckedModel } from '../js/main/ethosSim.js';
import { createEthosStorage } from '../js/main/ethosStorage.js';
import { ETHOS_BOARDS, TEMPLATES, registerRowTemplates, unregisterRowTemplates, ethosModel, ethosSweepPlan } from '../js/radioSetup/index.js';
import { assignmentModel } from '../js/radioWizardKnobs.js';

const sha = (data) => createHash('sha256').update(data).digest('hex');
const CHILD = fileURLToPath(new URL('../js/main/ethosSimChild.js', import.meta.url));
const URL_T1 = 'https://example.invalid/releases/T1-FCC-WebSimulator.zip';
const FILES = { glue: 'T1_FCC.js', wasm: 'T1_FCC.wasm' };

let base;
beforeEach(() => { base = mkdtempSync(path.join(tmpdir(), 'ethos-main-')); });
afterEach(() => { rmSync(base, { recursive: true, force: true }); });   // the test's own temp folder

async function zipOf(entries) {
    const zip = new JSZip();
    Object.entries(entries).forEach(([name, data]) => zip.file(name, data));
    return zip.generateAsync({ type: 'nodebuffer' });
}

// A target T1 pinned to the given zip (and its glue), with the X20S source table
function tableFor(zip, glue = 'glue code', wasm = 'wasm') {
    const board = {
        row: 'x20', region: 'FCC', zipBytes: zip.length, zipSha256: sha(zip), glueSha256: sha(Buffer.from(glue)), wasmSha256: sha(Buffer.from(wasm)),
        sources: ETHOS_BOARDS.X20S.sources,
    };
    return { board: (n) => (n === 'T1' ? board : null), url: (n) => (n === 'T1' ? URL_T1 : null), files: (n) => (n === 'T1' ? FILES : null) };
}

const served = (buf, { status = 200, length = buf.length } = {}) => async () => new Response(buf, { status, headers: { 'content-length': String(length) } });

// A fake child process: says ready, then answers the run with answer(request) (undefined = never)
function fakeFork(answer, seen) {
    return (script, args, options) => {
        const child = new EventEmitter();
        child.killed = [];
        child.kill = (signal) => { child.killed.push(signal); };
        child.send = (message) => {
            seen.requests.push(message);
            const reply = answer(message);
            if (reply !== undefined) setImmediate(() => child.emit('message', reply));
        };
        seen.forks.push({ script, args, options, child });
        setImmediate(() => child.emit('message', { type: 'ready' }));
        return child;
    };
}

function sim({ zip, glue, wasm, fetch, answer = () => undefined, timeoutMs = 2000, permission = true } = {}) {
    const seen = { fetched: [], forks: [], requests: [] };
    const instance = createEthosSim({
        fs: realFs, path, cacheRoot: () => path.join(base, 'cache'), JSZip, execPath: process.execPath, childScript: CHILD,
        env: { PATH: '/usr/bin', NODE_OPTIONS: '--inspect' }, timeoutMs, permission, table: tableFor(zip, glue, wasm),
        fetch: async (url) => { seen.fetched.push(url); return fetch(url); }, fork: fakeFork(answer, seen), nonce: () => 'n1',
    });
    return { instance, seen };
}

const listing = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).sort() : []);

describe('download and cache', () => {
    test('the pinned asset: fetched from its fixed address, unzipped, kept with a manifest; then cached', async () => {
        const zip = await zipOf({ [FILES.glue]: 'glue code', [FILES.wasm]: Buffer.from([0, 97, 115, 109]) });
        const { instance, seen } = sim({ zip, wasm: Buffer.from([0, 97, 115, 109]), fetch: served(zip) });
        assert.deepEqual(await instance.status('T1'), { ok: true, target: 'T1', url: URL_T1, bytes: zip.length, release: '26.2.1', cached: false });
        const result = await instance.download('T1');
        assert.deepEqual(result, { ok: true, target: 'T1', dir: path.join(base, 'cache', '26.2.1', 'T1') });
        assert.deepEqual(seen.fetched, [URL_T1]);
        assert.deepEqual(listing(path.join(base, 'cache')), ['26.2.1', '26.2.1/T1', '26.2.1/T1/T1_FCC.js', '26.2.1/T1/T1_FCC.wasm', '26.2.1/T1/manifest.json']);
        const manifest = JSON.parse(readFileSync(path.join(result.dir, 'manifest.json'), 'utf8'));
        assert.deepEqual(manifest, {
            release: '26.2.1', target: 'T1', url: URL_T1, zipSha256: sha(zip), glueSha256: sha(Buffer.from('glue code')), wasmSha256: sha(Buffer.from([0, 97, 115, 109])),
        });
        assert.equal((await instance.status('T1')).cached, true);
    });

    test('refused, nothing kept: other bytes of the same size, too large, no network, a server error', async () => {
        const zip = await zipOf({ [FILES.glue]: 'glue code', [FILES.wasm]: 'wasm' });
        const other = Buffer.from(zip);
        other[other.length - 30] ^= 0xff;
        const cases = [
            [served(other), 'HASH_MISMATCH'],
            [served(Buffer.concat([zip, Buffer.from('x')])), 'TOO_LARGE'],                       // said by content-length
            [served(Buffer.concat([zip, Buffer.from('x')]), { length: zip.length }), 'TOO_LARGE'], // found while reading
            [served(zip.subarray(1), { length: zip.length - 1 }), 'HASH_MISMATCH'],
            [async () => { throw new TypeError('fetch failed'); }, 'NETWORK'],
            [served(Buffer.from('not found'), { status: 404 }), 'HTTP'],
        ];
        for (const [fetch, code] of cases) {
            const { instance } = sim({ zip, fetch });
            assert.equal((await instance.download('T1')).code, code, code);
            assert.deepEqual(listing(path.join(base, 'cache')), [], code);
            assert.equal((await instance.status('T1')).cached, false, code);
        }
    });

    test('refused, nothing kept: an archive with another file, without the wasm, or with another glue or wasm', async () => {
        const extra = await zipOf({ [FILES.glue]: 'glue code', [FILES.wasm]: 'wasm', 'readme.txt': 'x' });
        const missing = await zipOf({ [FILES.glue]: 'glue code', 'other.wasm': 'wasm' });
        const otherGlue = await zipOf({ [FILES.glue]: 'glue code 2', [FILES.wasm]: 'wasm' });
        const otherWasm = await zipOf({ [FILES.glue]: 'glue code', [FILES.wasm]: 'wasm 2' });
        for (const zip of [extra, missing, otherGlue, otherWasm]) {
            const { instance } = sim({ zip, fetch: served(zip) });
            assert.equal((await instance.download('T1')).code, 'BAD_ARCHIVE');
            assert.deepEqual(listing(path.join(base, 'cache')), []);
        }
    });

    test('a target not in the table or without a measured source table: nothing fetched', async () => {
        const zip = await zipOf({ [FILES.glue]: 'glue code', [FILES.wasm]: 'wasm' });
        const { instance, seen } = sim({ zip, fetch: served(zip) });
        for (const target of ['X20', 'T2', '../T1', undefined]) {
            assert.equal((await instance.status(target)).code, 'UNKNOWN_TARGET');
            assert.equal((await instance.download(target)).code, 'UNKNOWN_TARGET');
        }
        assert.deepEqual(seen.fetched, []);
    });

    test('a cached simulator changed afterwards is not run', async () => {
        const zip = await zipOf({ [FILES.glue]: 'glue code', [FILES.wasm]: 'wasm' });
        const { instance, seen } = sim({ zip, fetch: served(zip) });
        const { dir } = await instance.download('T1');
        writeFileSync(path.join(dir, FILES.wasm), 'wasm changed');
        assert.equal((await instance.status('T1')).cached, false);
        const made = await instance.makeModel({ target: 'T1', file: 'model00.bin', patch: { name: 'x', mixes: [] }, steps: [], channels: [], ranges: [] });
        assert.equal(made.code, 'CACHE_DAMAGED');
        writeFileSync(path.join(dir, FILES.wasm), 'wasm');
        writeFileSync(path.join(dir, FILES.glue), 'glue changed');
        assert.equal((await instance.makeModel({ target: 'T1', file: 'model00.bin', patch: { name: 'x', mixes: [] }, steps: [], channels: [], ranges: [] })).code, 'CACHE_DAMAGED');
        assert.equal(seen.forks.length, 0);
    });
});

// The model of the X20 row's default assignment and the outputs of a correct run (tests/radio-ethos-model.test.mjs)
const GOOD = [
    [0, 0, 0, 0, -1024, -1024, -1024], [0, 0, 0, 0, 1024, -1024, -1024], [0, 0, 0, 0, -1024, -1024, -1024],
    [0, 0, 0, 0, -1024, 0, -1024], [0, 0, 0, 0, -1024, 1024, -1024], [0, 0, 0, 0, -1024, -1024, -1024],
    [0, 0, 0, 0, -1024, -1024, 0], [0, 0, 0, 0, -1024, -1024, 1024], [0, 0, 0, 0, -1024, -1024, -1024],
    [1024, 0, 0, 0, -1024, -1024, -1024], [0, 0, 0, 0, -1024, -1024, -1024], [0, 1024, 0, 0, -1024, -1024, -1024], [0, 0, 0, 0, -1024, -1024, -1024],
    [0, 0, 1024, 0, -1024, -1024, -1024], [0, 0, 0, 0, -1024, -1024, -1024], [0, 0, 0, 1024, -1024, -1024, -1024], [0, 0, 0, 0, -1024, -1024, -1024],
];

describe('the run', () => {
    let request;
    let zip;
    beforeEach(async () => {
        registerRowTemplates();
        const view = assignmentModel({ transmitter: 'x20', linkChannels: 12, servoChannels: [], conditionChannels: [], reservedChannels: [], knobs: {} }).view;
        const model = ethosModel({ template: TEMPLATES.x20, view, board: 'X20S', rcmap: 'AETR', modelName: 'Glider' });
        request = { target: 'T1', file: 'model02.bin', patch: model.patch, steps: ethosSweepPlan(model.channels, ETHOS_BOARDS.X20S.sources), channels: model.channels, ranges: view.ranges };
        zip = await zipOf({ [FILES.glue]: 'glue code', [FILES.wasm]: 'wasm' });
    });
    afterEach(() => { unregisterRowTemplates(); });
    const json = JSON.stringify({ name: 'Glider', mixes: [] });
    const result = (outputs = GOOD) => ({ type: 'result', target: json, readback: json, running: json, loaded: { status: 0 }, bin: new Uint8Array([1, 2, 3]), outputs, errors: [] });

    test('a correct run: the child is started isolated, killed after its answer, the file kept once under a token', async () => {
        const { instance, seen } = sim({ zip, fetch: served(zip), answer: () => result() });
        await instance.download('T1');
        const made = await instance.makeModel(request);
        assert.deepEqual(made, { ok: true, token: 'n1', bytes: 3, target: 'T1', file: 'model02.bin', sha256: sha(Buffer.from([1, 2, 3])) });
        const [{ script, options, child }] = seen.forks;
        const dir = path.join(base, 'cache', '26.2.1', 'T1');
        assert.equal(script, CHILD);
        assert.deepEqual(options.execArgv, ['--permission', `--allow-fs-read=${dir}`, `--allow-fs-read=${CHILD}`, '--allow-worker']);
        assert.deepEqual(options.env, { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', INAV_ETHOS_SIM_CHILD: '1' });
        assert.deepEqual(options.stdio, ['ignore', 'ignore', 'ignore', 'ipc']);
        assert.deepEqual(child.killed, ['SIGKILL']);
        // what goes to the child: the glue of the cache, the patch, the switch and stick positions only
        assert.deepEqual(Object.keys(seen.requests[0]).sort(), ['board', 'file', 'glue', 'patch', 'steps', 'type']);
        assert.equal(seen.requests[0].glue, path.join(dir, FILES.glue));
        assert.deepEqual(seen.requests[0].steps[1], { switches: [[5, 100]], analogs: [] });
        assert.deepEqual(instance.takeVerified('n1'), { bin: Buffer.from([1, 2, 3]), file: 'model02.bin', target: 'T1' });
        assert.equal(instance.takeVerified('n1'), null);
    });

    test('a deviation in the sweep: CHECK_FAILED with the problems, no file kept', async () => {
        const bad = structuredClone(GOOD);
        bad[0][4] = 1024;   // SF up arms
        const { instance } = sim({ zip, fetch: served(zip), answer: () => result(bad) });
        await instance.download('T1');
        const made = await instance.makeModel(request);
        assert.deepEqual([made.ok, made.code, made.token], [false, 'CHECK_FAILED', undefined]);
        assert.deepEqual([...new Set(made.problems.map((p) => p.code))].sort(), ['ARM', 'VALUE']);
        assert.equal(instance.takeVerified('n1'), null);
    });

    test('no answer in time: killed, TIMEOUT; the child ending early: SIMULATOR; an error answer: SIMULATOR', async () => {
        const { instance, seen } = sim({ zip, fetch: served(zip), timeoutMs: 30 });
        await instance.download('T1');
        assert.equal((await instance.makeModel(request)).code, 'TIMEOUT');
        assert.deepEqual(seen.forks[0].child.killed, ['SIGKILL']);
        const early = sim({ zip, fetch: served(zip), answer: () => undefined });
        await early.instance.download('T1');
        const running = early.instance.makeModel(request);
        setTimeout(() => early.seen.forks[0].child.emit('exit', 1, null), 10);
        assert.equal((await running).code, 'SIMULATOR');
        const error = sim({ zip, fetch: served(zip), answer: () => ({ type: 'error', message: 'abort' }) });
        await error.instance.download('T1');
        assert.deepEqual(await error.instance.makeModel(request), { ok: false, code: 'SIMULATOR', message: 'abort' });
        assert.equal(error.instance.takeVerified('n1'), null);
    });

    test('bad requests never start the child', async () => {
        const { instance, seen } = sim({ zip, fetch: served(zip), answer: () => result() });
        await instance.download('T1');
        assert.equal((await instance.makeModel({ ...request, file: '../model02.bin' })).code, 'BAD_TARGET');
        assert.equal((await instance.makeModel({ ...request, file: 'model2.bin' })).code, 'BAD_TARGET');
        assert.equal((await instance.makeModel({ ...request, patch: null })).code, 'BAD_MODEL');
        assert.equal((await instance.makeModel({ ...request, target: 'X20' })).code, 'UNKNOWN_TARGET');
        assert.equal(seen.forks.length, 0);
    });
});

describe('the write gate (writeCheckedModel())', () => {
    const storage = (calls) => ({ writeModel: (root, options) => { calls.push([root, options]); return { ok: true }; } });
    const simWith = (entries) => {
        const map = new Map(entries);
        return { takeVerified: (token) => { const e = map.get(token) || null; map.delete(token); return e; } };
    };

    test('only the checked file of the token, for the same name, goes to the radio; once', () => {
        const calls = [];
        const s = simWith([['t1', { bin: Buffer.from([9]), file: 'model01.bin', target: 'X20S' }]]);
        assert.deepEqual(writeCheckedModel(s, storage(calls), '/r', { file: 'model01.bin' }), { ok: false, code: 'NOT_CHECKED' });
        assert.deepEqual(writeCheckedModel(s, storage(calls), '/r', { token: 'other', file: 'model01.bin' }), { ok: false, code: 'NOT_CHECKED' });
        assert.deepEqual(calls, []);
        assert.deepEqual(writeCheckedModel(s, storage(calls), '/r', { token: 't1', file: 'model01.bin', backupDir: '/b', bytes: Buffer.from('forged') }), { ok: true });
        assert.deepEqual(calls, [['/r', { file: 'model01.bin', backupDir: '/b', bytes: Buffer.from([9]) }]]);
        assert.deepEqual(writeCheckedModel(s, storage(calls), '/r', { token: 't1', file: 'model01.bin' }), { ok: false, code: 'NOT_CHECKED' });
    });

    test('a token for another file name: not written, and the token is spent', () => {
        const calls = [];
        const s = simWith([['t1', { bin: Buffer.from([9]), file: 'model01.bin', target: 'X20S' }]]);
        assert.deepEqual(writeCheckedModel(s, storage(calls), '/r', { token: 't1', file: 'model00.bin' }), { ok: false, code: 'NOT_CHECKED' });
        assert.deepEqual(writeCheckedModel(s, storage(calls), '/r', { token: 't1', file: 'model01.bin' }), { ok: false, code: 'NOT_CHECKED' });
        assert.deepEqual(calls, []);
    });
});

describe('the radio\'s drive (ethosStorage.js)', () => {
    let radio;
    let backups;
    const storage = (fs = realFs) => createEthosStorage({ fs, platform: 'linux', getBackupRoot: () => backups, now: () => new Date(2026, 11, 2, 9, 5, 7), nonce: () => 'abc' });
    beforeEach(() => {
        radio = path.join(base, 'radio');
        backups = path.join(base, 'backups');
        mkdirSync(path.join(radio, 'Models'), { recursive: true });
        writeFileSync(path.join(radio, 'Models', 'model00.bin'), 'old model');
        writeFileSync(path.join(radio, 'Models', 'notes.txt'), 'not a model');
        writeFileSync(path.join(radio, 'radio.bin'), 'radio settings');
    });

    test('inspect: the model files, any case of the folder; not a radio drive', async () => {
        const s = storage();
        const info = await s.inspect(radio);
        assert.deepEqual([info.ok, info.root, info.models, info.radioBin], [true, radio, ['model00.bin'], true]);
        assert.match(info.identity, /^[0-9a-f]{64}$/);
        assert.equal((await s.inspect('relative/path')).code, 'NOT_ABSOLUTE');
        assert.equal((await s.inspect(path.join(base, 'none'))).code, 'NOT_FOUND');
        assert.equal((await s.inspect(path.join(radio, 'Models'))).code, 'NO_MODELS_DIR');
    });

    test('backup, then the write under the free name: read back, the backup holds the old files', async () => {
        const s = storage();
        const info = await s.inspect(radio);
        const backup = await s.backup(radio, { target: 'X20S', expectedIdentity: info.identity });
        assert.deepEqual(backup, { ok: true, root: radio, dir: path.join(backups, 'radio-sd-20261202-090507-ethos-x20s'), files: 2, bytes: 23 });
        assert.deepEqual(listing(backup.dir), ['manifest.json', 'models', 'models/model00.bin', 'radio.bin']);
        const written = await s.writeModel(radio, { file: 'model01.bin', bytes: Buffer.from('new model'), expectedIdentity: info.identity, backupDir: backup.dir });
        assert.deepEqual(written, { ok: true, root: radio, path: path.join(radio, 'Models', 'model01.bin'), file: 'model01.bin', bytes: 9, backupDir: backup.dir });
        assert.equal(readFileSync(path.join(radio, 'Models', 'model01.bin'), 'utf8'), 'new model');
        assert.equal(readFileSync(path.join(radio, 'Models', 'model00.bin'), 'utf8'), 'old model');
        assert.deepEqual(listing(path.join(radio, 'Models')), ['model00.bin', 'model01.bin', 'notes.txt']);
        // a backup serves one write
        const again = await s.writeModel(radio, { file: 'model02.bin', bytes: Buffer.from('x'), expectedIdentity: (await s.inspect(radio)).identity, backupDir: backup.dir });
        assert.equal(again.code, 'NO_BACKUP');
    });

    test('nothing written: no backup, an existing name, a changed drive', async () => {
        const s = storage();
        const info = await s.inspect(radio);
        assert.equal((await s.writeModel(radio, { file: 'model01.bin', bytes: Buffer.from('x'), expectedIdentity: info.identity, backupDir: '/nowhere' })).code, 'NO_BACKUP');
        const backup = await s.backup(radio, { target: 'X20S', expectedIdentity: info.identity });
        assert.equal((await s.writeModel(radio, { file: 'model00.bin', bytes: Buffer.from('x'), expectedIdentity: info.identity, backupDir: backup.dir })).code, 'TARGET_EXISTS');
        assert.equal(readFileSync(path.join(radio, 'Models', 'model00.bin'), 'utf8'), 'old model');
        writeFileSync(path.join(radio, 'Models', 'model00.bin'), 'changed on the radio');
        assert.equal((await s.writeModel(radio, { file: 'model01.bin', bytes: Buffer.from('x'), expectedIdentity: info.identity, backupDir: backup.dir })).code, 'CHANGED');
        assert.equal((await s.backup(radio, { target: 'X20S', expectedIdentity: info.identity })).code, 'CHANGED');
        assert.equal((await s.writeModel(radio, { file: 'model1.bin', bytes: Buffer.from('x'), expectedIdentity: info.identity, backupDir: backup.dir })).code, 'BAD_TARGET');
        assert.deepEqual(listing(path.join(radio, 'Models')), ['model00.bin', 'notes.txt']);
    });

    test('a file that reads back different is not kept, under no name', async () => {
        const wrong = { ...realFs, readFile: async (file, ...rest) => (String(file).endsWith('.tmp') ? Buffer.from('garbled') : realFs.readFile(file, ...rest)) };
        const s = storage(wrong);
        const info = await s.inspect(radio);
        const backup = await s.backup(radio, { target: 'X20S', expectedIdentity: info.identity });
        const written = await s.writeModel(radio, { file: 'model01.bin', bytes: Buffer.from('new model'), expectedIdentity: info.identity, backupDir: backup.dir });
        assert.equal(written.code, 'WRITE_VERIFY_FAILED');
        assert.deepEqual(listing(path.join(radio, 'Models')), ['model00.bin', 'notes.txt']);
    });
});

describe('the guard of the simulator\'s process', () => {
    const script = (body) => `import { installGuard } from ${JSON.stringify(CHILD)};
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
installGuard(require, installGuard.toString());
const out = {};
${body}
console.log(JSON.stringify(out));`;
    // From a file as the app starts it (an --input-type flag would reach the workers' code as well)
    const run = (body, args = []) => {
        const file = path.join(base, 'guard-run.mjs');
        writeFileSync(file, script(body));
        return JSON.parse(execFileSync(process.execPath, [...args, file], { encoding: 'utf8' }));
    };
    const refused = (expr) => `try { ${expr}; out[${JSON.stringify(expr)}] = 'allowed'; } catch (e) { out[${JSON.stringify(expr)}] = 'refused'; }`;

    test('no network modules, no fetch, no child processes; process.binding gives only the file constants', () => {
        const names = ['node:net', 'tls', 'node:http', 'https', 'http2', 'dgram', 'node:dns', 'child_process', 'cluster', 'inspector', 'repl'];
        const out = run(names.map((n) => refused(`require(${JSON.stringify(n)})`)).join('\n') + `
out.fetch = typeof fetch; out.WebSocket = typeof WebSocket;
out.constants = typeof process.binding('constants').fs.O_RDONLY;
out.keys = Object.keys(process.binding('constants'));
${refused("process.binding('fs')")}
out.fs = typeof require('node:fs').readFileSync;`);
        names.forEach((n) => assert.equal(out[`require(${JSON.stringify(n)})`], 'refused', n));
        assert.deepEqual([out.fetch, out.WebSocket, out.constants, out.keys, out["process.binding('fs')"], out.fs], ['undefined', 'undefined', 'number', ['fs'], 'refused', 'function']);
    });

    test('worker threads: no eval code; a worker of a file gets the same guard', () => {
        const dir = path.join(base, 'w');
        mkdirSync(dir);
        writeFileSync(path.join(dir, 'worker.cjs'), `const { parentPort } = require('node:worker_threads');
let net = 'allowed'; try { require('node:net'); } catch { net = 'refused'; }
parentPort.postMessage({ net, fetch: typeof fetch });`);
        const out = run(`const { Worker } = require('node:worker_threads');
${refused("new Worker('1', { eval: true })")}
out.worker = await new Promise((resolve) => new Worker(${JSON.stringify(path.join(dir, 'worker.cjs'))}).once('message', resolve));`);
        assert.equal(out["new Worker('1', { eval: true })"], 'refused');
        assert.deepEqual(out.worker, { net: 'refused', fetch: 'undefined' });
    });

    test('the permission flags of the run (Node): no file writes, no child process, reads only where allowed', () => {
        const dir = path.join(base, 'sim');
        mkdirSync(dir);
        writeFileSync(path.join(dir, 'glue.js'), 'x');
        // the run's flags (see 'a correct run' above), plus this test's own entry file
        const flags = ['--permission', `--allow-fs-read=${dir}`, `--allow-fs-read=${CHILD}`, '--allow-worker', `--allow-fs-read=${path.join(base, 'guard-run.mjs')}`];
        const body = `const fs = require('node:fs');
${refused(`fs.writeFileSync(${JSON.stringify(path.join(dir, 'w.txt'))}, 'x')`)}
${refused(`fs.readFileSync(${JSON.stringify(path.join(base, 'elsewhere.txt'))})`)}
out.read = fs.readFileSync(${JSON.stringify(path.join(dir, 'glue.js'))}, 'utf8');`;
        writeFileSync(path.join(base, 'elsewhere.txt'), 'secret');
        const out = run(body, flags);
        assert.equal(out[`fs.writeFileSync(${JSON.stringify(path.join(dir, 'w.txt'))}, 'x')`], 'refused');
        assert.equal(out[`fs.readFileSync(${JSON.stringify(path.join(base, 'elsewhere.txt'))})`], 'refused');
        assert.equal(out.read, 'x');
        assert.equal(existsSync(path.join(dir, 'w.txt')), false);
    });
});

// ---- with the real simulator, only on request ----------------------------------------------------------------------

const SIM_ZIP = process.env.INAV_ETHOS_SIM_ZIP;
describe('integration with the Ethos simulator X20S (INAV_ETHOS_SIM_ZIP)', { skip: !SIM_ZIP && 'INAV_ETHOS_SIM_ZIP not set' }, () => {
    afterEach(() => { unregisterRowTemplates(); });
    const real = () => createEthosSim({
        fs: realFs, path, cacheRoot: () => path.join(base, 'cache'), JSZip, fork: realFork, execPath: process.execPath, childScript: CHILD,
        env: { PATH: process.env.PATH }, fetch: async () => { const buf = readFileSync(SIM_ZIP); return new Response(buf, { status: 200 }); },
    });
    const request = (change) => {
        registerRowTemplates();
        const view = assignmentModel({ transmitter: 'x20', linkChannels: 12, servoChannels: [9], conditionChannels: [], reservedChannels: [], knobs: { S1: { channel: 9 } } }).view;
        const model = ethosModel({ template: TEMPLATES.x20, view, board: 'X20S', rcmap: 'TAER', modelName: 'Integration' });
        assert.equal(model.ok, true);
        const patch = structuredClone(model.patch);
        if (change) change(patch);
        return { target: 'X20S', file: 'model05.bin', patch, steps: ethosSweepPlan(model.channels, ETHOS_BOARDS.X20S.sources), channels: model.channels, ranges: view.ranges };
    };

    test('the model is made, read back, loaded and passes the sweep', { timeout: 120000 }, async () => {
        const s = real();
        assert.equal((await s.download('X20S')).ok, true);
        const made = await s.makeModel(request());
        assert.equal(made.ok, true, JSON.stringify(made));
        assert.ok(made.bytes > 100);
    });

    test('a model whose switch arms in the wrong position fails the sweep', { timeout: 120000 }, async () => {
        const s = real();
        assert.equal((await s.download('X20S')).ok, true);
        const made = await s.makeModel(request((patch) => {
            const sf = patch.mixes.find((m) => m.name === 'SF');
            sf.actions.forEach((a) => { a.offsetActive = -a.offsetActive; });
        }));
        assert.equal(made.code, 'CHECK_FAILED');
        assert.ok(made.problems.some((p) => p.code === 'ARM'), JSON.stringify(made.problems));
    });
});
