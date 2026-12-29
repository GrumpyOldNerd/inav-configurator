#!/usr/bin/env node
/**
 * Test builds that ship with the app (resources/firmware) in the flasher: listed next to the
 * online releases, marked, preselected for the board, loaded from the file and without internet.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, utimes, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import semver from 'semver';
import { FIRMWARE_ONLY, FIRMWARE_WITH_SERVO_TESTER, bundledReleases, bundledVariant } from '../js/firmwareReleases.js';
import { listBundledFirmware } from '../js/main/bundledFirmware.js';
import { openFlasher, readFlasher } from './helpers/flasherHarness.mjs';

const DATE = '2026-12-27T10:00:00.000Z';
const files = names => names.map(name => ({ name, path: '/app/firmware/' + name, date: DATE }));
const TESTER = 'inav-grumpys-unofficial-beta-with-servotester_10.0.0_MATEKF405.hex';
const PLAIN = 'inav_10.0.0_MATEKF405.hex';
const SMALL = 'inav_10.0.0_SMALLBOARD.hex'; // the servo tester does not fit
const ONLY_HERE = 'inav-grumpys-unofficial-beta-with-servotester_10.0.0_MATEKH743.hex';
const BUNDLED = files([TESTER, ONLY_HERE, PLAIN, SMALL]);

const official = {
    tag_name: '10.0.0', name: '10.0.0', prerelease: false, body: '', html_url: '', published_at: '2026-12-01T10:00:00Z',
    assets: [PLAIN, 'inav_10.0.0_OTHERBOARD.hex'].map(name => ({ name, browser_download_url: 'https://download/' + name })),
};

test('the hex files of the folder are listed; a missing folder is an empty list', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'bundled-firmware-'));
    try {
        assert.deepEqual(await listBundledFirmware(directory), []);
        for (const name of [PLAIN, TESTER, 'README.md']) {
            await writeFile(path.join(directory, name), '');
            await utimes(path.join(directory, name), new Date(DATE), new Date(DATE));
        }
        assert.deepEqual(await listBundledFirmware(directory), [
            { name: TESTER, path: path.join(directory, TESTER), date: DATE },
            { name: PLAIN, path: path.join(directory, PLAIN), date: DATE },
        ]);
    } finally {
        await rm(directory, { recursive: true });
    }
    assert.deepEqual(await listBundledFirmware(directory), []);
});

test('files become one release per version, other names are left out', () => {
    const releases = bundledReleases(files([TESTER, PLAIN, 'inav_10.1.0-rc2_MATEKF405.hex', 'inav_MATEKF405.hex', 'other.hex', 'inav_10.0.0_MATEKF405.uf2']));
    assert.deepEqual(releases.map(({ tag_name, bundled, assets }) => [tag_name, bundled, assets.map(asset => asset.name)]), [
        ['10.0.0', true, [TESTER, PLAIN]],
        ['10.1.0-rc2', true, ['inav_10.1.0-rc2_MATEKF405.hex']],
    ]);
    assert.equal(releases[0].assets[0].browser_download_url, '/app/firmware/' + TESTER);
});

test('the preselected variant: with the servo tester, else without, else none', () => {
    const file = (variant, bundled) => ({ variant, bundled });
    assert.equal(bundledVariant([file('firmware-only', true), file('with-servotester', true)]), 'with-servotester');
    assert.equal(bundledVariant([file('with-servotester'), file('firmware-only', true)]), 'firmware-only');
    assert.equal(bundledVariant([file('servotester-only', true), file('firmware-only')]), null);
    assert.equal(bundledVariant([]), null);
});

test('the restore is offered where the settings were reset: after a full chip erase, and after a test build without it', () => {
    const source = readFileSync(new URL('../tabs/firmware_flasher_restore.js', import.meta.url), 'utf8');
    const start = source.indexOf('    onFlashComplete() {');
    const method = source.slice(start, source.indexOf('\n    }\n', start) + 6);
    const done = (flow, backupVersion = '10.0.0') => {
        const did = [];
        const stubs = {
            FC: { CONFIG: {} }, GUI: { log() {} }, i18n: { getMessage: key => key }, semver,
            BackupRestore: { getLastAutoBackup: () => ({ data: '', filePath: '' }), clearLastAutoBackup() {} },
            MigrationHandler: { extractBackupVersion: () => backupVersion },
        };
        new Function(...Object.keys(stubs), `return { ${method} };`)(...Object.values(stubs)).onFlashComplete.call({
            _options: {}, _skipAutoRestore: false, _targetVersion: '10.0.0', ...flow,
            _offerAutoRestore: () => did.push('restore'), _showBackupSavedMessage: key => did.push(key),
        });
        return did;
    };
    const saved = ['backupRestoreFlashCompleteBackupSaved'];
    assert.deepEqual(done({ _settingsReset: true }), ['restore']);
    assert.deepEqual(done({ _options: { erase_chip: true } }, '9.0.1'), ['restore']);
    assert.deepEqual(done({}), saved);
    // 9.x without a full chip erase: the user was warned that nothing is restored then
    assert.deepEqual(done({ _settingsReset: true, _skipAutoRestore: true }, '9.0.1'), saved);
});

test('the folder ships with the packaged app, which reads it from its resources', () => {
    const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
    assert.match(read('forge.config.js'), /extraResource: \[[^\]]*'resources\/firmware'/);
    assert.match(read('js/main/main.js'), /app\.isPackaged\s*\? path\.join\(process\.resourcesPath, 'firmware'\)/);
});

describe('the flasher tab', () => {
    let flasher;
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const texts = () => flasher.versions().slice(1).map(option => option.text);
    const boards = () => flasher.select('board').options.map(option => option.value);
    const variant = () => flasher.select('firmware_variant').value;
    const chosen = () => flasher.select('firmware_version').selected.summary?.file;
    const loadButton = () => flasher.element('.load_remote_file');

    async function open(bundled) {
        flasher = await openFlasher(...readFlasher(new URL('../', import.meta.url)), bundled);
        flasher.GUI.active_tab = flasher.tab;
        await settle();
    }
    async function load() {
        loadButton().trigger('click');
        await settle();
    }

    for (const network of ['pending', 'offline', 'offline before the files are listed']) {
        test(`choose a board, load, flash: network ${network}`, async () => {
            flasher = await openFlasher(...readFlasher(new URL('../', import.meta.url)), BUNDLED);
            flasher.GUI.active_tab = flasher.tab;
            if (network === 'offline') await settle();
            if (network !== 'pending') {
                flasher.refuse('inav-nightly');
                flasher.refuse('/inav/releases');
            }
            await settle();
            assert.deepEqual(boards(), ['0', 'MATEKF405', 'MATEKH743', 'SMALLBOARD']);

            flasher.choose('board', 'MATEKF405');
            assert.equal(variant(), FIRMWARE_WITH_SERVO_TESTER);
            assert.equal(chosen(), TESTER);
            assert.equal(flasher.note(), null);
            assert.equal(loadButton().content, 'firmwareFlasherButtonLoadTestBuild');
            assert.equal(loadButton().classes.has('disabled'), false);
            assert.equal(flasher.canFlash(), false);

            await load();
            assert.equal(flasher.workers[0].text, '/app/firmware/' + TESTER, 'read from the file');
            flasher.workers[0].done();
            assert.equal(flasher.element('span.progressLabel').content, `firmwareFlasherTestBuildLoaded|${TESTER}|${('/app/firmware/' + TESTER).length}`);
            assert.equal(flasher.element('div.release_info .status').content, 'firmwareFlasherReleaseStatusTestBuild');
            assert.equal(flasher.element('div.release_info .notes').content, 'firmwareFlasherTestBuildNotes');
            assert.equal(flasher.canFlash(), true);
            flasher.element('.flash_firmware').trigger('click');
            assert.deepEqual(flasher.flashed, ['/app/firmware/' + TESTER]);
            // the backup before and the restore after it as with an online release of this version
            assert.equal(typeof flasher.flashOptions[0].onCliReady, 'function');
            assert.equal(flasher.restoreFlows[0].targetVersion, '10.0.0');
            assert.equal(flasher.restoreFlows[0].skipAutoRestore, false);
            assert.equal(flasher.restoreFlows[0].settingsReset, true);
        });
    }

    test('a board where the servo tester does not fit gets the firmware without it', async () => {
        await open(BUNDLED);
        flasher.choose('board', 'MATEKF405');
        flasher.choose('board', 'SMALLBOARD');
        assert.deepEqual([variant(), chosen()], [FIRMWARE_ONLY, SMALL]);
        flasher.choose('board', 'MATEKH743');
        assert.deepEqual([variant(), chosen()], [FIRMWARE_WITH_SERVO_TESTER, ONLY_HERE]);
    });

    test('next to the official release of the same version, marked and first', async () => {
        await open(BUNDLED);
        flasher.answer('/inav/releases', [official]);
        assert.deepEqual(boards(), ['0', 'MATEKF405', 'MATEKH743', 'OTHERBOARD', 'SMALLBOARD']);
        flasher.choose('board', 'MATEKF405');
        flasher.choose('firmware_variant', FIRMWARE_ONLY);
        assert.equal(texts().length, 2);
        assert.match(texts()[0], /^firmwareFlasherTestBuildVersion\|10\.0\.0\|MATEKF405\|/);
        assert.match(texts()[1], /^10\.0\.0 - MATEKF405 - .* \(stable\)$/);
        assert.equal(chosen(), PLAIN);

        flasher.choose('firmware_version', '10.0.0');
        assert.equal(flasher.select('firmware_version').selected.text, texts()[1]);
        assert.equal(loadButton().content, 'firmwareFlasherButtonLoadOnline');
        await load();
        flasher.answer('https://download/' + PLAIN, 'OFFICIAL');
        flasher.workers[0].done();
        assert.match(flasher.element('span.progressLabel').content, /Loaded Online Firmware/);
        assert.equal(flasher.element('div.release_info .status').content, 'firmwareFlasherReleaseStatusOfficial');
        flasher.element('.flash_firmware').trigger('click');
        assert.ok(!flasher.restoreFlows[0].settingsReset);
    });

    test('a board without a test build goes back to the standard firmware', async () => {
        await open(BUNDLED);
        flasher.answer('/inav/releases', [official]);
        flasher.choose('board', 'MATEKF405');
        flasher.choose('board', 'OTHERBOARD');
        assert.deepEqual([variant(), flasher.select('firmware_version').value], [FIRMWARE_ONLY, '0']);
        assert.equal(loadButton().classes.has('disabled'), true);
    });

    test('online releases arriving late keep the board, the variant and a loaded file', async () => {
        await open(BUNDLED);
        flasher.choose('board', 'MATEKF405');
        flasher.choose('firmware_variant', FIRMWARE_ONLY);
        flasher.answer('/inav/releases', [official]);
        assert.deepEqual([flasher.select('board').value, variant(), chosen(), texts().length], ['MATEKF405', FIRMWARE_ONLY, PLAIN, 2]);

        await open(BUNDLED);
        flasher.choose('board', 'MATEKF405');
        await load();
        flasher.workers[0].done();
        flasher.answer('/inav/releases', [official]);
        assert.equal(flasher.canFlash(), true);
        assert.equal(chosen(), TESTER);
    });

    for (const [what, change] of [
        ['board', () => flasher.choose('board', 'SMALLBOARD')],
        ['version', () => flasher.choose('firmware_version', '10.0.0')],
    ]) {
        test(`a change of the ${what} drops the file still being loaded`, async () => {
            await open(BUNDLED);
            flasher.answer('/inav/releases', [official]);
            flasher.choose('board', 'MATEKF405');
            flasher.choose('firmware_variant', FIRMWARE_ONLY);
            await load();
            change();
            flasher.workers[0].done();
            assert.equal(flasher.canFlash(), false);
        });
    }

    test('a file that cannot be read says so and can be tried again', async () => {
        await open(BUNDLED);
        flasher.answers.readFile = async () => ({ error: new Error('ENOENT') });
        flasher.choose('board', 'MATEKF405');
        await load();
        assert.deepEqual(flasher.workers, []);
        assert.equal(flasher.element('span.progressLabel').content, 'firmwareFlasherHexCorrupted');
        assert.equal(flasher.canFlash(), false);
        assert.equal(loadButton().classes.has('disabled'), false);
    });

    for (const bundled of [undefined, []]) {
        test(`${bundled ? 'an empty folder' : 'the browser build'}: as without test builds`, async () => {
            await open(bundled);
            assert.deepEqual(flasher.versions(), [{ value: '0', text: 'Loading ...' }]);
            flasher.refuse('/inav/releases');
            assert.deepEqual(flasher.versions(), [{ value: '0', text: 'Offline' }]);

            await open(bundled);
            flasher.answer('/inav/releases', [official]);
            flasher.choose('board', 'MATEKF405');
            assert.deepEqual([variant(), flasher.select('firmware_version').value], [FIRMWARE_ONLY, '0']);
        });
    }
});
