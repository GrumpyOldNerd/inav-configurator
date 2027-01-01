'use strict';

// The voice "Amber" of the Modes & Radio Wizard. INAV Configurator does not distribute it: the pilot downloads and unpacks
// the sound pack from the address the OpenTX manual names and chooses its folder. The announcements of the wizard are taken
// from there when they are the known files (SHA-256); what the pack does not have comes from the default voice. They are
// kept below the user data, in a folder laid out like the bundled voices (js/radioSetup/voices.js).
// Nothing else knows the voice but its line in VOICES, its handlers in main.js and the question in the tab.

import { randomBytes } from 'node:crypto';
import { sha256, fail, createExclusive } from './radioFiles.js';
import { AMBER_VOICE, DEFAULT_VOICE } from '../radioSetup/voices.js';
import { SOUND_FILES, ACRO_SOUND } from '../radioSetup/presets.js';

export const AMBER_PACK = Object.freeze({
    url: 'https://www.dropbox.com/s/3t7p9t6ykufhsfx/Amber22.rar',
    // sound of the wizard: [file in SOUNDS/en/ of the pack, SHA-256]
    files: {
        manmod: ['manmd.wav', '1b95d51981aeed23cdce7bf34441fd8c83b38251681519a4fc49d347d7aceb35'],
        acrmod: ['acromd.wav', '502deb8a86550f803f92d9eb9a3eec777adc82b20357b1ebae93f71d9bc6849f'],
        angmod: ['anglmd.wav', 'a6f7851bd4d8ed447c443654b460a711abd26a2a63696f38435fc1211e1f8a03'],
        lncmod: ['lnchmd.wav', 'e29bd227a4053c0e8b0b69e2053c7a7eac57e5673df1426ff733a8d027625601'],
        navcrs: ['cruzmd.wav', '237f48991c4eb93478eb26f4f3d33c0ee39ea8ee442e189d964dbbdc442ecf4d'],
        navpos: ['poshld.wav', 'dba5a998d9222210b4cc05ac864b46f2bffbb4a244f4b0bd18aca6e13ea273d6'],
        navrth: ['return.wav', 'b83701634a6ed191fb08f12f754a776cd40855af572f805b6b3d6cad9a60078e'],
        navwp: ['waypt.wav', '6229ac12bbc2b51b2f56ab97522ee8b595416697ac19f83ed0bad4ff8aaf2a2b'],
        autotn: ['auttn.wav', 'e0039532041c2d2b815a59b2c60e16a18513aafa9323e243dcc2fc1a776cdcbc'],
    },
});

const FOLDERS = ['', 'en', 'SOUNDS/en'];   // the pack's folder with the files, seen from the folder the pilot chose

// deps: fs (node:fs/promises), path, dir: folder of the voice, voicesDir: folder of the bundled voices, pack, nonce
export function createAmberVoice(deps) {
    const { fs, path } = deps;
    const pack = deps.pack || AMBER_PACK;
    const nonce = deps.nonce || (() => randomBytes(8).toString('hex'));
    const exclusive = createExclusive();
    const sounds = [...Object.values(SOUND_FILES), ACRO_SOUND];

    // { ok, url, there: the voice can be used }
    async function status() {
        const files = await fs.readdir(deps.dir).catch(() => []);
        return { ok: true, url: pack.url, there: sounds.every((sound) => files.includes(`${AMBER_VOICE}${sound}.wav`)) };
    }

    // The known files of the pack in dir: Map sound -> bytes, or null
    async function known(dir) {
        const files = new Map();
        for (const [sound, [name, hash]] of Object.entries(pack.files)) {
            const data = await fs.readFile(path.join(dir, name)).catch(() => null);
            if (!data || sha256(data) !== hash) return null;
            files.set(sound, data);
        }
        return files;
    }

    // Takes the voice from the unpacked sound pack: { ok } or { ok: false, code: NOT_THE_PACK | STORE, message? }
    async function take(root) {
        return exclusive(async () => {
            if (typeof root !== 'string' || !path.isAbsolute(root)) return fail('NOT_THE_PACK');
            let files = null;
            for (const folder of FOLDERS) files = files || await known(path.join(root, folder));
            if (!files) return fail('NOT_THE_PACK');
            const temp = path.join(path.dirname(deps.dir), `.amber-${nonce()}`);
            try {
                await fs.mkdir(temp, { recursive: true });
                for (const sound of sounds) {
                    const data = files.get(sound) || await fs.readFile(path.join(deps.voicesDir, DEFAULT_VOICE, `${DEFAULT_VOICE}${sound}.wav`));
                    await fs.writeFile(path.join(temp, `${AMBER_VOICE}${sound}.wav`), data, { flag: 'wx' });
                }
                // An incomplete folder is replaced (it only ever holds these files)
                await fs.rm(deps.dir, { recursive: true, force: true });
                await fs.rename(temp, deps.dir);
            } catch (err) {
                await fs.rm(temp, { recursive: true, force: true }).catch(() => {});
                return fail('STORE', { message: err.message });
            }
            return { ok: true };
        });
    }

    return { status, take };
}
