# Voices of the Modes & Radio Wizard

One folder per voice, and one per further language of the default voice (`en`), see `js/radioSetup/voices.js`. PCM, 16 bit, mono, 16 kHz.

| Folder | Source |
|---|---|
| `en` | [EdgeTX sound pack](https://github.com/EdgeTX/edgetx-sdcard-sounds) v2.12.3, `edgetx-sdcard-sounds-en`, files unchanged, renamed |
| `es` | the same, `edgetx-sdcard-sounds-es` |
| `eg`, `em`, `sa`, `eb`, `er`, `ed`, `hk`, `cn`, `tw`, `da`, `fr`, `it`, `ko`, `pl`, `pt`, `ru`, `cl`, `se` | Extra voices, only in the package with them: the same, `edgetx-sdcard-sounds-en_us-guy`, `-en_us-michelle`, `-en_us-sara`, `-en_gb-libby`, `-en_gb-ryan`, `-en_gb-glados`, `-hk`, `-cn`, `-tw`, `-da`, `-fr`, `-it`, `-ko`, `-pl`, `-pt`, `-ru`, `-es_cl-catalina`, `-se`. Changed on 2027-01-01: loudness matched to `en` with an all-pass filter, soft clipping and a limiter, all files in 16 kHz, renamed |
| `ep`, `el` | Peter and Livia, artificial voices made for this wizard with Qwen3-TTS VoiceDesign and ZONOS3 Mini, without the recording of a person as a model |

An extra voice without a recording for an announcement has the one of the default voice in its folder, `cl` the Spanish one:

| Folder | Recordings of the default voice |
|---|---|
| `ko` | `altrim`, `satrim` |
| `pt`, `tw` | `altrim`, `autotn`, `satrim` |
| `cn`, `hk`, `cl`, `it` | `altrim`, `autotn`, `osd1`, `osd2`, `osd3`, `osdoff`, `satrim` |
| `ru` | the same and `navwp` |
| `fr` | all but `acrmod`, `lncmod`, `navcrs` |

As the EdgeTX repository says, the Korean voice was made by [@siyeongjang](https://github.com/siyeongjang) with Google Cloud Text-to-Speech, and the Polish one with [ElevenLabs](https://elevenlabs.io). Most of the others come from Microsoft Azure.

The sound files in all folders but `ep` and `el` are part of the EdgeTX sound pack by the EdgeTX project and are licensed under the GNU General Public License, version 2, see `LICENSE` in this folder. They come without any warranty. This license applies to these sound files only, not to INAV Configurator. The texts and scripts they are made from are in the [EdgeTX repository, tag v2.12.3](https://github.com/EdgeTX/edgetx-sdcard-sounds/tree/v2.12.3). The voices are synthetic.
