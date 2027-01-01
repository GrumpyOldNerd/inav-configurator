#!/usr/bin/env node
/**
 * Voices of the Modes & Radio Wizard (js/radioSetup/voices.js): every bundled voice has a file for every announcement, in the
 * format all EdgeTX radios play, and the announcements of a model and the language of a radio are found.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import forge from '../forge.config.js';
import { VOICES, BUNDLED_FOLDERS, EXTRA_FOLDERS, DEFAULT_VOICE, bundledFile, modelSounds, soundLanguage } from '../js/radioSetup/voices.js';
import { readSounds } from '../js/main/radioFiles.js';
import { SOUNDS, generatePresetModel } from '../js/radioSetup/presets.js';
import { TEMPLATES } from '../js/radioSetup/templates.js';

const FOLDER = new URL('../resources/radio_voices/', import.meta.url);
const BUNDLED = [...BUNDLED_FOLDERS, ...EXTRA_FOLDERS].filter((id) => existsSync(new URL(id, FOLDER)));

test('every bundled voice has exactly the announcements of the wizard, names EdgeTX can store', () => {
    assert.ok(BUNDLED.includes(DEFAULT_VOICE) && BUNDLED.includes('es'));
    BUNDLED.forEach((id) => {
        assert.deepEqual(readdirSync(new URL(`${id}/`, FOLDER)).sort(), SOUNDS.map((sound) => `${id}${sound}.wav`).sort(), id);
        SOUNDS.forEach((sound) => assert.match(`${id}${sound}`, /^[a-z0-9]{3,8}$/));
    });
});

test('the dropdown: the default voice first, then Peter and Livia, then the extra voices', () => {
    assert.deepEqual(VOICES.slice(0, 3).map(({ id, name }) => [id, name]), [[DEFAULT_VOICE, undefined], ['ep', 'Peter'], ['el', 'Livia']]);
    assert.deepEqual(VOICES.slice(3).map(({ id }) => id), EXTRA_FOLDERS);
    assert.equal(new Set([...VOICES.map(({ id }) => id), ...BUNDLED_FOLDERS]).size, BUNDLED_FOLDERS.length + EXTRA_FOLDERS.length);
});

test('no package without the files of a voice; the extra voices all or none', async (t) => {
    let gone = [];
    t.mock.method(fs, 'existsSync', (file) => !gone.some((part) => file.includes(part)));
    await forge.hooks.prePackage();
    gone = EXTRA_FOLDERS.map((id) => path.join('radio_voices', id));
    await forge.hooks.prePackage();
    for (const part of ['ep/', 'el/', 'es/', 'elmanmod.wav', 'it/', 'itosd1.wav']) {
        gone = [`/${part}`];
        await assert.rejects(forge.hooks.prePackage(), new RegExp(`Voice files missing: .*${part}`));
    }
});

// Sounds the extra voices have no recording for
const TRIM = ['altrim', 'autotn', 'satrim'];
const OSD = ['osd1', 'osd2', 'osd3', 'osdoff'];
const GAPS = {
    ko: ['altrim', 'satrim'],
    pt: TRIM,
    tw: TRIM,
    cn: [...TRIM, ...OSD],
    hk: [...TRIM, ...OSD],
    cl: [...TRIM, ...OSD],
    it: [...TRIM, ...OSD],
    ru: [...TRIM, ...OSD, 'navwp'],
    fr: [...TRIM, ...OSD, 'navwp', 'angmod', 'manmod', 'navpos', 'navrth'],
};

test('what an extra voice has no recording for, the default voice speaks on the radio, and nothing else', async () => {
    for (const id of EXTRA_FOLDERS.filter((folder) => BUNDLED.includes(folder))) {
        const played = ['maidenTuning', 'flightNav'].flatMap((preset) => modelSounds(generatePresetModel({ template: TEMPLATES.horus, preset, voice: id }).yaml));
        assert.deepEqual([...new Set(played.map(({ file }) => file.slice(2, -4)))].sort(), [...SOUNDS].sort(), id);
        const written = await readSounds(fs.promises, path, fileURLToPath(FOLDER), played, 'en');
        const same = written.filter(({ file, data }) => ['en', 'es'].some((folder) => data.equals(readFileSync(new URL(`${folder}/${folder}${file.slice(2)}`, FOLDER)))));
        assert.deepEqual([...new Set(same.map(({ file }) => file.slice(2, -4)))].sort(), [...(GAPS[id] || [])].sort(), id);
    }
});

test('files: PCM, 16 bit, mono, 16 kHz', () => {
    BUNDLED.forEach((id) => SOUNDS.forEach((sound) => {
        const wav = readFileSync(new URL(`${id}/${id}${sound}.wav`, FOLDER));
        const at = wav.indexOf('fmt ') + 8;
        assert.deepEqual([wav.readUInt16LE(at), wav.readUInt16LE(at + 2), wav.readUInt32LE(at + 4), wav.readUInt16LE(at + 14)], [1, 1, 16000, 16], `${id}${sound}`);
    }));
});

test('the announcements of a generated model are found, none without a voice', () => {
    const model = (voice) => generatePresetModel({ template: TEMPLATES.horus, preset: 'maidenTuning', voice }).yaml;
    const sounds = modelSounds(model('ep'));
    assert.ok(sounds.some(({ voice, file }) => voice === 'ep' && file === 'epmanmod.wav'));
    assert.equal(new Set(sounds.map(({ file }) => file)).size, sounds.length);
    assert.deepEqual(modelSounds(model(false)), []);
});

test('the default voice speaks the language of the radio where it can, the others only their own files', () => {
    const file = (voice, language) => bundledFile({ voice, file: `${voice}angmod.wav` }, language).join('/');
    assert.deepEqual(['en', 'de', 'es'].map((language) => file('en', language)), ['en/enangmod.wav', 'en/enangmod.wav', 'es/esangmod.wav']);
    assert.equal(file('ep', 'es'), 'ep/epangmod.wav');
});

test('language of the radio, English when radio.yml names none', () => {
    assert.equal(soundLanguage('board: x10\r\nttsLanguage: "de"\r\n'), 'de');
    assert.equal(soundLanguage('board: x10\r\n'), 'en');
    assert.equal(soundLanguage('ttsLanguage: "../x"\r\n'), 'en');
});
