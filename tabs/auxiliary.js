'use strict';


import wNumb from 'wnumb/wNumb';
import noUiSlider from 'nouislider';

import mspHelper from './../js/msp/MSPHelper';
import MSPCodes from './../js/msp/MSPCodes';
import MSP from './../js/msp';
import GUI from './../js/gui';
import FC from './../js/fc';
import adjustBoxNameIfPeripheralWithModeID from './../js/peripherals';
import i18n from './../js/localization';
import interval from './../js/intervals';
import store from './../js/store';
import CONFIGURATOR from './../js/data_storage';
import { videoSystemChoices, needsMspDisplayPort, hasMspDisplayPort, hasLegacyDjiPort } from './../js/osdVideoSystems';
import { RADIO_WIZARD_STORE_KEY, RADIO_WIZARD_TRANSMITTERS, normalizeWizardState, pickVideoSystem } from './../js/radioWizard';
import {
    VIDEO_SYSTEM_SETTING, VIDEO_SYSTEM_NEEDS_REBOOT, isArmed, compareVideoSystem, encodeVideoSystem,
    videoSystemLocks, modeRangesChanged, createVideoSystemWriter,
} from './../js/radioWizardVideo';
import { STAGES, TEMPLATES, PROFILES, EDGETX_BOARDS, DEFAULT_MODEL_NAME } from './../js/radioSetup/index.js';
import { parseRadioYaml, compareRadioWithTemplate, sdWritePlan, modelPlacement } from './../js/radioSetup/radioSd.js';
import {
    RADIO_WIZARD_SETUP_STORE_KEY, normalizeWizardSetup, setCellOverride, cellChoices,
    buildWizardView, planApply, edgetxExport,
} from './../js/radioWizardPanel';
import { buildAvatarModel, avatarPickTarget, createAvatarLive, AVATAR_FACES, LIVE_NO_SIGNAL, LIVE_OUT_OF_RANGE } from './../js/radioAvatar';
import { renderAvatarSvg } from './../js/radioAvatarSvg';
import dialog from './../js/dialog';
import { radioWizardConfirm } from './../js/radioWizardDialog';
import {
    SERVO_WIZARD_BUILDS_KEY, MAX_LOGIC_CONDITIONS, TRIGGER_MIN, TRIGGER_MAX, TRIGGER_STEP, CAMBER_MIN_GAP,
    BUTTERFLY_MIN_WIDTH, FIRST_AUX_CHANNEL, fcStoreKey, rolesFromStore, readTriggers, camberZone, butterflyActive,
    validateTriggers, planTriggerWrites, sameReading, encodeLogicConditionWrite, runTriggerSave, withTimeout,
} from './../js/gliderTriggers';


var ORIG_AUX_CONFIG_IDS = [];

const auxiliaryTab = {};

