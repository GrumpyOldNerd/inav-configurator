#!/usr/bin/env node
/**
 * "Save Settings to Radio" for an Ethos row in the tab (tabs/auxiliary.js applyEthosRadioWizardToRadio() and its
 * helpers), with stand-ins for the main process (window.electronAPI), the dialogs and the computed model. The order of
 * the steps, and that any failure or Cancel on the way writes nothing: no backup, no model file.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ETHOS_BOARDS, ETHOS_MIN_FIRMWARE, ethosRowTargets, nextEthosModelFile } from '../js/radioSetup/index.js';
import { tabSource as source, tabBlock as block, evaluate } from './helpers/tabSource.mjs';

const messages = JSON.parse(readFileSync(new URL('../locale/en/messages.json', import.meta.url), 'utf8'));
const text = (key, params = []) => (messages[key] ? params.reduce((t, p, i) => t.replaceAll(`$${i + 1}`, p), messages[key].message) : '');

const FUNCTIONS = ['radioWizardSdText', 'radioWizardSdJoin', 'radioWizardCancelOr', 'radioWizardEthosText', 'radioWizardEthosCall', 'radioWizardEthosNow',
    'askRadioWizardEthosTarget', 'readyRadioWizardEthosSimulator', 'askRadioWizardEthosFolder', 'radioWizardEthosProblems', 'applyEthosRadioWizardToRadio'];

// One run of the flow. api: answers of the main process by name; answers: the dialogs' answers in order
async function flow({ api = {}, answers = [true, true, true], ethosOk = true, folder = '/media/radio', patchAfter = null } = {}) {
    const log = [];
    const asked = [];
    const notices = [];
    let patch = { name: 'Glider', mixes: [{ key: 'free' }] };
    const computed = () => ({
        view: { ranges: [{ id: 0, channel: 5, start: 1500, end: 2100 }] },
        edgetx: { rcmap: 'AETR' },
        radioFindings: [],
        ethos: { ok: ethosOk, target: 'X20', modelName: 'Glider', patch, channels: [{ channel: 5, kind: 'switch', sw: 'SF', member: 5, simKind: '2POS', values: [-1024, 1024], modes: [[], [0]] }] },
    });
    const calls = {
        ethosSimStatus: async (t) => ({ ok: true, target: t, url: 'https://example.invalid/X.zip', bytes: 9089555, release: '26.2.1', cached: true }),
        ethosSimDownload: async (t) => ({ ok: true, target: t, dir: '/cache/X20S' }),
        ethosRadioInspect: async (root) => ({ ok: true, root, models: ['model00.bin'], radioBin: true, identity: 'id1' }),
        ethosMakeModel: async (req) => ({ ok: true, token: 'tok', bytes: 3, target: req.target, file: req.file }),
        ethosRadioBackup: async (root) => ({ ok: true, root, dir: '/backups/radio-sd-x-ethos-x20s', files: 2, bytes: 10 }),
        ethosRadioWriteModel: async (root, o) => ({ ok: true, root, path: `${root}/models/${o.file}`, file: o.file, backupDir: o.backupDir }),
        getBackupDir: async () => '/backups',
        ...api,
    };
    const electronAPI = Object.fromEntries(Object.entries(calls).map(([name, fn]) => [name, async (...args) => { log.push([name, ...args]); return fn(...args); }]));
    const scope = {
        window: { electronAPI }, radioWizardShown: true, radioWizardState: { transmitter: 'x20' },
        radioWizardEthosShown: () => true,
        radioWizardCompute: () => { if (patchAfter && asked.length >= 2) patch = patchAfter; return computed(); },
        radioWizardEthosModel: () => { throw new Error('only one target'); },
        ethosRowTargets, ethosSweepPlan: () => [{ label: 'start' }, { label: 'SF 1' }], ETHOS_BOARDS, ETHOS_MIN_FIRMWARE, nextEthosModelFile,
        radioWizardPlainMessage: text, radioWizardFindingTexts: () => [],
        radioWizardAsk: async (options) => { asked.push(options); return answers[asked.length - 1]; },
        radioWizardNotice: async (title, options) => { notices.push(options); },
        radioWizardProgress: () => ({ close() {} }),
        dialog: { showOpenDialog: async () => (folder ? { canceled: false, filePaths: [folder] } : { canceled: true, filePaths: [] }) },
        store: { get: () => null, set: (k, v) => log.push(['store', k, v]) },
        GUI: { log() {} }, console: { error() {} }, $: () => { throw new Error('no jQuery needed'); },
    };
    await evaluate([block(/^const RADIO_WIZARD_ETHOS_STORE_KEY = .*$/m), block(/^const RADIO_WIZARD_ETHOS_PROBLEMS_SHOWN = .*$/m), ...FUNCTIONS.map(source)],
        scope, 'applyEthosRadioWizardToRadio')('Save Settings to Radio');
    return { log, asked, notices, names: log.map((l) => l[0]) };
}

const writes = (names) => names.filter((n) => n === 'ethosRadioBackup' || n === 'ethosRadioWriteModel');

describe('Save Settings to Radio, Ethos', () => {
    test('the steps in order; the checked file under the free number with the token, after the backup', async () => {
        const r = await flow();
        assert.deepEqual(r.names, ['ethosSimStatus', 'ethosRadioInspect', 'store', 'ethosMakeModel', 'getBackupDir', 'ethosRadioBackup', 'ethosRadioWriteModel']);
        const make = r.log.find((l) => l[0] === 'ethosMakeModel')[1];
        assert.deepEqual([make.target, make.file, make.patch.name, make.steps.length, make.ranges.length], ['X20', 'model01.bin', 'Glider', 2, 1]);
        assert.deepEqual(r.log.find((l) => l[0] === 'ethosRadioBackup').slice(1), ['/media/radio', { target: 'X20', expectedIdentity: 'id1' }]);
        assert.deepEqual(r.log.find((l) => l[0] === 'ethosRadioWriteModel').slice(1),
            ['/media/radio', { token: 'tok', file: 'model01.bin', expectedIdentity: 'id1', backupDir: '/backups/radio-sd-x-ethos-x20s' }]);
        // the confirmation names the radio, the new file and the backup folder, and carries the beta note
        const confirm = r.asked[1];
        assert.deepEqual(confirm.rows.slice(0, 3), [
            [text('auxiliaryRadioWizardEthosRowRadio'), 'X20, Ethos 26.2+'],
            [text('auxiliaryRadioWizardSdRowTarget'), '/media/radio/models/model01.bin', 'path'],
            [text('auxiliaryRadioWizardSdRowBackup'), '/backups/radio-sd-…-ethos-x20', 'path'],
        ]);
        assert.ok(confirm.notes.includes(text('auxiliaryRadioWizardEthos')));
        assert.deepEqual(r.notices.map((n) => n.intro), [text('auxiliaryRadioWizardSdWrittenTitle')]);
    });

    test('not downloaded yet: asked with source and size first; Cancel: nothing downloaded, nothing written', async () => {
        const status = async (t) => ({ ok: true, target: t, url: 'https://example.invalid/X.zip', bytes: 9089555, release: '26.2.1', cached: false });
        const cancelled = await flow({ api: { ethosSimStatus: status }, answers: [null] });
        assert.deepEqual(cancelled.names, ['ethosSimStatus']);
        assert.deepEqual(cancelled.asked[0].rows, [[text('auxiliaryRadioWizardEthosRowSource'), 'https://example.invalid/X.zip', 'path'], [text('auxiliaryRadioWizardEthosRowSize'), '8.7 MB']]);
        const yes = await flow({ api: { ethosSimStatus: status }, answers: [true, true, true] });
        assert.deepEqual(yes.names.slice(0, 3), ['ethosSimStatus', 'ethosSimDownload', 'ethosRadioInspect']);
        assert.deepEqual(writes(yes.names), ['ethosRadioBackup', 'ethosRadioWriteModel']);
    });

    test('a download refused (checksum, no network): its text, nothing written', async () => {
        for (const code of ['HASH_MISMATCH', 'NETWORK']) {
            const r = await flow({
                api: { ethosSimStatus: async (t) => ({ ok: true, target: t, url: 'u', bytes: 1, release: '26.2.1', cached: false }), ethosSimDownload: async () => ({ ok: false, code }) },
                answers: [true],
            });
            assert.deepEqual(r.names, ['ethosSimStatus', 'ethosSimDownload'], code);
            assert.deepEqual(r.notices, [{ error: text(`auxiliaryRadioWizardEthosCode_${code}`) }], code);
        }
    });

    test('a deviation in the simulator\'s sweep: the problems shown, nothing written', async () => {
        const problems = [{ code: 'ARM', params: ['SF 0', '5', 'SF'], text: 'x' }, { code: 'VALUE', params: ['SF 0', '5', '100', '-100'], text: 'y' }];
        const r = await flow({ api: { ethosMakeModel: async () => ({ ok: false, code: 'CHECK_FAILED', problems }) } });
        assert.deepEqual(writes(r.names), []);
        assert.deepEqual(r.notices, [{
            error: text('auxiliaryRadioWizardEthosCode_CHECK_FAILED'),
            notes: [text('auxiliaryRadioWizardEthosProblem_ARM', ['SF 0', '5', 'SF']), text('auxiliaryRadioWizardEthosProblem_VALUE', ['SF 0', '5', '100', '-100'])],
        }]);
        const timeout = await flow({ api: { ethosMakeModel: async () => ({ ok: false, code: 'TIMEOUT' }) } });
        assert.deepEqual([writes(timeout.names), timeout.notices[0].error], [[], text('auxiliaryRadioWizardEthosCode_TIMEOUT')]);
    });

    test('many problems: the first ten and how many more', async () => {
        const problems = Array.from({ length: 13 }, (_, i) => ({ code: 'STRAY', params: [`s${i}`, '9', '5'], text: '' }));
        const r = await flow({ api: { ethosMakeModel: async () => ({ ok: false, code: 'CHECK_FAILED', problems }) } });
        assert.equal(r.notices[0].notes.length, 11);
        assert.equal(r.notices[0].notes[10], text('auxiliaryRadioWizardEthosProblemsMore', ['3']));
    });

    test('Cancel at the connect question, in the folder dialog or at the confirmation: nothing written', async () => {
        assert.deepEqual(writes((await flow({ answers: [null] })).names), []);
        assert.deepEqual((await flow({ folder: null })).names, ['ethosSimStatus']);
        const atConfirm = await flow({ answers: [true, null] });
        assert.deepEqual(atConfirm.names, ['ethosSimStatus', 'ethosRadioInspect', 'store', 'ethosMakeModel', 'getBackupDir']);
    });

    test('not the radio, no free model number, a model changed while asked: nothing written', async () => {
        const noModels = await flow({ api: { ethosRadioInspect: async () => ({ ok: false, code: 'NO_MODELS_DIR' }) } });
        assert.deepEqual([writes(noModels.names), noModels.notices], [[], [{ error: text('auxiliaryRadioWizardEthosCode_NO_MODELS_DIR') }]]);
        const all = Array.from({ length: 100 }, (_, n) => `model${String(n).padStart(2, '0')}.bin`);
        const full = await flow({ api: { ethosRadioInspect: async (root) => ({ ok: true, root, models: all, identity: 'i' }) } });
        assert.deepEqual([full.names.includes('ethosMakeModel'), full.notices], [false, [{ error: text('auxiliaryRadioWizardEthosNoFreeModel') }]]);
        const changed = await flow({ patchAfter: { name: 'Other', mixes: [] } });
        assert.deepEqual([writes(changed.names), changed.notices], [[], [{ error: text('auxiliaryRadioWizardControlStale') }]]);
    });

    test('a backup that fails: no write; a write that fails: its text with the backup folder', async () => {
        const backup = await flow({ api: { ethosRadioBackup: async () => ({ ok: false, code: 'CHANGED' }) } });
        assert.deepEqual(writes(backup.names), ['ethosRadioBackup']);
        assert.deepEqual(backup.notices, [{ error: text('auxiliaryRadioWizardSdBackupFailed', [text('auxiliaryRadioWizardEthosCode_CHANGED')]) }]);
        const write = await flow({ api: { ethosRadioWriteModel: async () => ({ ok: false, code: 'NOT_CHECKED' }) } });
        assert.deepEqual(write.notices, [{ error: text('auxiliaryRadioWizardSdWriteFailed', [text('auxiliaryRadioWizardEthosCode_NOT_CHECKED'), '/backups/radio-sd-x-ethos-x20s']) }]);
    });

    test('an Ethos model that may not go to the radio: nothing asked', async () => {
        assert.deepEqual((await flow({ ethosOk: false })).names, []);
    });

    test('a row whose targets differ (XE / XE RS): the pilot picks the model; one group: no question', async () => {
        const ask = async (transmitter, answer) => {
            const options = [];
            const select = { value: undefined, attr() { return select; }, append(o) { options.push(o); return select; }, val() { return select.value; } };
            const option = () => { const o = { v: null, t: null, val(v) { o.v = v; return o; }, text(t) { o.t = t; return o; } }; return o; };
            const asked = [];
            const picked = await evaluate([source('radioWizardCancelOr'), source('askRadioWizardEthosTarget')], {
                ethosRowTargets, radioWizardState: { transmitter }, radioWizardPlainMessage: text, radioWizardNotice: async () => {},
                $: (html) => (html === '<select>' ? select : option()),
                radioWizardAsk: async (o) => { asked.push(o); select.value = options[1] && options[1].v; return answer; },
            }, 'askRadioWizardEthosTarget')('t');
            return { picked, options: options.map((o) => [o.v, o.t]), asked: asked.length };
        };
        assert.deepEqual(await ask('xe', 'next'), { picked: 'XERS', options: [['XE', 'XE, XES'], ['XERS', 'XERS, XERSHD']], asked: 1 });
        assert.deepEqual((await ask('xe', null)).picked, null);
        assert.deepEqual(await ask('x20', 'next'), { picked: 'X20', options: [], asked: 0 });
        assert.deepEqual(await ask('x20proaw', 'next'), { picked: 'X20PROAW', options: [], asked: 0 });
    });

    test('every code of the main process has a text', () => {
        const codes = ['UNKNOWN_TARGET', 'NOT_CACHED', 'CACHE_DAMAGED', 'HTTP', 'NETWORK', 'TOO_LARGE', 'HASH_MISMATCH', 'BAD_ARCHIVE', 'CACHE_WRITE', 'BAD_TARGET',
            'BAD_MODEL', 'TIMEOUT', 'SIMULATOR', 'CHECK_FAILED', 'NOT_CHECKED', 'BUSY', 'NOT_ABSOLUTE', 'NOT_DIRECTORY', 'NOT_FOUND', 'NO_MODELS_DIR', 'TOO_MANY_FILES',
            'CHANGED', 'BACKUP_VERIFY_FAILED', 'NO_BACKUP', 'BAD_CONTENT', 'TARGET_EXISTS', 'WRITE_VERIFY_FAILED', 'FAILED', 'READ_ONLY', 'NO_SPACE', 'CARD_GONE'];
        codes.forEach((code) => assert.ok(text(`auxiliaryRadioWizardEthosCode_${code}`) || text(`auxiliaryRadioWizardSdCode_${code}`), code));
        ['CONVERT', 'UNREADABLE', 'READBACK', 'LOAD', 'RUNNING', 'SWEEP_INCOMPLETE', 'STRAY', 'VALUE', 'RANGES', 'ARM']
            .forEach((code) => assert.ok(text(`auxiliaryRadioWizardEthosProblem_${code}`), code));
        ['NO_TABLE', 'ARM_PAIR', 'BAD_CHANNEL', 'UNKNOWN_SWITCH', 'SWITCH_KIND', 'KNOB_STEPS', 'KNOB_SOURCE', 'KNOB_ASSUMED', 'CHANNEL_TWICE', 'NO_BASICS', 'RF_NOT_SET']
            .forEach((code) => assert.ok(text(`auxiliaryRadioWizardEthos_${code}`), code));
    });
});
