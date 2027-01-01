#!/usr/bin/env node
/**
 * The voice Amber of the Modes & Radio Wizard (js/main/amberVoice.js): taken only from the known files of the unpacked sound
 * pack, then written to a radio like a bundled voice; and the question in the tab (tabs/auxiliary.js readyRadioWizardAmber()).
 */

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAmberVoice, AMBER_PACK } from '../js/main/amberVoice.js';
import { sha256, readSounds } from '../js/main/radioFiles.js';
import { createRadioSd } from '../js/main/radioSd.js';
import { SOUND_FILES, ACRO_SOUND } from '../js/radioSetup/presets.js';
import { tabSource, evaluate } from './helpers/tabSource.mjs';

const SOUNDS = [...Object.values(SOUND_FILES), ACRO_SOUND];
const PACK = { url: 'https://example.invalid/pack.rar', files: { manmod: ['manmd.wav', sha256('manual')], angmod: ['anglmd.wav', sha256('angle')] } };
const messages = JSON.parse(readFileSync(new URL('../locale/en/messages.json', import.meta.url), 'utf8'));
let base;
let voicesDir;
let dir;
beforeEach(() => {
    base = mkdtempSync(path.join(tmpdir(), 'amber-'));
    voicesDir = path.join(base, 'voices');
    dir = path.join(base, 'user', 'radio-voices', 'ea');
    mkdirSync(path.join(voicesDir, 'en'), { recursive: true });
    SOUNDS.forEach((sound) => writeFileSync(path.join(voicesDir, 'en', `en${sound}.wav`), `default ${sound}`));
    mkdirSync(path.join(base, 'pack', 'SOUNDS', 'en'), { recursive: true });
    writeFileSync(path.join(base, 'pack', 'SOUNDS', 'en', 'manmd.wav'), 'manual');
    writeFileSync(path.join(base, 'pack', 'SOUNDS', 'en', 'anglmd.wav'), 'angle');
});
afterEach(() => rmSync(base, { recursive: true }));
const amber = () => createAmberVoice({ fs, path, dir, voicesDir, pack: PACK });

test('the pack: only sounds of the wizard, each with its checksum', () => {
    Object.entries(AMBER_PACK.files).forEach(([sound, [name, hash]]) => {
        assert.ok(SOUNDS.includes(sound), sound);
        assert.match(`${name} ${hash}`, /^[a-z]+\.wav [0-9a-f]{64}$/);
    });
});

test('taken from the folder with SOUNDS, from SOUNDS and from the folder of the files; the default voice fills the gaps', async () => {
    for (const folder of ['', 'SOUNDS', 'SOUNDS/en']) {
        rmSync(dir, { recursive: true, force: true });
        const voice = amber();
        assert.deepEqual(await voice.status(), { ok: true, url: PACK.url, there: false });
        assert.deepEqual(await voice.take(path.join(base, 'pack', folder)), { ok: true }, folder);
        assert.equal((await voice.status()).there, true);
        assert.deepEqual(readdirSync(dir).sort(), SOUNDS.map((sound) => `ea${sound}.wav`).sort());
        assert.deepEqual(['manmod', 'angmod', 'osd1'].map((sound) => readFileSync(path.join(dir, `ea${sound}.wav`), 'utf8')), ['manual', 'angle', 'default osd1']);
        assert.deepEqual(readdirSync(path.dirname(dir)), ['ea'], 'no temporary folder left');
    }
});

test('another file, a missing file, no folder: refused, nothing kept', async () => {
    const pack = path.join(base, 'pack');
    writeFileSync(path.join(pack, 'SOUNDS', 'en', 'anglmd.wav'), 'another');
    assert.equal((await amber().take(pack)).code, 'NOT_THE_PACK');
    rmSync(path.join(pack, 'SOUNDS', 'en', 'anglmd.wav'));
    for (const root of [pack, path.join(base, 'none'), 'relative', undefined]) assert.equal((await amber().take(root)).code, 'NOT_THE_PACK');
    assert.equal((await amber().status()).there, false);
    assert.deepEqual(readdirSync(base).sort(), ['pack', 'voices']);
});

test('a folder that cannot be written: said, nothing left', async () => {
    writeFileSync(path.join(base, 'user'), 'a file');
    assert.equal((await amber().take(path.join(base, 'pack'))).code, 'STORE');
    assert.equal((await amber().status()).there, false);
});

test('a radio gets it like a bundled voice; it is offered before it is there', async () => {
    await amber().take(path.join(base, 'pack'));
    const deps = { fs, platform: 'linux', voicesDir, otherVoices: { ea: dir } };
    assert.deepEqual(await readSounds(path, deps, [{ voice: 'ea', file: 'eamanmod.wav' }, { voice: 'en', file: 'enosd1.wav' }], 'en'),
        [{ file: 'eamanmod.wav', data: Buffer.from('manual') }, { file: 'enosd1.wav', data: Buffer.from('default osd1') }]);
    assert.deepEqual(await createRadioSd(deps).voices(), ['en', 'ea']);
    assert.deepEqual(await createRadioSd({ ...deps, otherVoices: undefined }).voices(), ['en']);
});

test('the question in the tab: once, with the address; Cancel and a wrong folder leave the voice out', async () => {
    const ask = async ({ there = false, answer = true, filePaths = ['/pack'], taken = { ok: true } } = {}) => {
        const seen = [];
        const element = { append: (child) => child, attr: (name, value) => { seen.push(value); return element; }, text: () => element };
        const scope = {
            window: { electronAPI: { amberVoiceStatus: async () => ({ ok: true, url: 'https://x', there }), amberVoiceTake: async (root) => { seen.push(root); return taken; } } },
            radioWizardShown: true, radioWizardPlainMessage: (key) => (key in messages ? key : assert.fail(`no text ${key}`)), radioWizardSdText: (code) => code, $: () => element,
            radioWizardAsk: async () => { seen.push('asked'); return answer; }, radioWizardNotice: async (title, { error }) => { seen.push(error); },
            dialog: { showOpenDialog: async () => ({ canceled: !filePaths.length, filePaths }) }, console: { error() {} },
        };
        const ready = await evaluate([tabSource('radioWizardCancelOr'), tabSource('radioWizardMainCall'), tabSource('readyRadioWizardAmber')], scope, 'readyRadioWizardAmber')('Amber');
        return [ready, ...seen];
    };
    assert.deepEqual(await ask({ there: true }), [true]);
    assert.deepEqual(await ask(), [true, 'https://x', 'asked', '/pack']);
    assert.deepEqual(await ask({ answer: null }), [false, 'https://x', 'asked']);
    assert.deepEqual(await ask({ filePaths: [] }), [false, 'https://x', 'asked']);
    assert.deepEqual(await ask({ taken: { ok: false, code: 'NOT_THE_PACK' } }), [false, 'https://x', 'asked', '/pack', 'auxiliaryRadioWizardAmberCode_NOT_THE_PACK']);
});