auxiliaryTab.initialize = function (callback) {
    GUI.active_tab_ref = this;
    GUI.active_tab = this;

    let LOCAL_AUX_CONFIG = [];
    let LOCAL_AUX_CONFIG_IDS = [];
    let prevChannelsValues = null;

    MSP.send_message(MSPCodes.MSP_MODE_RANGES, false, false, get_box_ids);

    function get_box_ids() {
        MSP.send_message(MSPCodes.MSP_BOXIDS, false, false, function () {
            FC.generateAuxConfig();

            //Copy global settings into local ones
            LOCAL_AUX_CONFIG = Array.from(FC.AUX_CONFIG);
            LOCAL_AUX_CONFIG_IDS = Array.from(FC.AUX_CONFIG_IDS);

            get_rc_data();
        });
    }

    function get_rc_data() {
        MSP.send_message(MSPCodes.MSP_RC, false, false, load_html);
    }

    function load_html() {
        sort_modes_for_display();
        import('./auxiliary.html?raw').then(({default: html}) => GUI.load(html, process_html));
    }

    // This object separates out the dividers. This is also used to order the modes
    const modeSections = {};
        modeSections["Arming"] = ["ARM", "PREARM"];
        modeSections["Flight Modes"] = ["ANGLE", "HORIZON", "MANUAL", "ANGLE HOLD"];
        modeSections["Navigation Modes"] = ["NAV COURSE HOLD", "NAV CRUISE", "NAV POSHOLD", "NAV RTH", "NAV WP", "GCS NAV"];
        modeSections["Flight Mode Modifiers"] = ["NAV ALTHOLD", "HEADING HOLD", "AIR MODE", "SOARING", "SURFACE", "TURN ASSIST"];
        modeSections["Fixed Wing"] = ["AUTO TUNE", "SERVO AUTOTRIM", "AUTO LEVEL TRIM", "AUTO SPEED", "NAV LAUNCH", "LOITER CHANGE", "FLAPERON", "THRUST REVERSE"];
        modeSections["Multi-rotor"] = ["FPV ANGLE MIX", "TURTLE", "MC BRAKING", "HEADFREE", "HEADADJ"];
        modeSections["OSD Modes"] = ["IN FLIGHT MENU", "OSD OFF", "OSD ALT 1", "OSD ALT 2", "OSD ALT 3"];
        modeSections["FPV Camera Modes"] = ["CAMSTAB", "CAMERA CONTROL 1", "CAMERA CONTROL 2", "CAMERA CONTROL 3", "THERMAL CALIBRATE"];
        modeSections["VTOL"] = ["MIXER PROFILE 2", "MIXER TRANSITION"];
        modeSections["Beeper"] = ["BEEPER", "BEEPER MUTE"];
        modeSections["Gimbal"] = ["GIMBAL LEVEL TILT", "GIMBAL LEVEL ROLL", "GIMBAL LEVEL PAN", "GIMBAL HEADTRACKER", "GIMBAL CENTER"];
        modeSections["Misc Modes"] = ["LEDS OFF", "LIGHTS", "HOME RESET", "WP PLANNER", "MISSION CHANGE", "BLACKBOX", "FAILSAFE", "MULTI FUNCTION", "KILLSWITCH", "TELEMETRY", "MSP RC OVERRIDE", "USER1", "USER2", "USER3", "USER4"];

    function sort_modes_for_display() {
        // Sort the modes
        var tmpAUX_CONFIG = [];
        var tmpAUX_CONFIG_IDS =[];
        var found = false;
        var sortedID = 0;

        for (let i=0; i<LOCAL_AUX_CONFIG.length; i++) {
            tmpAUX_CONFIG[i] = LOCAL_AUX_CONFIG[i];
            tmpAUX_CONFIG_IDS[i] = LOCAL_AUX_CONFIG_IDS[i];
        }

        LOCAL_AUX_CONFIG = [];
        LOCAL_AUX_CONFIG_IDS = [];

        for (let categoryModesIndex in modeSections) {
            let categoryModes = modeSections[categoryModesIndex];
            for (let cM=0; cM<categoryModes.length; cM++){
                for(let j=0; j<tmpAUX_CONFIG.length; j++) {
                    if (categoryModes[cM] === tmpAUX_CONFIG[j]) {
                        LOCAL_AUX_CONFIG[sortedID] = tmpAUX_CONFIG[j];
                        LOCAL_AUX_CONFIG_IDS[sortedID] = tmpAUX_CONFIG_IDS[j];
                        ORIG_AUX_CONFIG_IDS[sortedID++] = j;

                        break;
                    }
                }
            }
        }

        // There are modes that are missing from the modeSections object. Add them to the end until they are ordered correctly.
        if (tmpAUX_CONFIG.length > LOCAL_AUX_CONFIG.length) {
            for (let i=0; i<tmpAUX_CONFIG.length; i++) {
                found = false;
                for (let j=0; j<LOCAL_AUX_CONFIG.length; j++) {
                    if (tmpAUX_CONFIG[i] === LOCAL_AUX_CONFIG[j]) {
                        found = true;
                        break;
                    }
                }

                if (!found) {
                    LOCAL_AUX_CONFIG[sortedID] = tmpAUX_CONFIG[i];
                    LOCAL_AUX_CONFIG_IDS[sortedID] = tmpAUX_CONFIG_IDS[i];
                    ORIG_AUX_CONFIG_IDS[sortedID++] = i;
                }
            }
        }
    }

    function createModeSection(sectionName) {
        var modeSectionTemplate = $('#tab-auxiliary-templates .modeSection');
        var newModeSection = modeSectionTemplate.clone();
        $(newModeSection).attr('id', 'section-' + sectionName);
        $(newModeSection).find('.modeSectionName').text(sectionName);

        return newModeSection;
    }

    function createMode(modeIndex, modeId) {
        var modeTemplate = $('#tab-auxiliary-templates .mode');
        var newMode = modeTemplate.clone();
        var modeName = LOCAL_AUX_CONFIG[modeIndex];

        // If the runcam split peripheral is used, then adjust the boxname(BOXCAMERA1, BOXCAMERA2, BOXCAMERA3)
        // If platform is fixed wing, rename POS HOLD to LOITER
        modeName = adjustBoxNameIfPeripheralWithModeID(modeId, modeName);

        $(newMode).attr('id', 'mode-' + modeIndex);
        $(newMode).find('.name').text(modeName);

        $(newMode).data('index', modeIndex);
        $(newMode).data('id', modeId);
        $(newMode).data('origId', ORIG_AUX_CONFIG_IDS[modeIndex]);
        $(newMode).data('modeName', LOCAL_AUX_CONFIG[modeIndex]);

        $(newMode).find('.name').data('modeElement', newMode);
        $(newMode).find('a.addRange').data('modeElement', newMode);

        return newMode;
    }

    function configureRangeTemplate(auxChannelCount) {

        var rangeTemplate = $('#tab-auxiliary-templates .range');

        var channelList = $(rangeTemplate).find('.channel');
        var channelOptionTemplate = $(channelList).find('option');
        channelOptionTemplate.remove();

        //add value to autodetect channel
        let channelOption = channelOptionTemplate.clone();
        channelOption.text(i18n.getMessage('auxiliaryAutoChannelSelect'));
        channelOption.val(-1);
        channelList.append(channelOption);

        for (var channelIndex = 0; channelIndex < auxChannelCount; channelIndex++) {
            channelOption = channelOptionTemplate.clone();
            channelOption.text('CH ' + (channelIndex + 5));
            channelOption.val(channelIndex);
            channelList.append(channelOption);
        }
        channelList.val(0);
    }

    function addRangeToMode(modeElement, auxChannelIndex, range) {
        var modeIndex = $(modeElement).data('index');

        var channel_range = {
                'min': [  900 ],
                'max': [ 2100 ]
            };

        var rangeValues = [1300, 1700]; // matches MultiWii default values for the old checkbox MID range.
        if (range != undefined) {
            rangeValues = [range.start, range.end];
        }

        var rangeIndex = $(modeElement).find('.range').length;

        var rangeElement = $('#tab-auxiliary-templates .range').clone();
        rangeElement.attr('id', 'mode-' + modeIndex + '-range-' + rangeIndex);
        modeElement.find('.ranges').append(rangeElement);

        var channelSlider = $(rangeElement).find('.channel-slider')[0];
        noUiSlider.create(channelSlider,{
            start: rangeValues,
            behaviour: 'snap-drag',
            margin: 50,
            step: 25,
            connect: true,
            range: channel_range,
            format: wNumb({
                decimals: 0
            }),
            pips: {
                mode: 'values',
                values: [900, 1000, 1200, 1400, 1500, 1600, 1800, 2000, 2100],
                density: 4,
                stepped: true
            }
        });

        channelSlider.noUiSlider.on('update', values =>  {
            var elementName =  '#mode-' + modeIndex + '-range-' + rangeIndex;
            $(elementName + ' .lowerLimitValue').text(values[0]);
            $(elementName + ' .upperLimitValue').text(values[1]);
        });

        $(rangeElement).find('.deleteRange').data('rangeElement', rangeElement);

        $(rangeElement).find('a.deleteRange').on('click', function () {
            var rangeElement = $(this).data('rangeElement');
            modeElement.removeClass('inRange');
            rangeElement.remove();
        });

        $(rangeElement).find('.channel').val(auxChannelIndex);

    }

    function process_html() {

        var auxChannelCount = FC.RC.active_channels - 4;

        configureRangeTemplate(auxChannelCount);

        var modeTableBodyElement = $('.tab-auxiliary .modes tbody');
        let modeSelectionID = "";
        let modeSelectionRange = "";

        for (var modeIndex = 0; modeIndex < LOCAL_AUX_CONFIG.length; modeIndex++) {
            // Get current mode category
            for (modeSelectionRange in modeSections) {
                if (modeSections[modeSelectionRange].indexOf(LOCAL_AUX_CONFIG[modeIndex]) != -1) {
                    break;
                }
            }

            // Create divider if needed
            if (modeSelectionRange != modeSelectionID) {
                modeSelectionID = modeSelectionRange;
                var newSection = createModeSection(modeSelectionRange);
                modeTableBodyElement.append(newSection);
            }

            var modeId = LOCAL_AUX_CONFIG_IDS[modeIndex];
            var newMode = createMode(modeIndex, modeId);
            modeTableBodyElement.append(newMode);

            // generate ranges from the supplied AUX names and MODE_RANGE data
            for (var modeRangeIndex = 0; modeRangeIndex < FC.MODE_RANGES.length; modeRangeIndex++) {
                var modeRange = FC.MODE_RANGES[modeRangeIndex];

                if (modeRange.id != modeId) {
                    continue;
                }

                var range = modeRange.range;
                if (!(range.start < range.end)) {
                    continue; // invalid!
                }

                addRangeToMode(newMode, modeRange.auxChannelIndex, range)
            }

        }

        function findFirstUnusedChannel(modeElement) {
            var auxChannelIndexCandidates = [];
            for (var auxChannelIndex = 0; auxChannelIndex < auxChannelCount; auxChannelIndex++) {
                auxChannelIndexCandidates.push(auxChannelIndex);
            }

            $(modeElement).find('.channel').each( function() {
                var valueToRemove = $(this).val();
                auxChannelIndexCandidates = auxChannelIndexCandidates.filter(function(item) {
                    return item != valueToRemove;
                });
            });

            return auxChannelIndexCandidates[0];
        }

        $('a.addRange').on('click', function () {
            var modeElement = $(this).data('modeElement');
            addRangeToMode(modeElement, -1);
        });

        // translate to user-selected language
       i18n.localize();

        // UI Hooks
        $('a.save').on('click', function () {

            // Camber / Butterfly rows: checked first; a refusal sends nothing at all
            const gliderSave = prepareGliderSave();
            if (gliderSave === null) {
                return;
            }
            const previousModeRanges = FC.MODE_RANGES;

            // update internal data structures based on current UI elements

            // we must send this many back to the FC - overwrite all of the old ones to be sure.
            var requiredModesRangeCount = FC.MODE_RANGES.length;

            // Modes this configurator build doesn't recognize (e.g. added by a newer
            // firmware than this local FLIGHT_MODES table knows about) get no row in
            // the UI at all - preserve their existing assignments as-is instead of
            // letting the rebuild below silently disable them.
            var recognizedIds = new Set(LOCAL_AUX_CONFIG_IDS);
            var unrecognizedRanges = FC.MODE_RANGES.filter(function (modeRange) {
                return !recognizedIds.has(modeRange.id);
            });

            FC.MODE_RANGES = [];

            var uniqueModes = [];

            $('.tab-auxiliary .modes .mode').each(function () {
                var modeElement = $(this);
                var modeId = modeElement.data('id');
                $(modeElement).find('.range').each(function() {

                    var rangeValues = $(this).find('.channel-slider')[0].noUiSlider.get(true);
                    var modeRange = {
                        id: modeId,
                        auxChannelIndex: parseInt($(this).find('.channel').val()),
                        range: {
                            start: rangeValues[0],
                            end: rangeValues[1]
                        }
                    };

                    uniqueModes.push(modeElement.find('.name').text());

                    FC.MODE_RANGES.push(modeRange);
                });
            });

            for (var preservedIndex = 0; preservedIndex < unrecognizedRanges.length && FC.MODE_RANGES.length < requiredModesRangeCount; preservedIndex++) {
                FC.MODE_RANGES.push(unrecognizedRanges[preservedIndex]);
            }

            for (var modeRangeIndex = FC.MODE_RANGES.length; modeRangeIndex < requiredModesRangeCount; modeRangeIndex++) {
                var defaultModeRange = {
                    id: 0,
                    auxChannelIndex: 0,
                    range: {
                        start: 900,
                        end: 900
                    }
                };
                FC.MODE_RANGES.push(defaultModeRange);
            }
            //
            // send data to FC
            //
            if (gliderSave.writes.length === 0) {
                mspHelper.sendModeRanges(save_to_eeprom);
            } else {
                // logic conditions first (written, read back, compared), then the mode ranges, then EEPROM once
                runGliderSave(gliderSave, previousModeRanges);
            }

            function save_to_eeprom() {
                MSP.send_message(MSPCodes.MSP_EEPROM_WRITE, false, false, function () {
                    GUI.log(i18n.getMessage('auxiliaryEepromSaved'));
                });
            }
        });


        function update_marker(auxChannelIndex, channelPosition) {

            if (channelPosition < 900) {
                channelPosition = 900;
            } else if (channelPosition > 2100) {
                channelPosition = 2100;
            }

            var percentage = (channelPosition - 900) / (2100-900) * 100;

            $('.modes .ranges .range').each( function () {
                var auxChannelCandidateIndex = $(this).find('.channel').val();
                if (auxChannelCandidateIndex != auxChannelIndex) {
                    return;
                }

                $(this).find('.marker').css('left', percentage + '%');
            });
        }

        // data pulling functions used inside interval timer
        function get_rc_data() {
            MSP.send_message(MSPCodes.MSP_RC, false, false, update_ui);
        }

        function isRangeSelected(modeElement, auxChannelCount) {
            var modeRanges = modeElement.find(' .range');
            for (let r = 0; r < modeRanges.length; r++) {
                // update_marker() never moves the marker for auto-select (-1) or a channel the receiver lacks
                const channel = Number.parseInt($(modeRanges[r]).find('.channel').val(), 10);
                if (!Number.isInteger(channel) || channel < 0 || channel >= auxChannelCount) {
                    continue;
                }
                const markerPosition = Number.parseFloat($(modeRanges[r]).find('.marker')[0].style.left);
                if (!Number.isFinite(markerPosition)) {
                    continue;
                }

                const rangeLow = ($(modeRanges[r]).find('.lowerLimitValue').html() - 900) / (2100-900) * 100;
                const rangeHigh = ($(modeRanges[r]).find('.upperLimitValue').html() - 900) / (2100-900) * 100;

                if ((markerPosition >= rangeLow) && (markerPosition <= rangeHigh)) {
                    return true;
                }
            }
            return false;
        }

        function update_ui() {
            let hasUsedMode = false;
            let acroEnabled = true;
            const acroFail = new Set(["ANGLE", "HORIZON", "MANUAL", "ANGLE HOLD", "NAV RTH", "NAV POSHOLD", "NAV CRUISE", "NAV COURSE HOLD", "NAV WP", "GCS NAV"]);

            var auxChannelCount = FC.RC.active_channels - 4;

            for (var i = 0; i < (auxChannelCount); i++) {
                update_marker(i, FC.RC.channels[i + 4]);
            }

            for (var i = 0; i < LOCAL_AUX_CONFIG.length; i++) {
                var modeElement = $('#mode-' + i);
                const modeActive = FC.isModeBitSet(modeElement.data('origId'));

                // Before the unused-mode skip: the FC forces MANUAL on a fixed wing while sensors calibrate, range or not
                if (modeActive) {
                    $('.mode .name').eq(modeElement.data('index')).data('modeElement').addClass('on').removeClass('inRange').removeClass('off');

                    if (acroFail.has(modeElement.data('modeName'))) {
                        acroEnabled = false;
                    }
                }

                if (modeElement.find(' .range').length == 0) {
                    // if the mode is unused, skip it
                    if (!modeActive) {
                        modeElement.removeClass('off').removeClass('on');
                    }
                    continue;
                }

                hasUsedMode = true;
                if (modeActive) {
                    continue;
                }

                if (isRangeSelected(modeElement, auxChannelCount)) {
                    $('.mode .name').eq(modeElement.data('index')).data('modeElement').removeClass('on').addClass('inRange').removeClass('off');

                    if (acroFail.has(modeElement.data('modeName'))) {
                        acroEnabled = false;
                    }
                } else {
                    // If not, it is shown as disabled.
                    $('.mode .name').eq(modeElement.data('index')).data('modeElement').removeClass('on').removeClass('inRange').addClass('off');
                }
            }

            if (acroEnabled) {
                $('.acroEnabled').addClass('on').removeClass('off');
            } else {
                $('.acroEnabled').removeClass('on').addClass('off');
            }

            let hideUnused = hideUnusedModes && hasUsedMode;
            for (let i = 0; i < LOCAL_AUX_CONFIG.length; i++) {
                let modeElement = $('#mode-' + i);
                if (modeElement.find(' .range').length == 0) {
                    modeElement.toggle(!hideUnused);
                }
            }

           auto_select_channel(FC.RC.channels, FC.RC.active_channels, FC.MISC.rssi_channel);

            $(".modeSection").each(function() {
                $(this).toggle(!hideUnused);
            });

            updateRadioWizardAvatar(acroEnabled);
            updateGliderLive();
        }

        /**
         * Autodetect channel based on maximum deference with previous value
         * minimum value to autodetect is 100
         */
        function auto_select_channel(RC_channels, activeChannels, RSSI_channel) {
            const auto_option = $('.tab-auxiliary select.channel option[value="-1"]:selected');
            if (auto_option.length === 0) {
                prevChannelsValues = null;
                return;
            }

            const fillPrevChannelsValues = function () {
                prevChannelsValues = RC_channels.slice(0); //clone array
            };

            if (!prevChannelsValues || RC_channels.length === 0) return fillPrevChannelsValues();

            let diff_array = RC_channels.map(function(currentValue, index) {
                return Math.abs(prevChannelsValues[index] - currentValue);
            });

            diff_array = diff_array.slice(0, activeChannels);

            const largest = diff_array.reduce(function(x,y){
                return (x > y) ? x : y;
            }, 0);

            //minimum change to autoselect is 100
            if (largest < 100) return fillPrevChannelsValues();

            const indexOfMaxValue = diff_array.indexOf(largest);
            if (indexOfMaxValue >= 4 && indexOfMaxValue != RSSI_channel - 1){ //set channel
                auto_option.parent().val(indexOfMaxValue - 4);
            }

            return fillPrevChannelsValues();
        }

        let hideUnusedModes = false;
        let hideUnusedModesStore = store.get('hideUnusedModes', false);
        $("input#switch-toggle-unused")
            .on('change', function () {
                hideUnusedModes = $(this).prop("checked");
                store.set('hideUnusedModes', hideUnusedModes);
                update_ui();
            })
            .prop("checked", !!hideUnusedModesStore)
            .trigger('change');

        initRadioWizard({ addRangeToMode: addRangeToMode, knownIds: LOCAL_AUX_CONFIG_IDS, auxChannelCount: auxChannelCount });
        initGliderTriggers(auxChannelCount);

        // update ui instantly on first load
        update_ui();

        // enable data pulling
        interval.add('aux_data_pull', get_rc_data, 50);

        $(".tab-auxiliary .acroEnabled").width($("#mode-0 .info").width());

        GUI.content_ready(callback);
    }
};

