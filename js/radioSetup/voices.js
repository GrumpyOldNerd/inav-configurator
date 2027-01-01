'use strict';

// Voices of the wizard's announcements. Each voice is a folder below resources/radio_voices named after its id,
// with one file <id><sound>.wav per sound of SOUNDS (presets.js). The id at the front keeps the files
// apart from the sound pack of the radio and from each other: they go into the folder of the language the radio is set to
// (EdgeTX plays from no other, functions.cpp playCustomFunctionFile()), on Ethos into every voice folder
// (js/main/ethosStorage.js), whatever language the voice speaks. An id has 2
// characters, a sound 6 at most: EdgeTX stores 8 (LEN_FUNCTION_NAME).
// Offered, in this order: a voice whose folder is there, and Amber, which the pilot adds (js/main/amberVoice.js). The name
// of the default voice is in the locale files.
export const AMBER_VOICE = 'ea';
export const VOICES = Object.freeze([
    { id: 'en' },
    { id: AMBER_VOICE, name: 'Amber' },
    { id: 'ep', name: 'Peter' },
    { id: 'el', name: 'Livia' },
]);

export const DEFAULT_VOICE = 'en';
const DEFAULT_LANGUAGE = 'en';   // EdgeTX without ttsLanguage in radio.yml
const DEFAULT_VOICE_LANGUAGES = ['es'];   // besides English; the files of a language are a folder like that of a voice

// Folders a package has to hold
export const BUNDLED_FOLDERS = [...VOICES.map(({ id }) => id).filter((id) => id !== AMBER_VOICE), ...DEFAULT_VOICE_LANGUAGES];

export const isVoice = (id) => VOICES.some((voice) => voice.id === id);

// The files of announcements <voice id><sound>: [{ voice, file }]
export const soundFiles = (names) => names.map((name) => ({ voice: name.slice(0, 2), file: `${name}.wav` }));

// Bundled file [folder, name] of an announcement for a radio of this language: the default voice speaks it where it can. The
// name on the radio stays that of the announcement, a model does not know the language.
export function bundledFile({ voice, file }, language) {
    const folder = voice === DEFAULT_VOICE && DEFAULT_VOICE_LANGUAGES.includes(language) ? language : voice;
    return [folder, folder + file.slice(2)];
}

// Announcements of the wizard's voices a model file plays: [{ voice, file }], each once
export function modelSounds(modelText) {
    const names = new Set([...modelText.matchAll(/^\s*def: "([a-z0-9]{3,8}),1,!1x"\s*$/gm)].map((m) => m[1]));
    return soundFiles([...names].filter((name) => isVoice(name.slice(0, 2))));
}

// Folder below SOUNDS/ the radio plays from
export function soundLanguage(radioYml) {
    const found = /^ttsLanguage:\s*"?([a-z]{2})"?\s*$/m.exec(radioYml);
    return found ? found[1] : DEFAULT_LANGUAGE;
}
