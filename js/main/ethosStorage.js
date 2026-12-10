'use strict';

// Main-process side of an Ethos radio's storage in USB storage mode (Modes & Radio Wizard, Ethos rows): look at the
// folder the pilot chose, back up its model files, write one model file. Narrow on purpose, like radioSd.js:
//   - reads only the listing of <folder>/models (any case) and its model files, and <folder>/radio.bin for the backup
//   - writes on the radio only models/modelNN.bin, never over an existing file, only after a verified backup of the
//     same folder made by this module, once per backup, and only bytes a checked simulator run produced (ethosSim.js
//     takeVerified(), the caller passes them)
//   - writes elsewhere only below the backup folder (userData/inav-backups)
// The folder is identified by the names, sizes and hashes of its model files (and radio.bin): a different or changed
// folder between the pilot's confirmation and the write is refused (CHANGED).
// One operation at a time (BUSY). File system and clock are injected, so tests run it against a temp folder.

import { createHash, randomBytes } from 'node:crypto';
import { pathFor, normalizeRoot, backupDirName, classifyFsError, tempModelName } from './radioSdPlatform.js';

const MODEL_FILE = /^model\d{2}\.bin$/i;
const FILE_MAX = 1024 * 1024;
const FILES_MAX = 500;

function sha256(data) {
    return createHash('sha256').update(data).digest('hex');
}

function fail(code, extra = {}) {
    return { ok: false, code, ...extra };
}