// Opt-in "Modes & Radio Wizard". "Apply to Modes" only replaces the ranges in this tab's sliders,
// the tab's own Save writes them. The one thing the wizard writes itself is osd_video_system, by its
// own button after a confirmation (writeRadioWizardVideoSystem). Otherwise the FC is only read, and
// only once the wizard is on. Logic without DOM lives in js/radioWizardPanel.js and
// js/radioWizardVideo.js.
let radioWizardState = null;
let radioWizardSetup = null;
let radioWizardTab = null;
// Live state of the avatar; bound to the drawn model, detached while the panel is hidden or the
// tab is left, so the 50 ms MSP_RC tick of the tab then touches nothing.
const radioWizardAvatarLive = createAvatarLive();
let radioWizardAcroActive = false;
// false once the tab is left, until initRadioWizard() runs again for the new DOM.
let radioWizardShown = false;
// What the FC said about osd_video_system: { choices, fcType, osdFeature }, null when not read or
// the FC has no such setting.
let radioWizardVideo = null;
// Radio SD card (js/main/radioSd.js does the file work in the main process). Module-wide, so a
// backup/write still running from an earlier opening of the tab blocks a second one.
//   root: chosen folder; info: last inspect result; radio: parsed RADIO/radio.yml;
//   candidates: EdgeTX cards found; message: last eject/write outcome shown in the status line.
const RADIO_WIZARD_SD_STORE_KEY = 'radio_wizard_sd_path';
const radioWizardSd = { root: null, info: null, radio: null, candidates: [], busy: false, message: null };
let radioWizardSdSeq = 0;
// Module-wide, so a write still running from an earlier opening of the tab blocks a second one.
const radioWizardVideoWriter = createVideoSystemWriter({
    blocker: function () {
        if (!CONFIGURATOR.connectionValid) {
            return 'disconnected';
        }
        return isArmed(FC.CONFIG.armingFlags) ? 'armed' : null;
    },
    writeValue: function (type) {
        return mspHelper.setSetting(VIDEO_SYSTEM_SETTING, type);
    },
    readValue: function () {
        return mspHelper.getSetting(VIDEO_SYSTEM_SETTING).then(function (result) {
            return result ? result.value : null;
        });
    },
    saveToEeprom: function () {
        return MSP.promise(MSPCodes.MSP_EEPROM_WRITE).then(function (result) {
            return result !== false;
        });
    },
});

function saveRadioWizardState() {
    store.set(RADIO_WIZARD_STORE_KEY, radioWizardState);
}

function saveRadioWizardSetup() {
    store.set(RADIO_WIZARD_SETUP_STORE_KEY, radioWizardSetup);
}

// tab: { addRangeToMode, knownIds (box ids with a row), auxChannelCount } from process_html().
function initRadioWizard(tab) {
    radioWizardTab = tab;
    radioWizardShown = true;
    radioWizardState = normalizeWizardState(store.get(RADIO_WIZARD_STORE_KEY, null));
    radioWizardSetup = normalizeWizardSetup(store.get(RADIO_WIZARD_SETUP_STORE_KEY, null));
    radioWizardVideo = null;
    let fcDataLoaded = false;

    const $transmitter = $('#radio-wizard-transmitter');
    RADIO_WIZARD_TRANSMITTERS.forEach(function (tx) {
        $transmitter.append($('<option>').val(tx.id).text(tx.label));
    });
    $transmitter.val(radioWizardState.transmitter).on('change', function () {
        radioWizardState.transmitter = $(this).val();
        saveRadioWizardState();
        renderRadioWizard();
    });

    const $stage = $('#radio-wizard-stage');
    STAGES.forEach(function (stage) {
        $stage.append($('<option>').val(stage).text(i18n.getMessage('auxiliaryRadioWizardStage_' + stage)));
    });
    $stage.val(radioWizardSetup.stage).on('change', function () {
        radioWizardSetup.stage = $(this).val();
        saveRadioWizardSetup();
        renderRadioWizard();
    });

    $('.tab-auxiliary .radio-wizard-assignment').on('change', 'select', function () {
        setRadioWizardCell($(this).data('sw'), $(this).data('pos'), $(this).val());
    });

    // A click on a position of the avatar opens the same choice as the table cell; locked core
    // cells have no .editable class and avatarPickTarget refuses them as well.
    $('.tab-auxiliary .radio-wizard-avatar')
        .on('click', '.radio-avatar-row.editable, .radio-avatar-btn.editable', function (e) {
            openRadioWizardAvatarPicker($(this), e);
        })
        .on('change', '.radio-avatar-picker select', function () {
            setRadioWizardCell($(this).data('sw'), $(this).data('pos'), $(this).val());
        })
        .on('keydown', '.radio-avatar-picker select', function (e) {
            if (e.key === 'Escape') {
                closeRadioWizardAvatarPicker();
            }
        })
        .on('focusout', '.radio-avatar-picker select', function () {
            closeRadioWizardAvatarPicker();
        });

    $('.tab-auxiliary .radio-wizard-reset').on('click', function (e) {
        e.preventDefault();
        radioWizardSetup.overrides[radioWizardState.transmitter] = {};
        saveRadioWizardSetup();
        renderRadioWizard();
    });

    $('.tab-auxiliary .radio-wizard-apply').on('click', function (e) {
        e.preventDefault();
        applyRadioWizardToModes();
    });

    $('.tab-auxiliary .radio-wizard-edgetx').on('click', function (e) {
        e.preventDefault();
        saveRadioWizardEdgetxModel();
    });

    $('.tab-auxiliary .radio-wizard-sd-select').on('click', function (e) {
        e.preventDefault();
        selectRadioWizardSdFolder();
    });
    $('.tab-auxiliary .radio-wizard-sd-search').on('click', function (e) {
        e.preventDefault();
        searchRadioWizardSd();
    });
    $('.tab-auxiliary .radio-wizard-sd-candidates').on('click', 'a', function (e) {
        e.preventDefault();
        useRadioWizardSd(String($(this).data('root')));
    });
    $('.tab-auxiliary .radio-wizard-sd-write').on('click', function (e) {
        e.preventDefault();
        writeRadioWizardSd();
    });
    $('.tab-auxiliary .radio-wizard-sd-eject').on('click', function (e) {
        e.preventDefault();
        ejectRadioWizardSd();
    });
    // The card can be plugged, swapped or pulled while the window is in the background.
    $(window).off('focus.radioWizardSd').on('focus.radioWizardSd', function () {
        if (radioWizardState && radioWizardState.enabled && radioWizardShown) {
            refreshRadioWizardSd();
        }
    });

    $('#radio-wizard-voice').prop('checked', radioWizardState.voice).on('change', function () {
        radioWizardState.voice = $(this).prop('checked');
        saveRadioWizardState();
    });

    $('#radio-wizard-video-system').on('change', function () {
        radioWizardState.videoSystem = $(this).val();
        saveRadioWizardState();
        renderRadioWizardVideo();
    });

    $('.tab-auxiliary .radio-wizard-video-write').on('click', function (e) {
        e.preventDefault();
        writeRadioWizardVideoSystem();
    });
    // Slider moves fire no event here; recheck the locks (unsaved ranges) when the pointer comes near.
    $('.tab-auxiliary .radio-wizard-video').on('mouseenter', renderRadioWizardVideo);

    const showOptions = function () {
        $('.tab-auxiliary .radio-wizard-options, .tab-auxiliary .radio-wizard-panel').toggle(radioWizardState.enabled);
        if (radioWizardState.enabled) {
            renderRadioWizard();
        } else {
            radioWizardAvatarLive.detach();
            $('.tab-auxiliary .radio-wizard-avatar').empty();
        }
        if (radioWizardState.enabled && !fcDataLoaded) {
            fcDataLoaded = true;
            // The stick order is only read, for the channel order of the EdgeTX model.
            mspHelper.loadRcMap(renderRadioWizard);
            loadRadioWizardVideoSystems();
            // The remembered card is checked again on every opening; without one, look for cards.
            // The browser build (js/browser/platform.js) has no SD card access: section hidden.
            const sdAvailable = typeof window.electronAPI.radioSdInspect === 'function';
            $('.tab-auxiliary .radio-wizard-sd').toggle(sdAvailable);
            radioWizardSd.root = sdAvailable ? store.get(RADIO_WIZARD_SD_STORE_KEY, null) || null : null;
            radioWizardSd.candidates = [];
            if (sdAvailable) {
                refreshRadioWizardSd().then(function () {
                    if (!radioWizardSd.root) {
                        searchRadioWizardSd();
                    }
                });
            }
        }
    };
    $('#radio-wizard-enabled').prop('checked', radioWizardState.enabled).on('change', function () {
        radioWizardState.enabled = $(this).prop('checked');
        saveRadioWizardState();
        showOptions();
    });
    showOptions();
}

// The video systems come from the FC's own osd_video_system lookup table, so names and indexes
// match its firmware; which ones are selectable depends on an MSP DisplayPort serial port. Ports,
// features and the value are read again on every opening of the tab, so a port changed in the
// Ports tab counts from the next opening on. Only reads; writing is writeRadioWizardVideoSystem().
function loadRadioWizardVideoSystems() {
    mspHelper.loadFeatures(function () {
        mspHelper.loadSerialPorts(function () {
            const isMspDisplay = hasMspDisplayPort(FC.SERIAL_CONFIG.ports);
            mspHelper.getSetting(VIDEO_SYSTEM_SETTING).then(function (result) {
                const videoTypes = result?.setting?.table?.values;
                if (!videoTypes) {
                    showRadioWizardNoVideo('auxiliaryRadioWizardVideoNoOsd');
                    return;
                }
                radioWizardVideo = {
                    choices: videoSystemChoices(videoTypes, isMspDisplay),
                    fcType: result.value,
                    osdFeature: FC.isFeatureEnabled('OSD'),
                    legacyDji: hasLegacyDjiPort(FC.SERIAL_CONFIG.ports),
                };
                fillRadioWizardVideoSystems(radioWizardVideo.choices, result.value);
            }).catch(function () {
                showRadioWizardNoVideo('auxiliaryRadioWizardVideoReadFailed');
            });
        });
    });
}

// No video system to offer: the dropdown goes, the reason stays visible.
function showRadioWizardNoVideo(reasonKey) {
    radioWizardVideo = null;
    if (!radioWizardShown) {
        return;
    }
    $('.tab-auxiliary .radio-wizard-video label, .tab-auxiliary .radio-wizard-ports-hint').hide();
    $('.tab-auxiliary .radio-wizard-video-write').hide();
    $('.tab-auxiliary .radio-wizard-video-locks').empty();
    $('.tab-auxiliary .radio-wizard-video-status').removeClass('radio-wizard-video-differs').text(radioWizardPlainMessage(reasonKey));
}

