'use strict';

// Main-process side of the Ethos WebSimulator (Modes & Radio Wizard, Ethos rows): download and cache one simulator per
// Ethos target, run it in a separate short-lived process to turn the wizard's model into the radio's model file, judge
// that run, and keep the model file only when it passed. FrSky's simulator documentation:
// https://raw.githubusercontent.com/FrSkyRC/ethos-tools/main/simulation/wasm_simulator.md
//
// Download (download()): only the fixed address of js/radioSetup/ethosBoards.js ethosAssetUrl() for the pinned release,
// at most the pinned size, SHA-256 equal to the table's, else nothing is kept. Unzipped in memory (jszip): exactly the
// two files <TARGET>_<REGION>.js and .wasm, both with the SHA-256 of the table as well; written to a fresh folder below
// cacheRoot and renamed into place, with manifest.json (hashes of both). Before every run both files are hashed again.
// Run (makeModel()): js/main/ethosSimChild.js in a child process of its own (fork), with the Node permission model:
// reads only of the simulator's folder and the child script, no file writes, no child processes; worker threads allowed
// (the firmware's pthreads); the child itself refuses network modules and APIs (installGuard()). The simulator works in
// its in-memory file system only; the model file comes back as bytes over IPC. The child is killed (SIGKILL) as soon as
// the answer is in or after timeoutMs, whichever comes first.
// Judging: js/radioSetup/ethosModel.js ethosCheckRun(). A model file that passed is kept under a token; the radio
// folder write (js/main/ethosStorage.js) takes it only through that token, once.

import { createHash, randomBytes } from 'node:crypto';
import { ethosBoard, ethosAssetUrl, ethosSimulatorFiles, ETHOS_RELEASE } from '../radioSetup/ethosBoards.js';
import { ethosCheckRun } from '../radioSetup/ethosModel.js';

export const ETHOS_SIM_TIMEOUT_MS = 60000;
export const ETHOS_WASM_MAX = 128 * 1024 * 1024;
const VERIFIED_MAX = 4;

function sha256(data) {
    return createHash('sha256').update(data).digest('hex');
}

function fail(code, extra = {}) {
    return { ok: false, code, ...extra };
}