// deps: fs (node:fs/promises), platform, getBackupRoot: () => folder, now: () => Date, nonce: () => string
export function createEthosStorage(deps) {
    const { fs, platform } = deps;
    const P = pathFor(platform);
    const now = deps.now || (() => new Date());
    const nonce = deps.nonce || (() => randomBytes(6).toString('hex'));
    const verifiedBackups = new Map();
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

    async function entryOf(dir, name) {
        const list = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
        return list.find((e) => e.name.toLowerCase() === name) || null;
    }

    // { ok, root, modelsDir, radioBin } or { ok: false, code }
    async function locate(rawRoot) {
        if (typeof rawRoot !== 'string' || rawRoot === '' || !P.isAbsolute(rawRoot)) return fail('NOT_ABSOLUTE');
        const root = normalizeRoot(platform, rawRoot);
        try {
            if (!(await fs.stat(root)).isDirectory()) return fail('NOT_DIRECTORY', { root });
        } catch {
            return fail('NOT_FOUND', { root });
        }
        const models = await entryOf(root, 'models');
        if (!models || !models.isDirectory()) return fail('NO_MODELS_DIR', { root });
        const radio = await entryOf(root, 'radio.bin');
        return { ok: true, root, modelsDir: P.join(root, models.name), radioBin: radio && radio.isFile() ? P.join(root, radio.name) : null };
    }

    // Files of the folder that the backup takes and the identity covers: [{ rel, abs }]
    async function filesOf(loc) {
        const list = await fs.readdir(loc.modelsDir, { withFileTypes: true });
        const models = list.filter((e) => e.isFile() && MODEL_FILE.test(e.name)).map((e) => e.name).sort();
        if (models.length > FILES_MAX) throw Object.assign(new Error('too many files'), { code: 'ETOOMANY' });
        const out = models.map((name) => ({ rel: `models/${name}`, abs: P.join(loc.modelsDir, name), name }));
        if (loc.radioBin) out.push({ rel: 'radio.bin', abs: loc.radioBin, name: P.basename(loc.radioBin) });
        return out;
    }

    async function readSmall(file) {
        const st = await fs.lstat(file);
        if (!st.isFile() || st.size > FILE_MAX) throw Object.assign(new Error('not a model file'), { code: 'EBADFILE' });
        return fs.readFile(file);
    }

    async function identityOf(loc) {
        const files = await filesOf(loc);
        const parts = [];
        for (const f of files) parts.push(`${f.rel}:${sha256(await readSmall(f.abs))}`);
        return { files, identity: sha256(parts.join('\n')) };
    }

    // { ok, root, models: [names of modelNN.bin], radioBin: bool, identity }
    async function inspect(rawRoot) {
        const loc = await locate(rawRoot);
        if (!loc.ok) return loc;
        try {
            const { files, identity } = await identityOf(loc);
            return { ok: true, root: loc.root, models: files.filter((f) => f.rel.startsWith('models/')).map((f) => f.name), radioBin: Boolean(loc.radioBin), identity };
        } catch (err) {
            return fail(err.code === 'ETOOMANY' ? 'TOO_MANY_FILES' : classifyFsError(err), { root: loc.root, message: err.message });
        }
    }

    async function freshBackupDir(base, name) {
        await fs.mkdir(base, { recursive: true });
        for (let k = 1; k < 100; k++) {
            const dir = P.join(base, k === 1 ? name : `${name}-${k}`);
            try {
                await fs.mkdir(dir);
                return dir;
            } catch (err) {
                if (err.code !== 'EEXIST') throw err;
            }
        }
        throw Object.assign(new Error('no free backup folder name'), { code: 'EEXIST' });
    }

    // Copies the model files and radio.bin into a new backup folder, reads both sides back, writes manifest.json.
    // expectedIdentity: identity of the inspect the pilot confirmed.
    async function backup(rawRoot, { target, expectedIdentity } = {}) {
        return exclusive(async () => {
            const loc = await locate(rawRoot);
            if (!loc.ok) return loc;
            let dir = null;
            try {
                const { files, identity } = await identityOf(loc);
                if (!expectedIdentity || identity !== expectedIdentity) return fail('CHANGED', { root: loc.root });
                dir = await freshBackupDir(deps.getBackupRoot(), backupDirName(now(), `ethos-${target || 'radio'}`));
                const manifest = [];
                for (const f of files) {
                    const data = await readSmall(f.abs);
                    const dest = P.join(dir, ...f.rel.split('/'));
                    await fs.mkdir(P.dirname(dest), { recursive: true });
                    await fs.writeFile(dest, data, { flag: 'wx' });
                    manifest.push({ rel: f.rel, size: data.length, sha256: sha256(data) });
                }
                for (let i = 0; i < files.length; i++) {
                    const copy = await fs.readFile(P.join(dir, ...files[i].rel.split('/')));
                    const again = await readSmall(files[i].abs);
                    if (sha256(copy) !== manifest[i].sha256 || sha256(again) !== manifest[i].sha256) {
                        return fail('BACKUP_VERIFY_FAILED', { root: loc.root, dir, rel: files[i].rel });
                    }
                }
                await fs.writeFile(P.join(dir, 'manifest.json'), JSON.stringify({
                    created: now().toISOString(), source: loc.root, target: target || null, identity, files: manifest,
                }, null, 2), { flag: 'wx' });
                verifiedBackups.set(dir, { root: loc.root, identity });
                return { ok: true, root: loc.root, dir, files: manifest.length, bytes: manifest.reduce((sum, m) => sum + m.size, 0) };
            } catch (err) {
                return fail(classifyFsError(err), { root: loc.root, dir, message: err.message, stage: 'backup' });
            }
        });
    }

    // Writes one model file: temp file in models/ (exclusive create, flushed), read back, rename to the free name, read
    // back. bytes: the checked model file; backupDir: a verified backup of this folder from backup().
    async function writeModel(rawRoot, { file, bytes, expectedIdentity, backupDir } = {}) {
        return exclusive(async () => {
            if (typeof file !== 'string' || !/^model\d{2}\.bin$/.test(file)) return fail('BAD_TARGET');
            if (!bytes || !bytes.length || bytes.length > FILE_MAX) return fail('BAD_CONTENT');
            const data = Buffer.from(bytes);
            const loc = await locate(rawRoot);
            if (!loc.ok) return loc;
            const proof = verifiedBackups.get(backupDir);
            if (!proof || proof.root !== loc.root || proof.identity !== expectedIdentity) return fail('NO_BACKUP', { root: loc.root });
            let temp = null;
            let renamed = false;
            const final = P.join(loc.modelsDir, file);
            try {
                if ((await identityOf(loc)).identity !== expectedIdentity) return fail('CHANGED', { root: loc.root, backupDir });
                const taken = (await fs.readdir(loc.modelsDir)).some((name) => name.toLowerCase() === file.toLowerCase());
                if (taken) return fail('TARGET_EXISTS', { root: loc.root, backupDir, file });
                const tempPath = P.join(loc.modelsDir, tempModelName(nonce()));
                const fh = await fs.open(tempPath, 'wx');
                temp = tempPath;
                try {
                    await fh.writeFile(data);
                    await fh.sync();
                } finally {
                    await fh.close();
                }
                if (!(await fs.readFile(temp)).equals(data)) throw Object.assign(new Error('temporary file differs after writing'), { code: 'EVERIFY' });
                await fs.lstat(final).then(
                    () => { throw Object.assign(new Error('target appeared while writing'), { code: 'ETARGET' }); },
                    (err) => { if (err.code !== 'ENOENT') throw err; },
                );
                await fs.rename(temp, final);
                renamed = true;
                if (!(await fs.readFile(final)).equals(data)) throw Object.assign(new Error('model file differs after writing'), { code: 'EVERIFY' });
                verifiedBackups.delete(backupDir);
                return { ok: true, root: loc.root, path: final, file, bytes: data.length, backupDir };
            } catch (err) {
                // Leave no half model under a model name: a mismatching file goes back to its temp name and is removed
                if (renamed) await fs.rename(final, temp).catch(() => {});
                if (temp) await fs.unlink(temp).catch(() => {});
                const code = { EVERIFY: 'WRITE_VERIFY_FAILED', ETARGET: 'TARGET_EXISTS' }[err.code] || classifyFsError(err);
                return fail(code, { root: loc.root, backupDir, file, message: err.message, stage: 'write' });
            }
        });
    }

    return { inspect, backup, writeModel };
}