function fillRadioWizardVideoSystems(choices, fcType) {
    if (!radioWizardShown) {
        return;
    }
    const $videoSystem = $('#radio-wizard-video-system').empty();
    choices.forEach(function (choice) {
        $videoSystem.append($('<option>').val(choice.name).text(choice.name).prop('disabled', !choice.enabled));
    });
    const selected = pickVideoSystem(choices, radioWizardState.videoSystem, fcType);
    if (selected) {
        $videoSystem.val(selected.name);
    }
    const hintKey = radioWizardVideo?.legacyDji ? 'auxiliaryRadioWizardPortsHintLegacyDji' : 'auxiliaryRadioWizardPortsHint';
    $('.tab-auxiliary .radio-wizard-ports-hint').text(radioWizardPlainMessage(hintKey)).toggle(needsMspDisplayPort(choices));
    renderRadioWizardVideo();
}

// Mode ranges as the sliders show them, read the same way as the tab's Save does.
function radioWizardSliderRanges() {
    const ranges = [];
    $('.tab-auxiliary .modes .mode').each(function () {
        const modeId = $(this).data('id');
        $(this).find('.range').each(function () {
            const values = $(this).find('.channel-slider')[0].noUiSlider.get(true);
            ranges.push({
                id: modeId,
                auxChannelIndex: parseInt($(this).find('.channel').val()),
                range: { start: values[0], end: values[1] },
            });
        });
    });
    return ranges;
}

function radioWizardVideoContext() {
    const video = radioWizardVideo;
    const wizardName = $('#radio-wizard-video-system').val();
    const comparison = video ? compareVideoSystem(video.choices, video.fcType, wizardName) : null;
    const locks = videoSystemLocks({
        connected: CONFIGURATOR.connectionValid,
        osdAvailable: video !== null,
        osdFeature: video ? video.osdFeature : false,
        armed: isArmed(FC.CONFIG.armingFlags),
        choices: video ? video.choices : [],
        fcType: video ? video.fcType : null,
        wizardName: wizardName,
        modesDirty: radioWizardTab ? modeRangesChanged(radioWizardSliderRanges(), FC.MODE_RANGES, radioWizardTab.knownIds) : false,
        busy: radioWizardVideoWriter.isBusy(),
    });
    return { comparison: comparison, locks: locks };
}

// FC value for display: its name, marked when this configurator does not know it.
function radioWizardFcVideoLabel(comparison) {
    if (comparison.fcType === null) {
        return radioWizardPlainMessage('auxiliaryRadioWizardVideoFcUnread');
    }
    if (comparison.fcName === null) {
        return radioWizardPlainMessage('auxiliaryRadioWizardVideoUnknownIndex', [comparison.fcType]);
    }
    return comparison.fcKnown ? comparison.fcName
        : radioWizardPlainMessage('auxiliaryRadioWizardVideoUnknownName', [comparison.fcName]);
}

// Status line FC against wizard, and the write button with its lock reasons. Sends nothing.
function renderRadioWizardVideo() {
    if (!radioWizardShown || !radioWizardVideo) {
        return;
    }
    const { comparison, locks } = radioWizardVideoContext();
    const fcLabel = radioWizardFcVideoLabel(comparison);
    const $status = $('.tab-auxiliary .radio-wizard-video-status');
    if (comparison.inSync) {
        $status.removeClass('radio-wizard-video-differs').text(radioWizardPlainMessage('auxiliaryRadioWizardVideoInSync', [fcLabel]));
    } else {
        $status.addClass('radio-wizard-video-differs').text(radioWizardPlainMessage('auxiliaryRadioWizardVideoDiffers',
            [fcLabel, comparison.wizardName || '-']));
    }
    $('.tab-auxiliary .radio-wizard-video-write').toggle(!comparison.inSync).toggleClass('disabled', locks.length > 0);
    const $locks = $('.tab-auxiliary .radio-wizard-video-locks').empty();
    if (!comparison.inSync) {
        locks.forEach(function (lock) {
            $locks.append($('<li>').text(radioWizardPlainMessage('auxiliaryRadioWizardVideoLock_' + lock)));
        });
    }
}

// The only place the wizard writes to the FC: osd_video_system, after a confirmation naming old and
// new value, then EEPROM and reboot as the other tabs' "Save and Reboot". At most one run at a time.
function writeRadioWizardVideoSystem() {
    const { comparison, locks } = radioWizardVideoContext();
    if (comparison === null || comparison.inSync || locks.length > 0) {
        renderRadioWizardVideo();
        return;
    }
    const type = encodeVideoSystem(radioWizardVideo.choices, comparison.wizardName);
    const fcLabel = radioWizardFcVideoLabel(comparison);
    radioWizardVideoWriter.run({
        type: type,
        oldType: comparison.fcType,
        confirm: function () {
            renderRadioWizardVideo();
            return radioWizardConfirm({
                title: radioWizardPlainMessage('auxiliaryRadioWizardVideoConfirmTitle'),
                intro: radioWizardPlainMessage('auxiliaryRadioWizardVideoConfirm'),
                rows: [
                    [radioWizardPlainMessage('auxiliaryRadioWizardVideoConfirmFc'), fcLabel],
                    [radioWizardPlainMessage('auxiliaryRadioWizardVideoConfirmNew'), comparison.wizardName],
                ],
                notes: VIDEO_SYSTEM_NEEDS_REBOOT ? [radioWizardPlainMessage('auxiliaryRadioWizardVideoConfirmReboot')] : [],
                warning: comparison.fcKnown ? '' : radioWizardPlainMessage('auxiliaryRadioWizardVideoConfirmUnknown', [fcLabel]),
                confirmLabel: radioWizardPlainMessage(VIDEO_SYSTEM_NEEDS_REBOOT ? 'auxiliaryRadioWizardVideoConfirmButtonReboot' : 'auxiliaryRadioWizardVideoConfirmButton'),
                cancelLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogCancel'),
            }).then(function (yes) {
                // Recheck: connection, arming, ports or the choice may have changed meanwhile.
                const now = radioWizardVideoContext();
                const stillLocked = now.locks.filter(function (lock) { return lock !== 'busy'; });
                return Boolean(yes) && stillLocked.length === 0 && now.comparison !== null
                    && now.comparison.wizardName === comparison.wizardName;
            });
        },
    }).then(function (result) {
        finishRadioWizardVideoWrite(result, comparison.wizardName);
    });
}

function finishRadioWizardVideoWrite(result, wizardName) {
    if (result.status === 'busy' || result.status === 'cancelled') {
        renderRadioWizardVideo();
        return;
    }
    if (result.status === 'saved') {
        if (radioWizardVideo) {
            radioWizardVideo.fcType = result.value;
        }
        renderRadioWizardVideo();
        GUI.log(i18n.getMessage('auxiliaryRadioWizardVideoSaved', [wizardName]));
        GUI.tab_switch_cleanup(function () {
            MSP.send_message(MSPCodes.MSP_SET_REBOOT, false, false, function () {
                GUI.log(i18n.getMessage('deviceRebooting'));
                GUI.handleReconnect($('.tab_auxiliary a'));
            });
        });
        return;
    }
    const reason = radioWizardPlainMessage('auxiliaryRadioWizardVideoReason_' + result.reason);
    let text;
    if (result.outcome === 'nothingSent') {
        text = radioWizardPlainMessage('auxiliaryRadioWizardVideoNothingSent', [reason]);
    } else if (result.outcome === 'notStored') {
        text = radioWizardPlainMessage(result.rolledBack ? 'auxiliaryRadioWizardVideoNotStoredRestored'
            : 'auxiliaryRadioWizardVideoNotStored', [reason]);
    } else {
        text = radioWizardPlainMessage('auxiliaryRadioWizardVideoStoreUnconfirmed', [reason]);
    }
    GUI.log(text);
    radioWizardConfirm({
        title: radioWizardPlainMessage('auxiliaryRadioWizardVideoFailedTitle'),
        warning: text,
        confirmLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogOk'),
    });
    // The display shows what the FC holds now, not what was meant to be written.
    if (radioWizardShown && CONFIGURATOR.connectionValid) {
        loadRadioWizardVideoSystems();
    } else {
        renderRadioWizardVideo();
    }
}

// i18n.getMessage escapes parameters for HTML; these texts go into .text() and the wizard's dialogs.
function radioWizardPlainMessage(key, params) {
    const message = i18n.getMessage(key, params);
    return message ? $('<textarea>').html(message).text() : message;
}

function radioWizardFindingText(finding) {
    const text = finding.i18n ? radioWizardPlainMessage(finding.i18n.key, finding.i18n.params) : finding.text;
    return i18n.getMessage('auxiliaryRadioWizardLevel_' + finding.level) + ': ' + (text || finding.text);
}

function fillRadioWizardFindings($list, findings) {
    $list.empty();
    findings.forEach(function (finding) {
        $list.append($('<li>').addClass('radio-wizard-finding-' + finding.level).text(radioWizardFindingText(finding)));
    });
}

// Current view, apply plan and EdgeTX export; recomputed on every change, sends nothing.
function radioWizardCompute() {
    const tx = radioWizardState.transmitter;
    const overrides = radioWizardSetup.overrides[tx] || {};
    const view = buildWizardView({ transmitter: tx, stage: radioWizardSetup.stage, overrides: overrides });
    const plan = planApply({
        view: view,
        knownIds: radioWizardTab.knownIds,
        currentModeRanges: FC.MODE_RANGES,
        auxChannelCount: radioWizardTab.auxChannelCount,
        slotCount: FC.MODE_RANGES.length,
    });
    // With a radio SD card the file name/slot comes from the card's real MODELS/ listing.
    const existingFiles = radioWizardSd.info && radioWizardSd.info.ok ? radioWizardSd.info.modelFiles : [];
    const edgetx = edgetxExport({ view: view, overrides: overrides, rcMap: FC.RC_MAP, existingFiles: existingFiles });
    return { view: view, plan: plan, edgetx: edgetx };
}