// deps:
//   fs:          node:fs/promises
//   path:        node:path (of the platform)
//   cacheRoot:   () => absolute folder for the simulators (userData/ethos-simulator)
//   fetch:       (url) => Promise<Response> (Electron net.fetch)
//   JSZip:       the jszip class
//   fork:        node:child_process fork
//   execPath:    executable of the child (process.execPath; Electron runs it as Node through ELECTRON_RUN_AS_NODE)
//   childScript: absolute path of ethosSimChild.js as built
//   env:         environment for the child (NODE_OPTIONS is dropped)
//   permission:  start the child with the Node permission model (default true)
//   timeoutMs, nonce
//   table:       { board, url, files } lookups of a target, default those of ethosBoards.js (tests give their own)
export function createEthosSim(deps) {
    const { fs, path } = deps;
    const table = deps.table || { board: ethosBoard, url: ethosAssetUrl, files: ethosSimulatorFiles };
    const timeoutMs = deps.timeoutMs || ETHOS_SIM_TIMEOUT_MS;
    const nonce = deps.nonce || (() => randomBytes(8).toString('hex'));
    const permission = deps.permission !== false;
    const verified = new Map();
    let busy = false;

    async function exclusive(fn) {
        if (busy) return fail('BUSY');
        busy = true;
        try {
            return await fn();
        } finally {
            busy = false;
        }
    }

    const folderOf = (target) => path.join(deps.cacheRoot(), ETHOS_RELEASE, target);

    // The cached simulator of a target, hashed again: { ok, dir, glue } or { ok: false, code }
    async function verifyCache(target) {
        const board = table.board(target);
        const files = table.files(target);
        if (!board || !board.sources) return fail('UNKNOWN_TARGET');
        const dir = folderOf(target);
        try {
            const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
            if (manifest.release !== ETHOS_RELEASE || manifest.target !== target || manifest.zipSha256 !== board.zipSha256) return fail('NOT_CACHED');
            const glue = await fs.readFile(path.join(dir, files.glue));
            if (sha256(glue) !== board.glueSha256) return fail('CACHE_DAMAGED');
            const wasm = await fs.readFile(path.join(dir, files.wasm));
            if (sha256(wasm) !== board.wasmSha256 || manifest.wasmSha256 !== board.wasmSha256) return fail('CACHE_DAMAGED');
            return { ok: true, dir, glue: path.join(dir, files.glue) };
        } catch (err) {
            return fail(err && err.code === 'ENOENT' ? 'NOT_CACHED' : 'CACHE_DAMAGED');
        }
    }

    // What the tab tells before a download: { ok, target, url, bytes, cached }
    async function status(target) {
        const board = table.board(target);
        if (!board || !board.sources) return fail('UNKNOWN_TARGET');
        const cache = await verifyCache(target);
        return { ok: true, target, url: table.url(target), bytes: board.zipBytes, release: ETHOS_RELEASE, cached: cache.ok };
    }

    // Body of a response, refused beyond max bytes
    async function readLimited(response, max) {
        const declared = Number(response.headers && response.headers.get ? response.headers.get('content-length') : NaN);
        if (Number.isFinite(declared) && declared > max) throw Object.assign(new Error('too large'), { code: 'TOO_LARGE' });
        const reader = response.body.getReader();
        const chunks = [];
        let length = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > max) {
                await reader.cancel().catch(() => {});
                throw Object.assign(new Error('too large'), { code: 'TOO_LARGE' });
            }
            chunks.push(Buffer.from(value));
        }
        return Buffer.concat(chunks, length);
    }

    async function download(target) {
        return exclusive(async () => {
            const board = table.board(target);
            const files = table.files(target);
            if (!board || !board.sources) return fail('UNKNOWN_TARGET');
            const url = table.url(target);
            let zip;
            try {
                const response = await deps.fetch(url);
                if (!response.ok) return fail('HTTP', { status: response.status });
                zip = await readLimited(response, board.zipBytes);
            } catch (err) {
                return fail(err && err.code === 'TOO_LARGE' ? 'TOO_LARGE' : 'NETWORK', { message: String(err && err.message) });
            }
            if (zip.length !== board.zipBytes || sha256(zip) !== board.zipSha256) return fail('HASH_MISMATCH');
            let glue;
            let wasm;
            try {
                const archive = await deps.JSZip.loadAsync(zip);
                const names = Object.keys(archive.files);
                if (names.length !== 2 || !names.includes(files.glue) || !names.includes(files.wasm)) return fail('BAD_ARCHIVE');
                glue = await archive.file(files.glue).async('nodebuffer');
                wasm = await archive.file(files.wasm).async('nodebuffer');
            } catch {
                return fail('BAD_ARCHIVE');
            }
            if (sha256(glue) !== board.glueSha256 || wasm.length > ETHOS_WASM_MAX || sha256(wasm) !== board.wasmSha256) return fail('BAD_ARCHIVE');
            const final = folderOf(target);
            const temp = path.join(path.dirname(final), `.download-${nonce()}`);
            try {
                await fs.mkdir(temp, { recursive: true });
                await fs.writeFile(path.join(temp, files.glue), glue, { flag: 'wx' });
                await fs.writeFile(path.join(temp, files.wasm), wasm, { flag: 'wx' });
                await fs.writeFile(path.join(temp, 'manifest.json'), JSON.stringify({
                    release: ETHOS_RELEASE, target, url, zipSha256: board.zipSha256, glueSha256: board.glueSha256, wasmSha256: board.wasmSha256,
                }, null, 2), { flag: 'wx' });
                // A damaged or older folder of the same target is replaced (it only ever holds this cache)
                await fs.rm(final, { recursive: true, force: true });
                await fs.rename(temp, final);
            } catch (err) {
                await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
                return fail('CACHE_WRITE', { message: String(err && err.message) });
            }
            const check = await verifyCache(target);
            return check.ok ? { ok: true, target, dir: final } : check;
        });
    }

    // One run of the child: resolves with its answer or { type: 'error', message }
    function runChild(cache, request) {
        return new Promise((resolve) => {
            const env = { ...deps.env, ELECTRON_RUN_AS_NODE: '1', INAV_ETHOS_SIM_CHILD: '1' };
            delete env.NODE_OPTIONS;
            const execArgv = permission
                ? ['--permission', `--allow-fs-read=${cache.dir}`, `--allow-fs-read=${deps.childScript}`, '--allow-worker']
                : [];
            let child;
            try {
                child = deps.fork(deps.childScript, [], {
                    execPath: deps.execPath, execArgv, env, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
                });
            } catch (err) {
                resolve({ type: 'error', message: String(err && err.message) });
                return;
            }
            let done = false;
            const finish = (answer) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                try {
                    child.kill('SIGKILL');
                } catch {
                    // already gone
                }
                resolve(answer);
            };
            const timer = setTimeout(() => finish({ type: 'error', message: 'timeout', timeout: true }), timeoutMs);
            child.on('message', (message) => {
                if (message && message.type === 'ready') {
                    child.send({ type: 'run', ...request, glue: cache.glue });
                    return;
                }
                finish(message && typeof message === 'object' ? message : { type: 'error', message: 'bad answer' });
            });
            child.on('error', (err) => finish({ type: 'error', message: String(err && err.message) }));
            child.on('exit', (code, signal) => finish({ type: 'error', message: `simulator ended (${code === null ? signal : code})` }));
        });
    }

    // Makes, checks and keeps the model file:
    //   target: ETHOS_BOARDS key; file: modelNN.bin; patch: ethosModel().patch; steps: ethosSweepPlan();
    //   channels: ethosModel().channels; ranges: the FC ranges of the model (view.ranges)
    // { ok, token, bytes, target, file } or { ok: false, code, problems?, message? }
    async function makeModel({ target, file, patch, steps, channels, ranges } = {}) {
        return exclusive(async () => {
            const board = table.board(target);
            if (!board || !board.sources) return fail('UNKNOWN_TARGET');
            if (typeof file !== 'string' || !/^model\d{2}\.bin$/.test(file)) return fail('BAD_TARGET');
            if (!patch || !Array.isArray(patch.mixes) || typeof patch.name !== 'string' || !Array.isArray(steps)) return fail('BAD_MODEL');
            const cache = await verifyCache(target);
            if (!cache.ok) return cache;
            const answer = await runChild(cache, {
                board: target, file, patch: { name: patch.name, mixes: patch.mixes },
                steps: steps.map((s) => ({ switches: s.switches, analogs: s.analogs })),
            });
            if (!answer || answer.type !== 'result') {
                return fail(answer && answer.timeout ? 'TIMEOUT' : 'SIMULATOR', { message: answer && answer.message });
            }
            const judged = ethosCheckRun({ run: answer, steps, channels, ranges });
            if (!judged.ok) return fail('CHECK_FAILED', { problems: judged.problems });
            const bin = Buffer.from(answer.bin);
            const token = nonce();
            verified.set(token, { bin, file, target });
            while (verified.size > VERIFIED_MAX) verified.delete(verified.keys().next().value);
            return { ok: true, token, bytes: bin.length, target, file, sha256: sha256(bin) };
        });
    }

    // The checked model file of a token, once: { bin, file, target } or null
    function takeVerified(token) {
        const entry = verified.get(token) || null;
        verified.delete(token);
        return entry;
    }

    return { status, download, makeModel, takeVerified, verifyCache };
}

// The write the renderer asks for (ipc ethosRadioWriteModel): only the model file a checked run kept under token, for
// the same file name, goes to storage.writeModel() (js/main/ethosStorage.js); anything else is NOT_CHECKED.
export function writeCheckedModel(sim, storage, root, options) {
    const { token, ...rest } = options || {};
    const made = sim.takeVerified(token);
    if (!made || made.file !== rest.file) {
        return { ok: false, code: 'NOT_CHECKED' };
    }
    return storage.writeModel(root, { ...rest, bytes: made.bin });
}
