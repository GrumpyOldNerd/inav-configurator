#!/usr/bin/env node
/**
 * The automatic backup before flashing: the servo tester only firmware has no
 * 'diff' command, and its error must not be saved as the settings of the board,
 * nor mixer rules written in part (js/heldSaves.js).
 *
 * js/backup_restore.js pulls in the app state, so its source is run
 * against stubs.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../js/backup_restore.js', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '')
    .replace(/^export default .*$/m, '');
/** Returns what was saved as a backup, and whether the flasher was told that there is none, when the board answers 'diff all' with this text */
async function backupOf(answer, savesHeld = false) {
    const saved = [];
    const BackupRestore = new Function('FC', 'mspQueue', 'GUI', 'i18n', `${source}; return BackupRestore;`)({ CONFIG: {} }, { savesHeld }, { log() {} }, { getMessage: k => k });
    BackupRestore._cleanDiffOutput = output => output;
    BackupRestore._saveAutoBackup = async output => { saved.push(output); return { filePath: '' }; };

    let receive;
    const connection = {
        addOnReceiveCallback(callback) { receive = callback; },
        removeOnReceiveCallback() {},
        send() { receive({ data: new TextEncoder().encode(answer).buffer }); },
    };
    let told = false;
    await new Promise(finished => BackupRestore.captureCliDiffAll(connection, null, finished, done => { told = true; done(); }));
    return { saved, told };
}

test('settings are saved', async () => {
    const answer = 'diff all\r\n# version\r\n# INAV/MATEKF405 10.1.0 Dec  8 2026\r\nset name = A\r\nsave\r\n\r\n# ';
    assert.deepEqual(await backupOf(answer), { saved: [answer], told: false });
});

test('the error of a firmware without diff is not', async () => {
    assert.deepEqual(await backupOf("diff all\r\n### ERROR: Unknown command, try 'help'\r\n# "), { saved: [], told: true });
});

test('nor are mixer rules written in part: the restore after flashing would save them', async () => {
    assert.deepEqual(await backupOf('diff all\r\n# version\r\nset name = A\r\nsave\r\n\r\n# ', true), { saved: [], told: true });
});