function renderRadioWizard() {
    if (!radioWizardState || !radioWizardState.enabled || !radioWizardTab || !radioWizardShown) {
        return;
    }
    const { view, plan, edgetx } = radioWizardCompute();

    const maxPositions = Math.max(1, ...view.rows.map(function (row) { return row.cells.length; }));
    $('.tab-auxiliary .radio-wizard-positions').attr('colspan', maxPositions);
    const $body = $('.tab-auxiliary .radio-wizard-assignment tbody').empty();
    view.rows.forEach(function (row) {
        const $tr = $('<tr>').toggleClass('radio-wizard-unused', !row.channel);
        $tr.append($('<td>').text(row.channel ? 'CH' + row.channel : '-'));
        $tr.append($('<td>').text(row.sw));
        $tr.append($('<td>').text(row.type));
        row.cells.forEach(function (cell) {
            const $td = $('<td>').addClass('radio-wizard-cell').toggleClass('radio-wizard-user', cell.src === 'user');
            $td.append($('<span>').addClass('radio-wizard-position').text(cell.label));
            if (cell.locked) {
                $td.addClass('radio-wizard-locked').append($('<span>').addClass('radio-wizard-core').text(cell.text));
            } else {
                $td.append(radioWizardCellSelect(row.sw, cell.pos, cell.value, cell.text));
            }
            $tr.append($td);
        });
        for (let k = row.cells.length; k < maxPositions; k++) {
            $tr.append($('<td>'));
        }
        $body.append($tr);
    });

    const findings = view.findings.concat(plan.findings);
    const $findings = $('.tab-auxiliary .radio-wizard-main-findings');
    fillRadioWizardFindings($findings, findings);
    if (findings.length === 0) {
        $findings.append($('<li>').text(i18n.getMessage('auxiliaryRadioWizardNoFindings')));
    }

    const $preview = $('.tab-auxiliary .radio-wizard-preview tbody').empty();
    view.ranges.forEach(function (range) {
        $preview.append($('<tr>')
            .append($('<td>').text(range.name))
            .append($('<td>').text('CH' + range.channel))
            .append($('<td>').text(range.sw))
            .append($('<td>').text(range.start + ' - ' + range.end)));
    });

    $('.tab-auxiliary .radio-wizard-apply').toggleClass('disabled', !plan.ok);
    $('.tab-auxiliary .radio-wizard-apply-locked').toggle(!plan.ok);

    $('.tab-auxiliary .radio-wizard-edgetx').toggleClass('disabled', !edgetx.ok);
    $('.tab-auxiliary .radio-wizard-edgetx-locked').toggle(!edgetx.ok);
    $('.tab-auxiliary .radio-wizard-edgetx-path').text(edgetx.path
        ? radioWizardPlainMessage('auxiliaryRadioWizardEdgetxPath', [edgetx.path, edgetx.rcmap]) : '');
    fillRadioWizardFindings($('.tab-auxiliary .radio-wizard-edgetx-findings'), edgetx.findings);

    renderRadioWizardSd(view, edgetx);
    renderRadioWizardAvatar(view);
}

// Choice of one cell, for the table and the avatar alike: free, every mode but ARM, and the
// cell's current value when it holds several modes.
function radioWizardCellSelect(sw, pos, value, text) {
    const choices = cellChoices();
    const freeLabel = i18n.getMessage('auxiliaryRadioWizardCellFree');
    const $select = $('<select>').data('sw', sw).data('pos', pos);
    choices.forEach(function (choice) {
        $select.append($('<option>').val(choice.value).text(choice.label === null ? freeLabel : choice.label));
    });
    if (!choices.some(function (choice) { return choice.value === value; })) {
        $select.append($('<option>').val(value).text(text)); // several modes in one cell
    }
    return $select.val(value);
}

function setRadioWizardCell(sw, pos, encoded) {
    const tx = radioWizardState.transmitter;
    radioWizardSetup.overrides[tx] = setCellOverride(TEMPLATES[tx], PROFILES[tx], radioWizardSetup.overrides[tx], sw, pos, encoded);
    saveRadioWizardSetup();
    renderRadioWizard();
}

// Draws the avatar of the current view anew (front and shoulder) and binds the live state to it;
// nothing of a previous transmitter or stage survives.
function renderRadioWizardAvatar(view) {
    const model = buildAvatarModel(view);
    const texts = {
        title: i18n.getMessage('auxiliaryRadioWizardAvatar'),
        free: i18n.getMessage('auxiliaryRadioWizardCellFree'),
        locked: i18n.getMessage('auxiliaryRadioWizardAvatarLocked'),
        notMixed: i18n.getMessage('auxiliaryRadioWizardAvatarNotMixed'),
        unverified: i18n.getMessage('auxiliaryRadioWizardAvatarUnverified'),
        unplaced: function (list) { return radioWizardPlainMessage('auxiliaryRadioWizardAvatarUnplaced', [list]); },
    };
    const faceTitles = {
        front: i18n.getMessage('auxiliaryRadioWizardAvatarFront'),
        top: i18n.getMessage('auxiliaryRadioWizardAvatarTop'),
    };
    const $avatar = $('.tab-auxiliary .radio-wizard-avatar').empty();
    AVATAR_FACES.forEach(function (face) {
        $('<div>').addClass('radio-avatar-view')
            .append($('<p>').addClass('radio-avatar-face').text(faceTitles[face]))
            .append(renderAvatarSvg(model, face, texts))
            .appendTo($avatar);
    });
    radioWizardAvatarLive.attach(model);
    updateRadioWizardAvatar();
}

function closeRadioWizardAvatarPicker() {
    $('.tab-auxiliary .radio-avatar-picker').remove();
}

function openRadioWizardAvatarPicker($target, event) {
    closeRadioWizardAvatarPicker();
    const target = avatarPickTarget(radioWizardAvatarLive.model, String($target.attr('data-sw')), $target.attr('data-pos'));
    if (!target) {
        return;
    }
    const $view = $target.closest('.radio-avatar-view');
    const offset = $view.offset();
    const $select = radioWizardCellSelect(target.sw, target.pos, target.value, target.text);
    $('<div>').addClass('radio-avatar-picker')
        .css({ left: event.pageX - offset.left, top: event.pageY - offset.top })
        .append($('<span>').text(target.sw + ' ' + target.label))
        .append($select)
        .appendTo($view);
    $select.trigger('focus');
}

function radioWizardModeActive(id) {
    const index = FC.AUX_CONFIG_IDS.indexOf(id);
    return index >= 0 && FC.isModeBitSet(index);
}

// Called from the tab's update_ui() in its 50 ms MSP_RC cycle (no own polling) and after every
// render. Only switches whose live state changed are touched.
function updateRadioWizardAvatar(acroActive) {
    if (acroActive !== undefined) {
        radioWizardAcroActive = acroActive;
    }
    if (!radioWizardState || !radioWizardState.enabled || !radioWizardShown) {
        return;
    }
    const result = radioWizardAvatarLive.tick({
        channels: FC.RC.channels,
        activeChannels: FC.RC.active_channels,
        isModeActive: radioWizardModeActive,
        acroActive: radioWizardAcroActive,
    });
    if (!result) {
        return;
    }
    const $avatar = $('.tab-auxiliary .radio-wizard-avatar');
    result.changed.forEach(function (sw) {
        showRadioWizardAvatarLive($avatar, sw, result.state[sw]);
    });
}

function showRadioWizardAvatarLive($avatar, sw, state) {
    const ofSwitch = '[data-sw="' + sw + '"]';
    const $rows = $avatar.find('.radio-avatar-row' + ofSwitch).removeClass('active on inRange free');
    $rows.find('tspan').removeClass('on inRange');
    const $markers = $avatar.find('.radio-avatar-dot' + ofSwitch + ', .radio-avatar-btn' + ofSwitch).removeClass('active');
    $avatar.find('.radio-avatar-callout' + ofSwitch)
        .toggleClass('nosignal', state.signal === LIVE_NO_SIGNAL)
        .toggleClass('outofrange', state.signal === LIVE_OUT_OF_RANGE);
    let text = state.us === null ? '–' : state.us + ' µs';
    if (state.signal === LIVE_NO_SIGNAL) {
        text = i18n.getMessage('auxiliaryRadioWizardAvatarNoSignal');
    }
    $avatar.find('.radio-avatar-live' + ofSwitch).text(text);
    if (state.pos === null) {
        return;
    }
    const atPos = '[data-pos="' + state.pos + '"]';
    const $row = $rows.filter(atPos).addClass('active ' + state.state);
    $markers.filter(atPos).addClass('active');
    state.modes.forEach(function (m) {
        $row.find('tspan[data-mode="' + m.mode + '"]').addClass(m.state);
    });
}

// Replaces every range in the sliders by the wizard's, after a confirmation. Nothing goes to the
// FC here; the tab's Save sends the sliders as before (ranges of modes without a row stay kept).
function applyRadioWizardToModes() {
    const { plan } = radioWizardCompute();
    if (!plan.ok) {
        return;
    }
    const $modes = $('.tab-auxiliary .modes .mode');
    const shown = $modes.find('.range').length;
    radioWizardConfirm({
        title: radioWizardPlainMessage('auxiliaryRadioWizardApply'),
        intro: radioWizardPlainMessage('auxiliaryRadioWizardApplyConfirm', [shown, plan.ranges.length]),
        confirmLabel: radioWizardPlainMessage('auxiliaryRadioWizardApply'),
        cancelLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogCancel'),
    }).then(function (yes) {
        if (!yes) {
            return;
        }
        // Recheck: the setup may have changed while the dialog was open.
        const current = radioWizardCompute().plan;
        if (!current.ok) {
            return;
        }
        $modes.each(function () {
            $(this).find('.range').remove();
            $(this).removeClass('inRange');
        });
        current.ranges.forEach(function (range) {
            const $mode = $modes.filter(function () { return $(this).data('id') === range.id; }).first();
            radioWizardTab.addRangeToMode($mode, range.auxChannelIndex, range.range);
        });
        GUI.log(i18n.getMessage('auxiliaryRadioWizardApplied', [current.ranges.length]));
    });
}

function saveRadioWizardEdgetxModel() {
    const { edgetx } = radioWizardCompute();
    if (!edgetx.ok) {
        return;
    }
    const options = {
        defaultPath: edgetx.fileName,
        filters: [{ name: 'EdgeTX model', extensions: ['yml'] }],
    };
    dialog.showSaveDialog(options).then(function (result) {
        if (result.canceled || !result.filePath) {
            return;
        }
        window.electronAPI.writeFile(result.filePath, edgetx.yaml).then(function (err) {
            if (err) {
                GUI.log(i18n.getMessage('ErrorWritingFile'));
                console.error(err);
                return;
            }
            GUI.log(i18n.getMessage('auxiliaryRadioWizardEdgetxSaved', [result.filePath, edgetx.path]));
        });
    }).catch(function (err) {
        console.log(err);
    });
}

// ---- Radio SD card: choose, check, back up, write one model, eject --------------------------------
// Pure rules: js/radioSetup/radioSd.js (radio.yml, comparison, gate); file work and the OS rules:
// js/main/radioSd.js and js/main/radioSdPlatform.js in the main process, which check the folder
// again on every call and refuse a write without a verified backup of the same card.

function radioWizardSdText(code, params) {
    return radioWizardPlainMessage('auxiliaryRadioWizardSdCode_' + code, params)
        || radioWizardPlainMessage('auxiliaryRadioWizardSdCodeUnknown', [code]);
}

// Joins for display only, with the separator the folder already uses (no path module here).
function radioWizardSdJoin(root, ...parts) {
    const sep = String(root).includes('\\') ? '\\' : '/';
    return String(root).replace(/[\\/]+$/, '') + sep + parts.join(sep);
}

// Inspects the remembered folder again. A result overtaken by a newer call is dropped (false).
async function inspectRadioWizardSd() {
    const root = radioWizardSd.root;
    const seq = ++radioWizardSdSeq;
    let info = null;
    if (root) {
        try {
            info = await window.electronAPI.radioSdInspect(root);
        } catch (err) {
            console.error(err);
            info = { ok: false, code: 'FAILED', root: root };
        }
    }
    if (seq !== radioWizardSdSeq) {
        return false;
    }
    const wasOk = Boolean(radioWizardSd.info && radioWizardSd.info.ok);
    radioWizardSd.info = info;
    radioWizardSd.radio = info && info.ok ? parseRadioYaml(info.radioYml) : null;
    if (info && info.ok && !wasOk) {
        radioWizardSd.message = null; // a card (re)appeared: an old eject message is stale
    }
    return true;
}

async function refreshRadioWizardSd() {
    if (radioWizardSd.busy) {
        return;
    }
    if (await inspectRadioWizardSd()) {
        renderRadioWizard();
    }
}

async function searchRadioWizardSd() {
    let found = [];
    try {
        found = await window.electronAPI.radioSdCandidates();
    } catch (err) {
        console.error(err);
    }
    radioWizardSd.candidates = Array.isArray(found) ? found : [];
    radioWizardSd.searched = true;
    renderRadioWizard();
}

function selectRadioWizardSdFolder() {
    dialog.showOpenDialog({
        title: radioWizardPlainMessage('auxiliaryRadioWizardSdSelect'),
        properties: ['openDirectory'],
    }).then(function (result) {
        if (!result.canceled && result.filePaths && result.filePaths.length > 0) {
            useRadioWizardSd(result.filePaths[0]);
        }
    }).catch(function (err) {
        console.error(err);
    });
}

function useRadioWizardSd(root) {
    if (radioWizardSd.busy || !root) {
        return;
    }
    radioWizardSd.root = root;
    radioWizardSd.info = null;
    radioWizardSd.message = null;
    store.set(RADIO_WIZARD_SD_STORE_KEY, root);
    refreshRadioWizardSd();
}

function radioWizardSdContext(view, edgetx) {
    const template = TEMPLATES[radioWizardState.transmitter];
    const info = radioWizardSd.info;
    const usedSwitches = view.rows.filter(function (row) { return row.channel; }).map(function (row) { return row.sw; });
    const compare = info && info.ok ? compareRadioWithTemplate(template, radioWizardSd.radio, { usedSwitches: usedSwitches }) : null;
    const plan = sdWritePlan({ sd: radioWizardSd.root ? info : null, compare: compare, edgetx: edgetx });
    return { template: template, info: info, compare: compare, plan: plan };
}

function radioWizardSdStatus(info, plan) {
    if (radioWizardSd.busy) {
        return { level: 'info', text: radioWizardPlainMessage('auxiliaryRadioWizardSdBusy') };
    }
    if (radioWizardSd.message) {
        return radioWizardSd.message;
    }
    if (!radioWizardSd.root || !info) {
        return { level: 'info', text: '' };
    }
    if (!info.ok) {
        let text = radioWizardSdText(info.code);
        if (info.suggestion) {
            text += ' ' + radioWizardPlainMessage('auxiliaryRadioWizardSdSuggestion', [info.suggestion]);
        }
        return { level: info.code === 'NOT_FOUND' ? 'warn' : 'error', text: text };
    }
    const text = plan.target
        ? radioWizardPlainMessage('auxiliaryRadioWizardSdReady', [info.modelFiles.length, plan.target])
        : radioWizardPlainMessage('auxiliaryRadioWizardSdFound', [info.modelFiles.length]);
    return { level: 'info', text: text };
}

function renderRadioWizardSd(view, edgetx) {
    const { info, compare, plan } = radioWizardSdContext(view, edgetx);
    const cardOk = Boolean(info && info.ok);

    const $candidates = $('.tab-auxiliary .radio-wizard-sd-candidates').empty();
    radioWizardSd.candidates.forEach(function (c) {
        if (cardOk && c.root === info.root) {
            return;
        }
        $candidates.append($('<li>').append($('<a href="#">').data('root', c.root)
            .text(radioWizardPlainMessage('auxiliaryRadioWizardSdUse', [c.root, c.board || '?']))));
    });
    if (radioWizardSd.searched && radioWizardSd.candidates.length === 0 && !cardOk) {
        $candidates.append($('<li>').text(radioWizardPlainMessage('auxiliaryRadioWizardSdNoneFound')));
    }

    $('.tab-auxiliary .radio-wizard-sd-path').text(radioWizardSd.root
        ? radioWizardPlainMessage('auxiliaryRadioWizardSdPath', [radioWizardSd.root])
        : radioWizardPlainMessage('auxiliaryRadioWizardSdNoPath'));
    const status = radioWizardSdStatus(info, plan);
    $('.tab-auxiliary .radio-wizard-sd-status')
        .removeClass('radio-wizard-finding-error radio-wizard-finding-warn')
        .addClass(status.level === 'info' ? '' : 'radio-wizard-finding-' + status.level)
        .text(status.text);
    fillRadioWizardFindings($('.tab-auxiliary .radio-wizard-sd-findings'), compare ? compare.findings : []);

    const canWrite = plan.canWrite && !radioWizardSd.busy;
    $('.tab-auxiliary .radio-wizard-sd-write').toggleClass('disabled', !canWrite);
    $('.tab-auxiliary .radio-wizard-sd-locked').text(plan.canWrite ? '' : plan.reasons.map(function (reason) {
        return radioWizardSdText(reason);
    }).join(' '));
    $('.tab-auxiliary .radio-wizard-sd-eject').toggle(cardOk && info.ejectable).toggleClass('disabled', radioWizardSd.busy);
    $('.tab-auxiliary .radio-wizard-sd-select, .tab-auxiliary .radio-wizard-sd-search').toggleClass('disabled', radioWizardSd.busy);
}

function radioWizardSdNotice(title, warning, rows, notes) {
    return radioWizardConfirm({
        title: title,
        rows: rows,
        notes: notes,
        warning: warning,
        confirmLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogOk'),
    });
}

function radioWizardSdMismatchText(compare) {
    const list = compare.mismatches.filter(function (m) { return m.used; }).map(function (m) {
        return radioWizardPlainMessage('auxiliaryRadioWizardSdMismatchItem', [m.sw, m.actual || '-', m.expected]);
    });
    return list.length > 0
        ? radioWizardPlainMessage('auxiliaryRadioWizardSdMismatchConfirm', [list.join(', ')])
        : radioWizardPlainMessage('auxiliaryRadioWizardSdSwitchesUnknownConfirm');
}

// Fresh listing -> confirmation (target, backup folder, list file, differences) -> fresh listing
// again (same card, same target, same model) -> backup with read-back -> write with read-back
// -> how to select the model on the radio. Every step stops on the first failure; the backup
// stays.
async function writeRadioWizardSd() {
    if (radioWizardSd.busy || !radioWizardSd.root) {
        return;
    }
    radioWizardSd.busy = true;
    radioWizardSd.message = null;
    renderRadioWizard();
    try {
        await inspectRadioWizardSd();
        let compute = radioWizardCompute();
        let ctx = radioWizardSdContext(compute.view, compute.edgetx);
        if (!ctx.plan.canWrite) {
            return;
        }
        const root = radioWizardSd.info.root;
        const radio = radioWizardSd.radio;
        const radioHash = radioWizardSd.info.radioHash;
        const target = ctx.plan.target;
        const yaml = compute.edgetx.yaml;
        const needsConfirm = ctx.compare.needsConfirm;
        const backupRoot = await window.electronAPI.getBackupDir();
        const board = ctx.template.edgetxBoard;
        const placement = modelPlacement(EDGETX_BOARDS[board].storage, target);

        const yes = await radioWizardConfirm({
            title: radioWizardPlainMessage('auxiliaryRadioWizardSdWrite'),
            intro: radioWizardPlainMessage('auxiliaryRadioWizardSdConfirm'),
            rows: [
                [radioWizardPlainMessage('auxiliaryRadioWizardSdRowRadio'), radio.board + ', EdgeTX ' + (radio.semver || '?')],
                [radioWizardPlainMessage('auxiliaryRadioWizardSdRowTarget'), radioWizardSdJoin(root, ...target.split('/')), 'path'],
                [radioWizardPlainMessage('auxiliaryRadioWizardSdRowBackup'), radioWizardSdJoin(backupRoot, 'radio-sd-…-' + String(radio.board).toLowerCase()), 'path'],
                [radioWizardPlainMessage('auxiliaryRadioWizardSdRowList'), radioWizardPlainMessage(placement.storage === 'slots'
                    ? 'auxiliaryRadioWizardSdListSlots' : 'auxiliaryRadioWizardSdListColour')],
            ],
            notes: [radioWizardPlainMessage('auxiliaryRadioWizardSdConfirmNever')],
            warning: needsConfirm ? radioWizardSdMismatchText(ctx.compare) : null,
            confirmLabel: radioWizardPlainMessage(needsConfirm ? 'auxiliaryRadioWizardSdWriteAnyway' : 'auxiliaryRadioWizardSdBackupAndWrite'),
            cancelLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogCancel'),
        });
        if (!yes) {
            return;
        }

        // Recheck: card, target and model must still be what the pilot confirmed.
        await inspectRadioWizardSd();
        compute = radioWizardCompute();
        ctx = radioWizardSdContext(compute.view, compute.edgetx);
        const info = radioWizardSd.info;
        if (!ctx.plan.canWrite || info.radioHash !== radioHash || ctx.plan.target !== target
            || compute.edgetx.yaml !== yaml || (ctx.compare.needsConfirm && !needsConfirm)) {
            radioWizardSd.message = { level: 'warn', text: radioWizardPlainMessage('auxiliaryRadioWizardSdChanged') };
            GUI.log(radioWizardSd.message.text);
            return;
        }

        GUI.log(radioWizardPlainMessage('auxiliaryRadioWizardSdBackupStart', [root]));
        const backup = await window.electronAPI.radioSdBackup(root, { board: radio.board, expectedRadioHash: radioHash });
        if (!backup.ok) {
            const text = radioWizardPlainMessage('auxiliaryRadioWizardSdBackupFailed', [radioWizardSdText(backup.code)]);
            radioWizardSd.message = { level: 'error', text: text };
            GUI.log(text + (backup.message ? ' (' + backup.message + ')' : ''));
            radioWizardSdNotice(radioWizardPlainMessage('auxiliaryRadioWizardSdFailedTitle'), text);
            return;
        }
        GUI.log(radioWizardPlainMessage('auxiliaryRadioWizardSdBackupDone', [backup.files, backup.dir]));

        const write = await window.electronAPI.radioSdWriteModel(root, {
            rel: target, text: yaml, expectedRadioHash: radioHash, backupDir: backup.dir,
        });
        if (!write.ok) {
            const text = radioWizardPlainMessage('auxiliaryRadioWizardSdWriteFailed', [radioWizardSdText(write.code), backup.dir]);
            radioWizardSd.message = { level: 'error', text: text };
            GUI.log(text + (write.message ? ' (' + write.message + ')' : ''));
            radioWizardSdNotice(radioWizardPlainMessage('auxiliaryRadioWizardSdFailedTitle'), text);
            return;
        }
        const select = placement.storage === 'slots'
            ? radioWizardPlainMessage('auxiliaryRadioWizardSdSelectSlot', [placement.position, placement.file, DEFAULT_MODEL_NAME])
            : radioWizardPlainMessage('auxiliaryRadioWizardSdSelectList', [placement.file, DEFAULT_MODEL_NAME]);
        radioWizardSd.message = { level: 'info', text: radioWizardPlainMessage('auxiliaryRadioWizardSdWritten', [write.rel]) + ' ' + select };
        GUI.log(radioWizardPlainMessage('auxiliaryRadioWizardSdWrittenLog', [write.path, backup.dir]));
        radioWizardSdNotice(radioWizardPlainMessage('auxiliaryRadioWizardSdWrittenTitle'), null, [
            [radioWizardPlainMessage('auxiliaryRadioWizardSdRowTarget'), write.path, 'path'],
            [radioWizardPlainMessage('auxiliaryRadioWizardSdRowBackup'), backup.dir, 'path'],
        ], [
            select,
            radioWizardPlainMessage('auxiliaryRadioWizardSdModuleNote'),
            radioWizardPlainMessage(info.ejectable ? 'auxiliaryRadioWizardSdEjectNote' : 'auxiliaryRadioWizardSdEjectManual'),
        ]);
    } catch (err) {
        console.error(err);
        radioWizardSd.message = { level: 'error', text: radioWizardSdText('FAILED') };
    } finally {
        radioWizardSd.busy = false;
        await inspectRadioWizardSd();
        renderRadioWizard();
    }
}

async function ejectRadioWizardSd() {
    if (radioWizardSd.busy || !radioWizardSd.root) {
        return;
    }
    radioWizardSd.busy = true;
    radioWizardSd.message = null;
    renderRadioWizard();
    let result;
    try {
        result = await window.electronAPI.radioSdEject(radioWizardSd.root);
    } catch (err) {
        result = { ok: false, code: 'FAILED', message: String(err) };
    }
    if (result.ok) {
        const key = result.poweredOff === false ? 'auxiliaryRadioWizardSdUnmounted' : 'auxiliaryRadioWizardSdEjected';
        radioWizardSd.message = { level: 'info', text: radioWizardPlainMessage(key, [radioWizardSd.root]) };
    } else {
        radioWizardSd.message = { level: 'error', text: radioWizardSdText(result.code) + (result.message ? ' (' + result.message + ')' : '') };
    }
    GUI.log(radioWizardSd.message.text);
    radioWizardSd.busy = false;
    await refreshRadioWizardSd();
}

// ---- Camber and Butterfly: the Servo Wizard's trigger logic conditions as mode rows ---------------
// Logic without DOM: js/gliderTriggers.js. Rows only where the store has lcRoles for this FC and
// the FC holds exactly the expected form; written only with the tab's Save. The slider positions
// snap to the 25 us grid, the model keeps the FC's exact values (e.g. 1333) until a handle is
// moved, so opening and saving never rewrites an untouched threshold.
const GLIDER_READ_TIMEOUT_MS = 15000;
const GLIDER_WRITE_TIMEOUT_MS = 5000;
const glider = {
    shown: false,      // rows belong to the DOM of the open tab
    busy: false,       // a save with logic conditions is running (module-wide, survives a tab change)
    loading: false,
    seq: 0,            // drops a read overtaken by a newer one or by leaving the tab
    roles: null,       // lcRoles from the store, null = no rows at all
    conditions: null,  // the 64 slots as last read, null = not read
    read: null,        // readTriggers() of those
    model: null,       // { camber: { thermal, speed } | null, butterfly: { low, high } | null }
    auxChannelCount: 0,
    lastChannels: '',
};
const GLIDER_PIPS = { mode: 'values', values: [900, 1000, 1200, 1400, 1500, 1600, 1800, 2000, 2100], density: 4, stepped: true };

function initGliderTriggers(auxChannelCount) {
    glider.shown = true;
    glider.auxChannelCount = auxChannelCount;
    glider.conditions = null;
    glider.read = null;
    glider.model = null;
    glider.roles = rolesFromStore(store.get(SERVO_WIZARD_BUILDS_KEY, {}), fcStoreKey(FC.CONFIG.boardIdentifier, FC.CONFIG.uid));
    // Mode channels count for the checks (ARM or another mode on a trigger channel)
    $('.tab-auxiliary table.modes').on('change', 'select.channel', renderGliderFindings);
    if (!glider.roles) {
        return;
    }
    if (glider.busy) {
        // a save from an earlier opening still runs; it reloads the rows when it is done
        glider.loading = true;
        renderGliderTriggers();
        return;
    }
    loadGliderTriggers();
}

// All 64 slots as plain objects, or null (timeout, incomplete read, not connected)
function readGliderConditions() {
    if (!CONFIGURATOR.connectionValid) {
        return Promise.resolve(null);
    }
    const load = new Promise(function (resolve) {
        mspHelper.loadLogicConditions(function () { resolve(true); });
    });
    return withTimeout(load, GLIDER_READ_TIMEOUT_MS, false).then(function (ok) {
        const list = FC.LOGIC_CONDITIONS.get();
        // a slot that did not answer is missing from the list and would shift every index after it
        if (!ok || list.length !== MAX_LOGIC_CONDITIONS) {
            return null;
        }
        return list.map(function (c) {
            return {
                enabled: c.getEnabled() ? 1 : 0, activatorId: c.getActivatorId(), operation: c.getOperation(),
                operandAType: c.getOperandAType(), operandAValue: c.getOperandAValue(),
                operandBType: c.getOperandBType(), operandBValue: c.getOperandBValue(), flags: c.getFlags(),
            };
        });
    });
}

function loadGliderTriggers() {
    const seq = ++glider.seq;
    glider.loading = true;
    glider.conditions = null;
    glider.read = null;
    glider.model = null;
    renderGliderTriggers();
    return readGliderConditions().then(function (conditions) {
        if (seq !== glider.seq || !glider.shown) {
            return;
        }
        glider.loading = false;
        glider.conditions = conditions;
        glider.read = conditions ? readTriggers(conditions, glider.roles) : null;
        const camber = glider.read && glider.read.camber && glider.read.camber.ok ? glider.read.camber : null;
        const butterfly = glider.read && glider.read.butterfly && glider.read.butterfly.ok ? glider.read.butterfly : null;
        glider.model = camber || butterfly ? {
            camber: camber ? { thermal: camber.thermal, speed: camber.speed } : null,
            butterfly: butterfly ? { low: butterfly.low, high: butterfly.high } : null,
        } : null;
        renderGliderTriggers();
    });
}

function gliderText(key, params) {
    return radioWizardPlainMessage(key, (params || []).map(String));
}

function gliderLabel(trigger) {
    return gliderText(trigger === 'camber' ? 'auxiliaryGliderCamber' : 'auxiliaryGliderButterfly');
}

function gliderFullRow(className, $content) {
    return $('<tr>').addClass('glider-row ' + className).append($('<td colspan="2">').append($content));
}

// Rows anew from the model; placed before the Fixed Wing section, else at the end of the table.
function renderGliderTriggers() {
    if (!glider.shown) {
        return;
    }
    const $body = $('.tab-auxiliary table.modes > tbody').first();
    $body.children('.glider-row').remove();
    if (!glider.roles) {
        return;
    }
    const rows = [];
    rows.push(gliderFullRow('glider-section', $('<div class="modeSectionArea">')
        .append($('<p class="modeSectionName">').text(gliderText('auxiliaryGliderSection')))));
    const messages = [];
    if (glider.loading) {
        messages.push(gliderText('auxiliaryGliderReading'));
    } else if (!glider.read) {
        messages.push(gliderText('auxiliaryGliderReadFailed'));
    } else {
        ['camber', 'butterfly'].forEach(function (trigger) {
            const r = glider.read[trigger];
            if (r && !r.ok) {
                messages.push(gliderText('auxiliaryGliderMismatch', [gliderLabel(trigger),
                    gliderText('auxiliaryGliderMismatch_' + r.code, [r.index === undefined ? '' : r.index])]));
            }
        });
    }
    if (!glider.model && messages.length === 0) {
        return; // the store names no camber or butterfly role
    }
    const $notes = $('<div class="glider-notes">');
    if (glider.model) {
        $notes.append($('<p>').text(gliderText('auxiliaryGliderNote')));
    }
    messages.forEach(function (text) {
        $notes.append($('<p class="glider-message">').text(text));
    });
    rows.push(gliderFullRow('glider-info', $notes));
    if (glider.model && glider.model.camber) {
        rows.push(buildGliderCamberRow(glider.read.camber.channel, !glider.read.camber.ungated));
    }
    if (glider.model && glider.model.butterfly) {
        rows.push(buildGliderButterflyRow(glider.read.butterfly.channel, glider.read.butterfly.gate !== null));
    }
    if (glider.model) {
        rows.push(gliderFullRow('glider-findings-row', $('<ul class="radio-wizard-findings glider-findings">')));
    }
    const $anchor = $body.children('[id="section-Fixed Wing"]').first();
    rows.forEach(function ($row) {
        if ($anchor.length) {
            $row.insertBefore($anchor);
        } else {
            $body.append($row);
        }
    });
    if (glider.model) {
        updateGliderLimits();
        renderGliderFindings();
    }
}

// AUX channels as in the mode rows (value = AUX index, so the tab's update_marker() and auto
// detect work on these rows too); a channel beyond the receiver's stays selectable.
function gliderChannelSelect(channel) {
    const $select = $('<select class="channel">');
    $select.append($('<option>').val(-1).text(i18n.getMessage('auxiliaryAutoChannelSelect')));
    const last = Math.max(FIRST_AUX_CHANNEL - 1 + glider.auxChannelCount, channel || 0);
    for (let ch = FIRST_AUX_CHANNEL; ch <= last; ch++) {
        $select.append($('<option>').val(ch - FIRST_AUX_CHANNEL).text('CH ' + ch));
    }
    $select.val(channel - FIRST_AUX_CHANNEL);
    // a change refreshes the checks through the table's delegated handler (initGliderTriggers)
    return $select;
}

function gliderChannel(trigger) {
    const value = Number.parseInt($('.tab-auxiliary .glider-' + trigger + ' select.channel').val(), 10);
    return Number.isInteger(value) && value >= 0 ? value + FIRST_AUX_CHANNEL : null;
}

// One mode-like row: name and live state left, channel, limits and slider right.
function buildGliderRow(trigger, channel, $limits, $infoExtra) {
    const $tr = $('<tr>').addClass('glider-row glider-trigger glider-' + trigger);
    const $info = $('<td class="info">').appendTo($tr);
    $('<p class="name">').text(gliderLabel(trigger)).appendTo($info);
    $info.append($infoExtra);
    $('<p class="glider-live">').appendTo($info);
    const $range = $('<div class="range">').appendTo($('<td class="ranges">').appendTo($tr));
    $('<div class="channelInfo">').append(gliderChannelSelect(channel)).append($limits).appendTo($range);
    const $slider = $('<div class="channel-slider">').append($('<div class="marker">')).appendTo($range);
    $tr.on('mouseenter', renderGliderFindings);
    return { $tr: $tr, slider: $slider[0] };
}

// Moves of the user only ('slide', 'change'; never fired by create or set): a handle whose slider
// value changed takes that value, the other keeps its exact one.
function bindGliderSlider(slider, keys, model) {
    let last = slider.noUiSlider.get(true).map(Math.round);
    const onMove = function (values) {
        const now = values.map(function (v) { return Math.round(Number(v)); });
        now.forEach(function (v, i) {
            if (v !== last[i]) {
                model[keys[i]] = v;
            }
        });
        last = now;
        updateGliderLimits();
        renderGliderFindings();
    };
    slider.noUiSlider.on('slide', onMove);
    slider.noUiSlider.on('change', onMove);
}

// hasGate: both comparisons already have the failsafe gate as activator; otherwise Save adds it
function buildGliderCamberRow(channel, hasGate) {
    const model = glider.model.camber;
    const $zones = $('<p class="glider-zones">');
    ['thermal', 'neutral', 'speed'].forEach(function (zone) {
        $('<span>').attr('data-zone', zone).addClass('glider-zone-' + zone)
            .text(gliderText('auxiliaryGliderZone_' + zone)).appendTo($zones);
    });
    const $infoExtra = $zones.add($('<p class="glider-failsafe">')
        .text(gliderText(hasGate ? 'auxiliaryGliderFailsafeNeutral' : 'auxiliaryGliderFailsafeAddNeutral')));
    const $limits = $('<div class="limits">')
        .append($('<p>').append($('<span>').text(gliderText('auxiliaryGliderThermalBelow') + ': ')).append($('<span class="glider-thermal">')))
        .append($('<p>').append($('<span>').text(gliderText('auxiliaryGliderSpeedAbove') + ': ')).append($('<span class="glider-speed">')));
    const row = buildGliderRow('camber', channel, $limits, $infoExtra);
    noUiSlider.create(row.slider, {
        start: [model.thermal, model.speed],
        behaviour: 'snap',
        margin: CAMBER_MIN_GAP,
        step: TRIGGER_STEP,
        connect: [true, true, true],
        range: { min: TRIGGER_MIN, max: TRIGGER_MAX },
        format: wNumb({ decimals: 0 }),
        pips: GLIDER_PIPS,
    });
    bindGliderSlider(row.slider, ['thermal', 'speed'], model);
    return row.$tr;
}

// hasGate: the role already has the failsafe gate as activator; otherwise Save adds it
function buildGliderButterflyRow(channel, hasGate) {
    const model = glider.model.butterfly;
    const $limits = $('<div class="limits">')
        .append($('<p>').append($('<span>').text(i18n.getMessage('auxiliaryMin') + ': ')).append($('<span class="glider-low">')))
        .append($('<p>').append($('<span>').text(i18n.getMessage('auxiliaryMax') + ': ')).append($('<span class="glider-high">')));
    const $failsafe = $('<p class="glider-failsafe">')
        .text(gliderText(hasGate ? 'auxiliaryGliderFailsafeOff' : 'auxiliaryGliderFailsafeAdd'));
    const row = buildGliderRow('butterfly', channel, $limits, $failsafe);
    noUiSlider.create(row.slider, {
        start: [model.low, model.high],
        behaviour: 'snap-drag',
        margin: BUTTERFLY_MIN_WIDTH,
        step: TRIGGER_STEP,
        connect: true,
        range: { min: TRIGGER_MIN, max: TRIGGER_MAX },
        format: wNumb({ decimals: 0 }),
        pips: GLIDER_PIPS,
    });
    bindGliderSlider(row.slider, ['low', 'high'], model);
    return row.$tr;
}

// Exact values of the model, not the snapped slider positions
function updateGliderLimits() {
    if (!glider.model) {
        return;
    }
    if (glider.model.camber) {
        $('.tab-auxiliary .glider-camber .glider-thermal').text(glider.model.camber.thermal);
        $('.tab-auxiliary .glider-camber .glider-speed').text(glider.model.camber.speed);
    }
    if (glider.model.butterfly) {
        $('.tab-auxiliary .glider-butterfly .glider-low').text(glider.model.butterfly.low);
        $('.tab-auxiliary .glider-butterfly .glider-high').text(glider.model.butterfly.high);
    }
}

function gliderWanted() {
    const m = glider.model;
    return {
        camber: m && m.camber ? { channel: gliderChannel('camber'), thermal: m.camber.thermal, speed: m.camber.speed } : null,
        butterfly: m && m.butterfly ? { channel: gliderChannel('butterfly'), low: m.butterfly.low, high: m.butterfly.high } : null,
    };
}

// Channels of the mode ranges in the sliders, with the mode's name
function gliderModeChannels() {
    const modes = [];
    $('.tab-auxiliary .modes .mode').each(function () {
        const name = $(this).data('modeName');
        $(this).find('.range').each(function () {
            const aux = Number.parseInt($(this).find('.channel').val(), 10);
            if (Number.isInteger(aux) && aux >= 0) {
                modes.push({ name: name, channel: aux + FIRST_AUX_CHANNEL });
            }
        });
    });
    return modes;
}

function gliderFindings() {
    return validateTriggers(Object.assign(gliderWanted(), { modes: gliderModeChannels(), auxChannelCount: glider.auxChannelCount }));
}

function gliderFindingText(finding) {
    const text = gliderText('auxiliaryGliderFinding_' + finding.code, finding.params);
    return finding.trigger ? gliderLabel(finding.trigger) + ': ' + text : text;
}

function renderGliderFindings() {
    if (!glider.shown || !glider.model) {
        return;
    }
    const $list = $('.tab-auxiliary .glider-findings').empty();
    gliderFindings().forEach(function (finding) {
        $list.append($('<li>').addClass('radio-wizard-finding-' + finding.level).text(gliderFindingText(finding)));
    });
}

// From the tab's 50 ms MSP_RC cycle: zone of the camber switch, butterfly on/off. The marker on the
// slider is moved by the tab's own update_marker(). A channel changed by auto detect (no change
// event) refreshes the checks.
function updateGliderLive() {
    if (!glider.shown || !glider.model) {
        return;
    }
    const wanted = gliderWanted();
    const channels = JSON.stringify([wanted.camber && wanted.camber.channel, wanted.butterfly && wanted.butterfly.channel]);
    if (channels !== glider.lastChannels) {
        glider.lastChannels = channels;
        renderGliderFindings();
    }
    const value = function (ch) {
        const v = ch ? FC.RC.channels[ch - 1] : undefined;
        return Number.isFinite(v) ? v : null;
    };
    if (wanted.camber) {
        const v = value(wanted.camber.channel);
        const zone = camberZone(v, wanted.camber.thermal, wanted.camber.speed);
        const $row = $('.tab-auxiliary .glider-camber');
        $row.find('.glider-zones span').each(function () {
            $(this).toggleClass('active', $(this).attr('data-zone') === zone);
        });
        $row.find('.glider-live').text(v === null ? '–' : v + ' µs');
    }
    if (wanted.butterfly) {
        const v = value(wanted.butterfly.channel);
        const on = butterflyActive(v, wanted.butterfly.low, wanted.butterfly.high);
        const $row = $('.tab-auxiliary .glider-butterfly');
        $row.toggleClass('active', on === true);
        $row.find('.glider-live').text(v === null ? '–'
            : v + ' µs · ' + gliderText(on ? 'auxiliaryGliderOn' : 'auxiliaryGliderOff'));
    }
}

function gliderNotice(title, lines) {
    return radioWizardConfirm({
        title: title,
        notes: lines.slice(0, -1),
        warning: lines[lines.length - 1],
        confirmLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogOk'),
    });
}

function gliderProblemText(problem) {
    return gliderText('auxiliaryGliderProblem_' + problem.code, [problem.needed, problem.free]);
}

// Checks before the tab's Save. null: refused, message shown, nothing may be sent. Otherwise
// { writes, wanted }; no writes = the tab's old save path.
function prepareGliderSave() {
    if (glider.busy) {
        GUI.log(gliderText('auxiliaryGliderBusy'));
        return null;
    }
    if (!glider.shown || !glider.model) {
        return { writes: [], wanted: null };
    }
    const wanted = gliderWanted();
    const errors = gliderFindings().filter(function (f) { return f.level === 'error'; });
    if (errors.length > 0) {
        gliderNotice(gliderText('auxiliaryGliderSaveBlockedTitle'), errors.map(gliderFindingText).concat(gliderText('auxiliaryGliderNothingSent')));
        return null;
    }
    const plan = planTriggerWrites(glider.conditions, glider.roles, glider.read, wanted);
    if (plan.problems.length > 0) {
        gliderNotice(gliderText('auxiliaryGliderSaveBlockedTitle'), plan.problems.map(gliderProblemText).concat(gliderText('auxiliaryGliderNothingSent')));
        return null;
    }
    if (plan.writes.length > 0 && isArmed(FC.CONFIG.armingFlags)) {
        gliderNotice(gliderText('auxiliaryGliderSaveBlockedTitle'), [gliderText('auxiliaryGliderSave_blocked_armed')]);
        return null;
    }
    plan.notes.forEach(function (note) {
        GUI.log(gliderText('auxiliaryGliderNote_' + note.code, [note.index]));
    });
    return { writes: plan.writes, wanted: wanted };
}

function runGliderSave(prepared, previousModeRanges) {
    glider.busy = true;
    const drawn = glider.read;
    const roles = glider.roles;
    runTriggerSave({
        blocker: function () {
            if (!CONFIGURATOR.connectionValid) {
                return 'disconnected';
            }
            return isArmed(FC.CONFIG.armingFlags) ? 'armed' : null;
        },
        readConditions: readGliderConditions,
        // The FC must still hold what the rows were drawn from; then the same plan on fresh data
        replan: function (fresh) {
            const read = readTriggers(fresh, roles);
            if (!sameReading(read, drawn)) {
                return { changed: true };
            }
            const plan = planTriggerWrites(fresh, roles, read, prepared.wanted);
            return plan.problems.length > 0 ? { changed: true } : plan;
        },
        writeCondition: function (w) {
            const sent = MSP.promise(MSPCodes.MSP2_INAV_SET_LOGIC_CONDITIONS, encodeLogicConditionWrite(w.index, w.condition))
                .then(function (result) { return result !== false; });
            return withTimeout(sent, GLIDER_WRITE_TIMEOUT_MS, false);
        },
        sendModeRanges: function () {
            return withTimeout(new Promise(function (resolve) {
                mspHelper.sendModeRanges(function () { resolve(true); });
            }), GLIDER_READ_TIMEOUT_MS, false);
        },
        saveToEeprom: function () {
            const saved = MSP.promise(MSPCodes.MSP_EEPROM_WRITE).then(function (result) { return result !== false; });
            return withTimeout(saved, GLIDER_WRITE_TIMEOUT_MS, false);
        },
    }).then(function (result) {
        finishGliderSave(result, previousModeRanges);
    });
}

function finishGliderSave(result, previousModeRanges) {
    glider.busy = false;
    if (result.status === 'saved') {
        GUI.log(i18n.getMessage('auxiliaryEepromSaved'));
        if (result.written > 0) {
            GUI.log(gliderText('auxiliaryGliderSaved', [result.written]));
        }
    } else {
        // Before the mode ranges went out, FC.MODE_RANGES must keep what the FC holds
        if (result.status !== 'failed' || (result.step !== 'modes' && result.step !== 'eeprom')) {
            FC.MODE_RANGES = previousModeRanges;
        }
        let key = 'auxiliaryGliderSave_' + result.status;
        let params = [];
        if (result.status === 'blocked') {
            key += '_' + result.reason;
        } else if (result.status === 'failed') {
            key += '_' + result.step;
            params = [result.step === 'write' ? result.index : result.step === 'verify' ? result.indexes.join(', ') : result.error || ''];
        }
        const text = gliderText(key, params);
        GUI.log(text);
        gliderNotice(gliderText('auxiliaryGliderSaveFailedTitle'), [text]);
    }
    // The rows show what the FC holds now
    if (glider.shown && CONFIGURATOR.connectionValid) {
        loadGliderTriggers();
    } else {
        glider.loading = false;
        renderGliderTriggers();
    }
}

auxiliaryTab.cleanup = function (callback) {
    // Unbind the wizard from this tab's DOM: late MSP callbacks (stick order, RC data) then render
    // and update nothing.
    radioWizardAvatarLive.detach();
    radioWizardShown = false;
    glider.shown = false;
    glider.seq++;
    $(window).off('focus.radioWizardSd');
    if (callback) callback();
};

$(window).on('resize', function(){
    $(".tab-auxiliary .acroEnabled").width($("#mode-0 .info").width());
});

export default auxiliaryTab;
