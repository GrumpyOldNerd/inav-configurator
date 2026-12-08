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
import {
    RADIO_WIZARD_STORE_KEY, RADIO_WIZARD_EXPANDED_STORE_KEY, normalizeWizardState, normalizeWizardExpanded, pickVideoSystem,
    RADIO_WIZARD_MODEL_STORE_KEY, RADIO_WIZARD_MODELS, normalizeWizardModel, wizardModelPreset,
} from './../js/radioWizard';
import {
    VIDEO_SYSTEM_SETTING, VIDEO_SYSTEM_NEEDS_REBOOT, isArmed, compareVideoSystem, encodeVideoSystem,
    videoSystemLocks, modeRangesChanged, createVideoSystemWriter,
} from './../js/radioWizardVideo';
import { STAGES, TEMPLATES, PROFILES, EDGETX_BOARDS, RADIOS, radioTemplateId, PRESET_STAGE, normalizeKnobs, modeById } from './../js/radioSetup/index.js';
import { FLIGHT_MODES } from './../js/flightModes.js';
import { parseRadioYaml, compareRadioWithTemplate, sdWritePlan, modelPlacement } from './../js/radioSetup/radioSd.js';
import {
    RADIO_WIZARD_SETUP_STORE_KEY, normalizeWizardSetup, setCellOverride, cellChoices, planApply, rcMapToString,
} from './../js/radioWizardPanel';
import { presetUsedSwitches, servoRuleRcChannels, servoChannelConflicts } from './../js/radioWizardPreset';
import {
    RADIO_WIZARD_KNOBS_STORE_KEY, assignmentModel, presetModel, knobChoices, knobStepChoices, setKnob, setKnobStep, encodeKnob,
    servoPlanFunctions, RADIO_WIZARD_LINK_STORE_KEY, LINK_CHANNELS, normalizeLinkChannels, checkStoredRanges,
} from './../js/radioWizardKnobs';
import { COMPARE_REFERENCES, compareRadioModel } from './../js/radioWizardCompare';
import { buildAvatarModel, buildRadioAvatarModel, avatarPickTarget, createAvatarLive, LIVE_NO_SIGNAL, LIVE_OUT_OF_RANGE } from './../js/radioAvatar';
import { renderAvatarSvg } from './../js/radioAvatarSvg';
import { readPerFc, writePerFc } from './../js/fcIdentity';
import dialog from './../js/dialog';
import { radioWizardConfirm } from './../js/radioWizardDialog';
import {
    SERVO_WIZARD_BUILDS_KEY, MAX_LOGIC_CONDITIONS, TRIGGER_MIN, TRIGGER_MAX, TRIGGER_STEP, CAMBER_MIN_GAP,
    BUTTERFLY_MIN_WIDTH, FIRST_AUX_CHANNEL, rolesFromBuild, readTriggers, camberZone, butterflyActive,
    validateTriggers, planTriggerWrites, sameReading, encodeLogicConditionWrite, runTriggerSave, withTimeout,
    CAMBER_BOXES, CAMBER_BOX_HANDLES, camberBoxRanges, moveCamberLimit, liveState, logicConditionRcChannels, triggerRcChannels,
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
            const modesSave = beginModesSave();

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

            // .glider-mode: Camber / Air Brakes boxes (logic conditions, saved by runGliderSave), no modes
            $('.tab-auxiliary .modes .mode:not(.glider-mode)').each(function () {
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
            modesSave.ranges = FC.MODE_RANGES;
            //
            // send data to FC
            //
            if (gliderSave.writes.length === 0) {
                mspHelper.sendModeRanges(save_to_eeprom);
            } else {
                // logic conditions first (written, read back, compared), then the mode ranges, then EEPROM once
                runGliderSave(gliderSave, modesSave);
            }

            function save_to_eeprom(accepted) {
                MSP.send_message(MSPCodes.MSP_EEPROM_WRITE, false, false, function (response) {
                    finishModesSave(modesSave, accepted && mspAccepted(response));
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
                // modeElement directly: a lookup by position among all '.mode .name' would be shifted
                // by the Camber / Air Brakes boxes placed between the sections
                if (modeActive) {
                    modeElement.addClass('on').removeClass('inRange').removeClass('off');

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
                    modeElement.removeClass('on').addClass('inRange').removeClass('off');

                    if (acroFail.has(modeElement.data('modeName'))) {
                        acroEnabled = false;
                    }
                } else {
                    // If not, it is shown as disabled.
                    modeElement.removeClass('on').removeClass('inRange').addClass('off');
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
// Assigned knobs and sliders per template (js/radioWizardKnobs.js)
let radioWizardKnobs = null;
// RC channels the radio link of this aircraft transmits. fc: FC.CONFIG, a new object with every
// connection, so a value that cannot be stored per FC ends with the connection.
let radioWizardLink = { fc: null, channels: null };
// Mode ranges the FC has stored, as read when the tab opened or after a confirmed save; null = not known
let radioWizardStoredRanges = null;
// Newest save of this tab (beginModesSave) until the FC confirmed it
let radioWizardPendingSave = null;
let radioWizardExpanded = null;
// 'assignment' or a preset key (js/radioWizard.js RADIO_WIZARD_MODELS).
let radioWizardModel = null;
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
// Comparison of a model on that card with the FC or the wizard; only reads.
//   hash: radioHash of the card models and text come from; models: [{ file, name }]; file: chosen one;
//   text: its content; code: why there is none
const radioWizardCompare = { hash: null, models: [], file: '', text: null, code: null, reference: COMPARE_REFERENCES[0] };
let radioWizardCompareSeq = 0;
let radioWizardCompareLast = { key: null, result: null };
// mode_range_logic_operator of the FC ('OR', 'AND'), null = not read; min_check, null = not known
let radioWizardRangeLogic = null;
let radioWizardMinCheck = null;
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

function setRadioWizardStoredRanges(ranges) {
    radioWizardStoredRanges = ranges;
    renderRadioWizard();
}

// The ranges just read count as stored, unless a save on this connection was never confirmed.
function loadRadioWizardStoredRanges() {
    radioWizardStoredRanges = radioWizardPendingSave && radioWizardPendingSave.fc === FC.CONFIG ? null : FC.MODE_RANGES;
}

// The FC took the frame: neither given up by the queue (false) nor answered with an error, as
// MSP_EEPROM_WRITE while armed (fc_msp.c:3143-3151)
function mspAccepted(response) {
    return Boolean(response) && !response.unsupported;
}

// The tab's Save from the moment it changes FC.MODE_RANGES. The stored ranges are not known until the
// FC confirmed them, also when the tab is opened again: after a refused EEPROM write it reports the
// new ranges from RAM and loses them with the power.
function beginModesSave() {
    const save = { fc: FC.CONFIG, previous: FC.MODE_RANGES, stored: radioWizardStoredRanges, ranges: null };
    radioWizardPendingSave = save;
    setRadioWizardStoredRanges(null);
    return save;
}

// The EEPROM write was answered. Only the newest save counts, and only if what it sent is still there:
// sendModeRanges() reads FC.MODE_RANGES range by range. With the wizard off the log is always the same.
function finishModesSave(save, accepted) {
    GUI.log(i18n.getMessage(accepted || !radioWizardState.enabled ? 'auxiliaryEepromSaved' : 'auxiliaryRadioWizardSaveRefused'));
    if (accepted && save === radioWizardPendingSave && save.ranges === FC.MODE_RANGES) {
        radioWizardPendingSave = null;
        setRadioWizardStoredRanges(save.ranges);
    }
}

// Stopped before a mode range went out: FC.MODE_RANGES and what is known about the FC as before,
// unless another connection (another FC) took its place meanwhile.
function cancelModesSave(save) {
    if (save.fc !== FC.CONFIG) {
        return;
    }
    FC.MODE_RANGES = save.previous;
    if (save === radioWizardPendingSave && save.stored !== null) {
        radioWizardPendingSave = null;
        setRadioWizardStoredRanges(save.stored);
    }
}

function saveRadioWizardKnobs() {
    store.set(RADIO_WIZARD_KNOBS_STORE_KEY, radioWizardKnobs);
}

// TEMPLATES key of the chosen transmitter; null = a row of the dropdown without a template yet
// (its avatar is only shown; nothing to apply, save or write). Overrides are kept per template, so
// rows sharing one (X10 and TX16S) share them.
function radioWizardTemplateId() {
    return radioWizardState ? radioTemplateId(radioWizardState.transmitter) : null;
}

// Fold-out parts (js/radioWizard.js RADIO_WIZARD_EXPANDABLE): toggle arrow as in the API reference
// of the JavaScript Programming tab (tabs/javascript_programming.html, .js "API Reference toggle"),
// parts of a template hidden while the transmitter has none. animate: slide as that toggle does.
function showRadioWizardExpanded(animate) {
    const hasTemplate = radioWizardTemplateId() !== null;
    $('.tab-auxiliary .radio-wizard-template-only').not('.radio-wizard-expandable').toggle(hasTemplate);
    $('.tab-auxiliary .radio-wizard-avatar-hint').toggle(hasTemplate);
    // A preset's positions cannot be clicked, its knobs and sliders can
    $('.tab-auxiliary .radio-wizard-avatar-hint-switch').toggle(!wizardModelPreset(radioWizardModel));
    $('.tab-auxiliary .radio-wizard-expand').each(function () {
        const open = radioWizardExpanded[$(this).data('expand')] === true;
        $(this).find('.radio-wizard-expand-arrow').text(open ? '▼ ' : '▶ ');
    });
    $('.tab-auxiliary .radio-wizard-expandable').each(function () {
        const $part = $(this);
        const show = radioWizardExpanded[$part.data('expand')] === true
            && (hasTemplate || !$part.hasClass('radio-wizard-template-only'));
        // Own display, not :visible, so a part keeps its state while the whole panel is hidden.
        if (show === ($part.css('display') !== 'none')) {
            return;
        }
        if (animate) {
            $part.stop(true, true)[show ? 'slideDown' : 'slideUp']();
        } else {
            $part.toggle(show);
        }
    });
}

// tab: { addRangeToMode, knownIds (box ids with a row), auxChannelCount } from process_html().
// RC channels of the FC's servo mixer rules, null until they are read (a preset then stays locked)
let radioWizardServoChannels = null;
// The same for the knobs and sliders, with the rules of the other mixer profile (VTOL), and what the
// Servo Wizard calls these channels
let radioWizardKnobServoChannels = null;
let radioWizardKnobFunctions = {};

function loadRadioWizardServoChannels() {
    radioWizardServoChannels = null;
    radioWizardKnobServoChannels = null;
    radioWizardKnobFunctions = {};
    mspHelper.loadServoMixRules(function () {
        const plain = function (rule) {
            return { used: rule.isUsed(), target: Number(rule.getTarget()), input: Number(rule.getInput()) };
        };
        const rules = FC.SERVO_RULES.get().map(plain);
        radioWizardServoChannels = servoRuleRcChannels(rules);
        radioWizardKnobServoChannels = servoRuleRcChannels(rules.concat(FC.SERVO_RULES.getInactive().map(plain)));
        radioWizardKnobFunctions = servoPlanFunctions(readPerFc(store, SERVO_WIZARD_BUILDS_KEY, FC), rules.filter(function (rule) { return rule.used; }));
        renderRadioWizard();
    });
}

// Channels of the FC's logic conditions for planKnobs(), whoever wrote them, and those chosen in the
// Camber and Butterfly boxes but not saved yet; null while the conditions are not read
function radioWizardConditionChannels() {
    if (glider.loading || !glider.conditions) {
        return { conditionChannels: null, triggerChannels: null };
    }
    const chosen = Object.values(glider.channel).map(gliderChannelNumber).filter(function (ch) { return ch !== null; });
    return {
        conditionChannels: [...new Set(logicConditionRcChannels(glider.conditions).concat(chosen))],
        triggerChannels: [...new Set(triggerRcChannels(glider.conditions, glider.roles).concat(chosen))],
    };
}

// Servo rule channels plus the Camber / Butterfly trigger channels (logic conditions, no servo rule)
function radioWizardReservedChannels() {
    const triggers = glider.channel ? [glider.channel.camber, glider.channel.butterfly]
        .filter(function (aux) { return aux >= 0; })
        .map(function (aux) { return aux + FIRST_AUX_CHANNEL; }) : [];
    return (radioWizardServoChannels || []).concat(triggers);
}

function radioWizardServoConflictFindings(ranges) {
    return servoChannelConflicts(ranges, radioWizardReservedChannels()).map(function (ch) {
        return {
            level: 'warn', code: 'SERVO_CHANNEL', text: 'CH' + ch + ' also moves a servo',
            i18n: { key: 'auxiliaryRadioWizardServoChannel', params: [String(ch)] },
        };
    });
}

// Stored per FC; without its unique ID kept for this connection. Never the value of another FC.
function loadRadioWizardLink() {
    const session = radioWizardLink.fc === FC.CONFIG ? radioWizardLink.channels : null;
    radioWizardLink = { fc: FC.CONFIG, channels: normalizeLinkChannels(readPerFc(store, RADIO_WIZARD_LINK_STORE_KEY, FC) ?? session) };
}

function setRadioWizardLink(value) {
    radioWizardLink = { fc: FC.CONFIG, channels: normalizeLinkChannels(Number(value)) };
    writePerFc(store, RADIO_WIZARD_LINK_STORE_KEY, FC, radioWizardLink.channels);
}

function initRadioWizard(tab) {
    radioWizardTab = tab;
    radioWizardShown = true;
    radioWizardState = normalizeWizardState(store.get(RADIO_WIZARD_STORE_KEY, null));
    radioWizardSetup = normalizeWizardSetup(store.get(RADIO_WIZARD_SETUP_STORE_KEY, null));
    radioWizardKnobs = normalizeKnobs(store.get(RADIO_WIZARD_KNOBS_STORE_KEY, null));
    loadRadioWizardLink();
    loadRadioWizardStoredRanges();
    radioWizardExpanded = normalizeWizardExpanded(store.get(RADIO_WIZARD_EXPANDED_STORE_KEY, null));
    radioWizardModel = normalizeWizardModel(store.get(RADIO_WIZARD_MODEL_STORE_KEY, null));
    radioWizardVideo = null;
    radioWizardRangeLogic = null;
    radioWizardMinCheck = null;
    let fcDataLoaded = false;

    const $transmitter = $('#radio-wizard-transmitter');
    RADIOS.forEach(function (tx) {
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

    const $model = $('#radio-wizard-model');
    RADIO_WIZARD_MODELS.forEach(function (model) {
        $model.append($('<option>').val(model).text(i18n.getMessage('auxiliaryRadioWizardModel_' + model)));
    });
    $model.val(radioWizardModel).on('change', function () {
        radioWizardModel = normalizeWizardModel($(this).val());
        store.set(RADIO_WIZARD_MODEL_STORE_KEY, radioWizardModel);
        renderRadioWizard();
    });

    const $link = $('#radio-wizard-link');
    LINK_CHANNELS.forEach(function (channels) {
        $link.append($('<option>').val(channels).text(i18n.getMessage('auxiliaryRadioWizardLink_' + channels)));
    });
    $link.val(radioWizardLink.channels).on('change', function () {
        setRadioWizardLink($(this).val());
        renderRadioWizard();
    });

    const onCellChange = function () {
        const $select = $(this);
        const set = $select.data('knob') ? setRadioWizardKnob : setRadioWizardCell;
        set($select.data('sw'), $select.data('pos'), $select.val());
    };
    $('.tab-auxiliary .radio-wizard-assignment').on('change', 'select', onCellChange);

    // A click on a position of the avatar opens the same choice as the table cell; locked core
    // cells have no .editable class and avatarPickTarget refuses them as well. A knob or slider opens
    // the choice what it does.
    $('.tab-auxiliary .radio-wizard-avatar')
        .on('click', '.radio-avatar-row.editable, .radio-avatar-btn.editable, .radio-avatar-dot.editable, .radio-avatar-analog.editable', function (e) {
            openRadioWizardAvatarPicker($(this), e);
        })
        .on('change', '.radio-avatar-picker select', onCellChange)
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
        const templateId = radioWizardTemplateId();
        if (!templateId) {
            return;
        }
        // With a preset only the knobs and sliders are the pilot's own; the switch changes of "Your
        // assignment" are not in sight and stay.
        if (!wizardModelPreset(radioWizardModel)) {
            radioWizardSetup.overrides[templateId] = {};
            saveRadioWizardSetup();
        }
        radioWizardKnobs[templateId] = {};
        saveRadioWizardKnobs();
        renderRadioWizard();
    });

    $('.tab-auxiliary .radio-wizard-expand').on('click', function (e) {
        e.preventDefault();
        const key = $(this).data('expand');
        radioWizardExpanded[key] = !radioWizardExpanded[key];
        store.set(RADIO_WIZARD_EXPANDED_STORE_KEY, radioWizardExpanded);
        showRadioWizardExpanded(true);
    });
    showRadioWizardExpanded(false);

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
    $('#radio-wizard-compare-model').on('change', function () {
        radioWizardCompare.file = String($(this).val() || '');
        loadRadioWizardCompare();
    });
    const $reference = $('#radio-wizard-compare-reference');
    COMPARE_REFERENCES.forEach(function (reference) {
        $reference.append($('<option>').val(reference).text(i18n.getMessage('auxiliaryRadioCompareReference_' + reference)));
    });
    $reference.val(radioWizardCompare.reference).on('change', function () {
        radioWizardCompare.reference = $(this).val();
        renderRadioWizard();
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
        renderRadioWizard(); // the preset models announce the flight modes when it is on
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
        $('.tab-auxiliary .radio-wizard-panel').toggle(radioWizardState.enabled);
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
            // Read only: their RC channels are not for mode switches.
            loadRadioWizardServoChannels();
            // Their channels too; while the tab opens, initGliderTriggers() reads them.
            if (glider.shown && !glider.conditions && !glider.loading) {
                loadGliderTriggers();
            }
            loadRadioWizardVideoSystems();
            loadRadioWizardRangeLogic();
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
    $('.tab-auxiliary .radio-wizard-video-status').removeClass('radio-wizard-video-differs note note_spacer').text(radioWizardPlainMessage(reasonKey));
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
    $('.tab-auxiliary .modes .mode:not(.glider-mode)').each(function () {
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
        $status.removeClass('radio-wizard-video-differs note note_spacer').text(radioWizardPlainMessage('auxiliaryRadioWizardVideoInSync', [fcLabel]));
    } else {
        $status.addClass('radio-wizard-video-differs note note_spacer').text(radioWizardPlainMessage('auxiliaryRadioWizardVideoDiffers',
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

// Look of the Configurator's own notices: warnings and notes in the .note box, errors in the error
// colour of the Setup tab (src/css/tabs/auxiliary.css).
function radioWizardLevelClass(level) {
    return 'radio-wizard-finding-' + level + (level === 'error' ? '' : ' note note_spacer');
}

function fillRadioWizardFindings($list, findings) {
    $list.empty();
    findings.forEach(function (finding) {
        $list.append($('<li>').addClass(radioWizardLevelClass(finding.level)).text(radioWizardFindingText(finding)));
    });
}

// Errors (they lock a button) always in sight, warnings and notes in the fold-out list.
// Returns the number of folded findings.
function fillRadioWizardFindingsSplit($errors, $rest, findings) {
    const rest = findings.filter(function (finding) { return finding.level !== 'error'; });
    fillRadioWizardFindings($errors, findings.filter(function (finding) { return finding.level === 'error'; }));
    fillRadioWizardFindings($rest, rest);
    return rest.length;
}

// Everything the panel shows and writes, for the chosen model; recomputed on every change, sends
// nothing. null for a transmitter without a template.
//   view:          rows/cells for the avatar and the switch table (a preset: its stage without your
//                  changes, with the channels the preset feeds; shown only) and view.knobs, the knobs
//                  and sliders, which are the pilot's own in every model
//   plan:          planApply() of the model's ranges (what "Apply to Modes" puts into the sliders)
//   ranges:        preview of those ranges
//   edgetx:        the radio file of the SAME model (save and SD card write), checked against the mode
//                  ranges the FC has stored (checkStoredRanges): exportFindings lock only the radio
//                  file, "Apply to Modes" solves them; outdated: the stored ranges are other ones
//   findings:      findings of the model and the plan; usedSwitches: switches the model uses
// One source for the FC ranges and the radio file, so the two can never come from different models.
function radioWizardCompute() {
    const tx = radioWizardTemplateId();
    if (!tx) {
        return null;
    }
    const applyInput = {
        knownIds: radioWizardTab.knownIds,
        currentModeRanges: FC.MODE_RANGES,
        auxChannelCount: radioWizardTab.auxChannelCount,
        slotCount: FC.MODE_RANGES.length,
    };
    // With a radio SD card the file name/slot comes from the card's real MODELS/ listing.
    const existingFiles = radioWizardSd.info && radioWizardSd.info.ok ? radioWizardSd.info.modelFiles : [];
    // Model name on the radio = craft name of the FC (MSP_NAME), like the Servo Wizard's start dialog sets it.
    const modelName = FC.CONFIG && FC.CONFIG.name;
    const preset = wizardModelPreset(radioWizardModel);
    const shared = {
        transmitter: tx, knobs: radioWizardKnobs[tx], servoChannels: radioWizardKnobServoChannels, ...radioWizardConditionChannels(),
        functions: radioWizardKnobFunctions, linkChannels: radioWizardLink.channels, rcMap: FC.RC_MAP, existingFiles: existingFiles, modelName: modelName,
    };
    const checkStored = function (edgetx, plan, view) {
        const checked = checkStoredRanges({
            edgetx: edgetx, plan: plan, storedRanges: radioWizardStoredRanges, knownIds: radioWizardTab.knownIds, knobs: view.knobs,
        });
        return { edgetx: checked.edgetx, exportFindings: checked.findings, outdated: checked.outdated };
    };
    if (preset) {
        const { view, edgetx: exported } = presetModel(Object.assign({
            preset: preset, reservedChannels: radioWizardReservedChannels(), voice: radioWizardState.voice,
        }, shared));
        if (radioWizardServoChannels === null) {
            // Servo rules not read: a preset could take a servo channel, so nothing may be written yet.
            exported.ok = false;
            exported.hasErrors = true;
            exported.findings = exported.findings.filter(function (f) { return f.code !== 'SERVO_RULES_UNREAD'; }).concat({
                level: 'error', code: 'SERVO_RULES_UNREAD', text: 'Servo mixer rules not read',
                i18n: { key: 'auxiliaryRadioWizardServoRulesUnread' },
            });
        }
        const servoFindings = radioWizardServoConflictFindings(exported.ranges);
        const plan = planApply(Object.assign({ view: exported }, applyInput));
        return {
            ...checkStored(exported, plan, view),
            view: view,
            plan: plan,
            ranges: exported.ranges,
            findings: exported.findings.concat(servoFindings, plan.findings),
            usedSwitches: presetUsedSwitches(tx, exported.channels),
            preset: preset,
        };
    }
    const { view, edgetx } = assignmentModel(Object.assign({
        stage: radioWizardSetup.stage, overrides: radioWizardSetup.overrides[tx] || {},
    }, shared));
    const plan = planApply(Object.assign({ view: view }, applyInput));
    return {
        ...checkStored(edgetx, plan, view),
        view: view,
        plan: plan,
        ranges: view.ranges,
        findings: view.findings.concat(radioWizardServoConflictFindings(view.ranges), plan.findings),
        usedSwitches: view.rows.filter(function (row) { return row.channel; }).map(function (row) { return row.sw; }),
        preset: null,
    };
}

function renderRadioWizard() {
    if (!radioWizardState || !radioWizardState.enabled || !radioWizardTab || !radioWizardShown) {
        return;
    }
    const computed = radioWizardCompute();
    $('.tab-auxiliary .radio-wizard-no-template').toggle(!computed);
    showRadioWizardExpanded(false);
    if (!computed) {
        renderRadioWizardWithoutTemplate();
        return;
    }
    const { view, plan, edgetx, preset } = computed;

    // A preset fixes the stage (PRESET_STAGE); the select shows it, the stored stage stays.
    $('#radio-wizard-stage').prop('disabled', Boolean(preset)).val(preset ? PRESET_STAGE[preset] : radioWizardSetup.stage);
    $('#radio-wizard-model').val(radioWizardModel);

    const maxPositions = Math.max(1, ...view.rows.concat(view.knobs).map(function (row) { return row.cells.length; }));
    $('.tab-auxiliary .radio-wizard-positions').attr('colspan', maxPositions);
    const $body = $('.tab-auxiliary .radio-wizard-assignment tbody').empty();
    view.rows.forEach(function (row) {
        const channels = row.channels || (row.channel ? [row.channel] : []);
        const $tr = $('<tr>').toggleClass('radio-wizard-unused', !row.channel);
        $tr.append($('<td>').text(channels.length ? channels.map(function (c) { return 'CH' + c; }).join(', ') : '-'));
        $tr.append($('<td>').text(row.sw));
        $tr.append($('<td>').text(row.type));
        row.cells.forEach(function (cell) {
            const $td = $('<td>').addClass('radio-wizard-cell').toggleClass('radio-wizard-user', cell.src === 'user');
            $td.append($('<span>').addClass('radio-wizard-position').text(cell.label));
            if (cell.locked) {
                $td.addClass('radio-wizard-locked').append($('<span>').addClass('radio-wizard-core').text(cell.text));
            } else if (preset) {
                $td.append($('<span>').text(cell.text || i18n.getMessage('auxiliaryRadioWizardCellFree')));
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
    view.knobs.forEach(function (knob) {
        const $tr = $('<tr>').toggleClass('radio-wizard-unused', !knob.channel);
        $tr.append($('<td>').text(knob.channel ? 'CH' + knob.channel : '-'));
        $tr.append($('<td>').text(knob.sw));
        $tr.append($('<td>').toggleClass('radio-wizard-user', knob.value !== '').text(knob.type + ' ').append(radioWizardKnobSelect(knob.sw)));
        const cells = knob.steps ? knob.cells : [];
        cells.forEach(function (cell) {
            $tr.append($('<td>').addClass('radio-wizard-cell').toggleClass('radio-wizard-user', cell.src === 'user')
                .append($('<span>').addClass('radio-wizard-position').text(cell.label))
                .append(radioWizardKnobSelect(knob.sw, cell.pos, cell.value)));
        });
        for (let k = cells.length; k < maxPositions; k++) {
            $tr.append($('<td>'));
        }
        $body.append($tr);
    });

    showRadioWizardMainFindings(computed.findings);

    const $preview = $('.tab-auxiliary .radio-wizard-preview tbody').empty();
    computed.ranges.forEach(function (range) {
        $preview.append($('<tr>')
            .append($('<td>').text(range.name))
            .append($('<td>').text('CH' + range.channel))
            .append($('<td>').text(range.sw))
            .append($('<td>').text(range.start + ' - ' + range.end)));
    });

    $('.tab-auxiliary .radio-wizard-apply').toggleClass('disabled', !plan.ok);
    $('.tab-auxiliary .radio-wizard-reset').toggleClass('disabled', Boolean(preset) && !view.knobs.some(function (knob) { return knob.value !== ''; }));

    $('.tab-auxiliary .radio-wizard-edgetx').toggleClass('disabled', !edgetx.ok);
    $('.tab-auxiliary .radio-wizard-edgetx-locked').toggle(!edgetx.ok);
    $('.tab-auxiliary .radio-wizard-edgetx-path').text(edgetx.path
        ? radioWizardPlainMessage('auxiliaryRadioWizardEdgetxPath', [edgetx.path, edgetx.rcmap]) : '');
    // A preset's own findings concern FC and radio alike; they are listed once, above "Apply to Modes".
    fillRadioWizardFindingsSplit($('.tab-auxiliary .radio-wizard-edgetx-errors'),
        $('.tab-auxiliary .radio-wizard-edgetx-findings'), (preset ? [] : edgetx.findings).concat(computed.exportFindings));

    renderRadioWizardSd(computed.usedSwitches, edgetx);
    renderRadioWizardCompare(computed);
    renderRadioWizardAvatar(view, Boolean(preset));
}

// Errors above "Apply to Modes", the rest behind the findings toggle, which names their number
// and disappears when there are none.
function showRadioWizardMainFindings(findings) {
    const folded = fillRadioWizardFindingsSplit($('.tab-auxiliary .radio-wizard-main-errors'),
        $('.tab-auxiliary .radio-wizard-main-findings'), findings);
    $('.tab-auxiliary .radio-wizard-findings-label').text(radioWizardPlainMessage('auxiliaryRadioWizardFindings', [folded]));
    $('.tab-auxiliary .radio-wizard-expand[data-expand="findings"]').toggle(folded > 0);
}

// A transmitter of the dropdown without a template: one note and its avatar, if it is drawn, as a
// picture only; nothing to click, apply, save or write. The video system and the choice of the SD
// card stay usable.
function renderRadioWizardWithoutTemplate() {
    $('#radio-wizard-stage').prop('disabled', false).val(radioWizardSetup.stage);
    radioWizardAvatarLive.detach();
    closeRadioWizardAvatarPicker();
    drawRadioWizardAvatar(buildRadioAvatarModel(radioWizardState.transmitter));
    $('.tab-auxiliary .radio-wizard-assignment tbody, .tab-auxiliary .radio-wizard-preview tbody').empty();
    showRadioWizardMainFindings([]);
    $('.tab-auxiliary .radio-wizard-apply, .tab-auxiliary .radio-wizard-edgetx').addClass('disabled');
    $('.tab-auxiliary .radio-wizard-edgetx-locked').hide();
    $('.tab-auxiliary .radio-wizard-edgetx-path').text('');
    fillRadioWizardFindings($('.tab-auxiliary .radio-wizard-edgetx-errors'), []);
    fillRadioWizardFindings($('.tab-auxiliary .radio-wizard-edgetx-findings'), []);
    renderRadioWizardSd(null, null);
    renderRadioWizardCompare(null);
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
    const tx = radioWizardTemplateId();
    if (!tx || wizardModelPreset(radioWizardModel)) {
        return;
    }
    radioWizardSetup.overrides[tx] = setCellOverride(TEMPLATES[tx], PROFILES[tx], radioWizardSetup.overrides[tx], sw, pos, encoded);
    saveRadioWizardSetup();
    renderRadioWizard();
}

// What a channel of the servo rules moves: "Spoiler (CH9)" while the Servo Wizard's plan fits the FC,
// else "CH9".
function radioWizardChannelText(channel) {
    const names = (radioWizardKnobFunctions[channel] || []).map(function (what) {
        return what.name || radioWizardPlainMessage('auxiliaryRadioWizardKnobFunction_' + what.function);
    });
    return names.length ? names.join(' + ') + ' (CH' + channel + ')' : 'CH' + channel;
}

// Choice of a knob or slider for the table and the avatar alike: without pos what it does, with pos
// the mode of one step (value = its current one).
function radioWizardKnobSelect(name, pos, value) {
    const $select = $('<select>').data({ knob: true, sw: name });
    const option = function (choice, text) {
        $select.append($('<option>').val(choice.value).text(text || i18n.getMessage('auxiliaryRadioWizardCellFree')));
    };
    if (pos !== undefined) {
        knobStepChoices().forEach(function (choice) { option(choice, choice.label); });
        return $select.data('pos', pos).val(value);
    }
    const entry = radioWizardKnobs[radioWizardTemplateId()][name];
    knobChoices(entry, radioWizardKnobServoChannels).forEach(function (choice) {
        let text = null;
        if (choice.channel) {
            text = radioWizardChannelText(choice.channel);
        } else if (choice.steps) {
            text = radioWizardPlainMessage('auxiliaryRadioWizardKnobSteps', [choice.steps]);
        }
        option(choice, text);
    });
    return $select.val(encodeKnob(entry));
}

// pos undefined: what the knob does, else the mode of one step.
function setRadioWizardKnob(name, pos, value) {
    const tx = radioWizardTemplateId();
    if (!tx) {
        return;
    }
    radioWizardKnobs[tx] = pos === undefined
        ? setKnob(TEMPLATES[tx], radioWizardKnobs[tx], name, value, radioWizardKnobServoChannels)
        : setKnobStep(TEMPLATES[tx], radioWizardKnobs[tx], name, pos, value);
    saveRadioWizardKnobs();
    renderRadioWizard();
}

// Replaces the avatar by the given model, front and shoulder; null = no avatar.
function drawRadioWizardAvatar(model) {
    const $avatar = $('.tab-auxiliary .radio-wizard-avatar').empty();
    if (!model) {
        return;
    }
    const texts = {
        title: i18n.getMessage('auxiliaryRadioWizardAvatar'),
        free: i18n.getMessage('auxiliaryRadioWizardCellFree'),
        locked: i18n.getMessage('auxiliaryRadioWizardAvatarLocked'),
        notMixed: i18n.getMessage('auxiliaryRadioWizardAvatarNotMixed'),
        unverified: i18n.getMessage('auxiliaryRadioWizardAvatarUnverified'),
        proportional: function (element) { return radioWizardChannelText(element.wanted); },
        unplaced: function (list) { return radioWizardPlainMessage('auxiliaryRadioWizardAvatarUnplaced', [list]); },
    };
    const faceTitles = {
        front: i18n.getMessage('auxiliaryRadioWizardAvatarFront'),
        top: i18n.getMessage('auxiliaryRadioWizardAvatarTop'),
    };
    model.faces.forEach(function (face) {
        $('<div>').addClass('radio-avatar-view')
            .append($('<p>').addClass('radio-avatar-face').text(faceTitles[face]))
            .append(renderAvatarSvg(model, face, texts))
            .appendTo($avatar);
    });
}

// Draws the avatar of the current view anew (front and shoulder) and binds the live state to it;
// nothing of a previous transmitter or stage survives. presetShown: a preset model is selected;
// its switches are only shown (a click must not change a model that goes to FC and radio) and have
// no live state (avatarLiveState()); knobs and sliders work as in "Your assignment".
function renderRadioWizardAvatar(view, presetShown) {
    closeRadioWizardAvatarPicker();
    const model = buildAvatarModel(view, { readOnly: presetShown, radio: radioWizardState.transmitter });
    drawRadioWizardAvatar(model);
    radioWizardAvatarLive.attach(model);
    updateRadioWizardAvatar();
}

// Removing the focused select fires focusout, whose handler closes the picker again. Without its
// class the picker is no longer found there; a second removal would throw and stop the redraw.
function closeRadioWizardAvatarPicker() {
    $('.tab-auxiliary .radio-avatar-picker').removeClass('radio-avatar-picker').remove();
}

function openRadioWizardAvatarPicker($target, event) {
    closeRadioWizardAvatarPicker();
    const target = avatarPickTarget(radioWizardAvatarLive.model, String($target.attr('data-sw')), $target.attr('data-pos'));
    if (!target) {
        return;
    }
    const $view = $target.closest('.radio-avatar-view');
    const offset = $view.offset();
    let $select;
    if (!target.knob) {
        $select = radioWizardCellSelect(target.sw, target.pos, target.value, target.text);
    } else if (target.pos === null) {
        $select = radioWizardKnobSelect(target.sw);
    } else {
        $select = radioWizardKnobSelect(target.sw, target.pos, target.value);
    }
    $('<div>').addClass('radio-avatar-picker')
        .css({ left: event.pageX - offset.left, top: event.pageY - offset.top })
        .append($('<span>').text((target.sw + ' ' + target.label).trim()))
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
    const computed = radioWizardCompute();
    if (!computed || !computed.plan.ok) {
        return;
    }
    const plan = computed.plan;
    const $modes = $('.tab-auxiliary .modes .mode:not(.glider-mode)');
    const shown = $modes.find('.range').length;
    radioWizardConfirm({
        title: radioWizardPlainMessage('auxiliaryRadioWizardApply'),
        intro: radioWizardPlainMessage('auxiliaryRadioWizardApplyConfirm', [shown, plan.ranges.length]),
        notes: computed.outdated ? [radioWizardPlainMessage('auxiliaryRadioWizardApplyRadio')] : [],
        confirmLabel: radioWizardPlainMessage('auxiliaryRadioWizardApply'),
        cancelLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogCancel'),
    }).then(function (yes) {
        if (!yes) {
            return;
        }
        // Recheck: the setup may have changed while the dialog was open.
        const now = radioWizardCompute();
        // Another model chosen meanwhile: the pilot confirmed the ranges of the other one.
        if (!now || !now.plan.ok || now.preset !== computed.preset) {
            return;
        }
        const current = now.plan;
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

// Modes on the FC that do not belong to the model: the pilot has to confirm, "Apply to Modes" and
// Save come first.
async function saveRadioWizardEdgetxModel() {
    const computed = radioWizardCompute();
    if (!computed || !computed.edgetx.ok) {
        return;
    }
    const edgetx = computed.edgetx;
    if (computed.outdated) {
        const yes = await radioWizardConfirm({
            title: radioWizardPlainMessage('auxiliaryRadioWizardSaveEdgetx'),
            warning: radioWizardPlainMessage('auxiliaryRadioWizardStoredOutdated'),
            confirmLabel: radioWizardPlainMessage('auxiliaryRadioWizardSaveAnyway'),
            cancelLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogCancel'),
        });
        // Recheck: the setup may have changed while the dialog was open.
        const now = yes ? radioWizardCompute() : null;
        if (!now || !now.edgetx.ok || now.edgetx.yaml !== edgetx.yaml) {
            return;
        }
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
        await loadRadioWizardCompare();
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

// usedSwitches (radioWizardCompute) and edgetx are null for a transmitter without a template: no
// comparison, no model, so the gate stays shut (MODEL_NOT_READY).
function radioWizardSdContext(usedSwitches, edgetx) {
    const templateId = radioWizardTemplateId();
    const template = templateId ? TEMPLATES[templateId] : null;
    const info = radioWizardSd.info;
    const compare = template && info && info.ok ? compareRadioWithTemplate(template, radioWizardSd.radio, { usedSwitches: usedSwitches || [] }) : null;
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

function renderRadioWizardSd(usedSwitches, edgetx) {
    const { info, compare, plan } = radioWizardSdContext(usedSwitches, edgetx);
    const cardOk = Boolean(info && info.ok);

    const $candidates = $('.tab-auxiliary .radio-wizard-sd-candidates').empty();
    radioWizardSd.candidates.forEach(function (c) {
        if (cardOk && c.root === info.root) {
            return;
        }
        $candidates.append($('<li class="btn default_btn narrow">').append($('<a href="#">').data('root', c.root)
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
        .removeClass('radio-wizard-finding-error radio-wizard-finding-warn note note_spacer')
        .addClass(status.level === 'info' ? '' : radioWizardLevelClass(status.level))
        .text(status.text);
    fillRadioWizardFindingsSplit($('.tab-auxiliary .radio-wizard-sd-errors'), $('.tab-auxiliary .radio-wizard-sd-findings'),
        compare ? compare.findings : []);

    const canWrite = plan.canWrite && !radioWizardSd.busy;
    $('.tab-auxiliary .radio-wizard-sd-write').toggleClass('disabled', !canWrite);
    // Without a template the note at the transmitter says why; no second reason here.
    $('.tab-auxiliary .radio-wizard-sd-locked').text(plan.canWrite || !edgetx ? '' : plan.reasons.map(function (reason) {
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
        if (!compute) {
            return;
        }
        let ctx = radioWizardSdContext(compute.usedSwitches, compute.edgetx);
        if (!ctx.plan.canWrite) {
            return;
        }
        const root = radioWizardSd.info.root;
        const radio = radioWizardSd.radio;
        const radioHash = radioWizardSd.info.radioHash;
        const target = ctx.plan.target;
        const yaml = compute.edgetx.yaml;
        const needsConfirm = ctx.compare.needsConfirm;
        const outdated = compute.outdated;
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
            warning: [
                outdated ? radioWizardPlainMessage('auxiliaryRadioWizardStoredOutdated') : '',
                needsConfirm ? radioWizardSdMismatchText(ctx.compare) : '',
            ].filter(Boolean).join(' '),
            confirmLabel: radioWizardPlainMessage(needsConfirm || outdated ? 'auxiliaryRadioWizardSdWriteAnyway' : 'auxiliaryRadioWizardSdBackupAndWrite'),
            cancelLabel: radioWizardPlainMessage('auxiliaryRadioWizardDialogCancel'),
        });
        if (!yes) {
            return;
        }

        // Recheck: card, target and model must still be what the pilot confirmed.
        await inspectRadioWizardSd();
        compute = radioWizardCompute();
        ctx = compute ? radioWizardSdContext(compute.usedSwitches, compute.edgetx) : null;
        const info = radioWizardSd.info;
        if (!ctx || !ctx.plan.canWrite || info.radioHash !== radioHash || ctx.plan.target !== target
            || compute.edgetx.yaml !== yaml || (ctx.compare.needsConfirm && !needsConfirm) || (compute.outdated && !outdated)) {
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
            ? radioWizardPlainMessage('auxiliaryRadioWizardSdSelectSlot', [placement.position, placement.file, compute.edgetx.modelName])
            : radioWizardPlainMessage('auxiliaryRadioWizardSdSelectList', [placement.file, compute.edgetx.modelName]);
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
        loadRadioWizardCompare();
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

// ---- Radio model against the flight controller or the wizard ---------------------------------------
// Reading: js/main/radioSd.js models(), readModel(); evaluation: js/radioWizardCompare.js. Nothing is
// written, neither to the card nor to the FC nor into the wizard's setup.

function loadRadioWizardRangeLogic() {
    const fc = FC.CONFIG;
    // An FC that cannot say min_check: its default counts, see js/radioWizardCompare.js
    let minCheck = null;
    mspHelper.getSetting('min_check').then(function (result) {
        minCheck = Number(result?.value) || null;
    }).catch(function (err) {
        console.error(err);
    }).then(function () {
        return mspHelper.getSetting('mode_range_logic_operator');
    }).then(function (result) {
        if (fc !== FC.CONFIG) {
            return;
        }
        radioWizardMinCheck = minCheck;
        radioWizardRangeLogic = result?.setting?.table?.values?.[result.value] || null;
        renderRadioWizard();
    }).catch(function (err) {
        console.error(err);
    });
}

// Reads the model list and the chosen model of the card last inspected. A result overtaken by a newer
// call is dropped; until it is there nothing is compared.
async function loadRadioWizardCompare() {
    const seq = ++radioWizardCompareSeq;
    const info = radioWizardSd.info;
    const compare = radioWizardCompare;
    compare.text = null;
    compare.code = null;
    if (!info || !info.ok || typeof window.electronAPI.radioSdModels !== 'function') {
        compare.models = [];     // hash and file stay together: the same card may come back
        renderRadioWizard();
        return;
    }
    if (compare.hash !== info.radioHash) {
        compare.file = '';       // another card
    }
    const file = compare.file;
    const options = { expectedRadioHash: info.radioHash };
    let list;
    let model = null;
    try {
        list = await window.electronAPI.radioSdModels(info.root, options);
        model = list.ok && file ? await window.electronAPI.radioSdReadModel(info.root, { ...options, file: file }) : null;
    } catch (err) {
        console.error(err);
        list = { ok: false, code: 'FAILED' };
    }
    if (seq !== radioWizardCompareSeq) {
        return;
    }
    const failed = [list, model].find(function (result) { return result && !result.ok; });
    Object.assign(compare, {
        hash: info.radioHash, models: list.ok ? list.models : [], text: model && model.ok ? model.text : null, code: failed ? failed.code : null,
    });
    renderRadioWizard();
}

function radioWizardCompareModes(ids) {
    return ids.map(function (id) {
        const known = modeById(id);
        // A stored range can belong to a mode the FC does not offer at the moment
        const listed = FLIGHT_MODES.find((mode) => mode.permanentId === id);
        return known ? known.name : FC.AUX_CONFIG[FC.AUX_CONFIG_IDS.indexOf(id)] || (listed ? listed.boxName : 'box #' + id);
    }).join(', ');
}

function radioWizardCompareReason(reason, detail) {
    return radioWizardPlainMessage('auxiliaryRadioCompareReason_' + reason, [detail === undefined ? '' : String(detail)]);
}

// computed: radioWizardCompute(), null without a template. Against the FC the wizard's setup does not count.
function runRadioWizardCompare(computed) {
    const compare = radioWizardCompare;
    let wizard = null;
    if (computed && compare.reference === 'wizard') {
        // A full card is no reason against the assignment itself
        const errors = computed.findings.concat(computed.edgetx.findings).filter(function (f) { return f.level === 'error' && f.code !== 'NO_FREE_SLOT'; });
        wizard = {
            transmitter: radioWizardTemplateId(), yaml: computed.edgetx.yaml,
            ranges: (computed.preset ? computed.edgetx : computed.view).fcRanges, hasErrors: errors.length > 0,
        };
    }
    const input = {
        modelText: compare.text, radioText: radioWizardSd.info.radioYml, reference: compare.reference, wizard: wizard,
        fc: {
            ranges: radioWizardStoredRanges, rcmap: rcMapToString(FC.RC_MAP), rangeLogic: radioWizardRangeLogic,
            conditions: glider.loading ? null : glider.conditions, minCheck: radioWizardMinCheck,
        },
        linkChannels: radioWizardLink.channels,
    };
    // Every render comes here; only new data is worth a new evaluation
    const key = JSON.stringify(input);
    if (radioWizardCompareLast.key !== key) {
        radioWizardCompareLast = { key: key, result: compareRadioModel(input) };
    }
    return radioWizardCompareLast.result;
}

function renderRadioWizardCompare(computed) {
    const compare = radioWizardCompare;
    const info = radioWizardSd.info;
    const current = Boolean(info && info.ok && compare.hash === info.radioHash);
    $('.tab-auxiliary .radio-wizard-compare').toggle(current);
    const $model = $('#radio-wizard-compare-model').empty();
    const $status = $('.tab-auxiliary .radio-wizard-compare-status').removeClass('radio-wizard-finding-error').text('');
    const $findings = $('.tab-auxiliary .radio-wizard-compare-findings').empty();
    const $table = $('.tab-auxiliary .radio-wizard-compare-table').hide();
    const $body = $table.find('tbody').empty();
    if (!current) {
        return;
    }
    $model.append($('<option>').val('').text(i18n.getMessage('auxiliaryRadioCompareChoose')));
    compare.models.forEach(function (m) {
        $model.append($('<option>').val(m.file).text(m.name ? m.name + ' (' + m.file + ')' : m.file));
    });
    const listed = compare.models.some(function (m) { return m.file === compare.file; });
    $model.val(listed ? compare.file : '');
    if (compare.code) {
        $status.addClass('radio-wizard-finding-error').text(radioWizardSdText(compare.code));
        return;
    }
    if (compare.text === null) {
        return;
    }

    let result;
    try {
        result = runRadioWizardCompare(computed);
    } catch (err) {
        console.error(err);
        result = { state: 'blocked', code: 'FAILED', detail: '' };
    }
    if (result.state === 'blocked') {
        const detail = result.reason ? radioWizardCompareReason(result.reason, result.detail) : result.detail;
        $status.addClass('radio-wizard-finding-error').text(radioWizardPlainMessage('auxiliaryRadioCompareBlocked_' + result.code, [detail]));
        return;
    }
    const againstWizard = compare.reference === 'wizard';
    const verdict = result.result === 'differs' && !againstWizard ? 'differsFc' : result.result;
    $status.toggleClass('radio-wizard-finding-error', result.result === 'differs')
        .text(radioWizardPlainMessage('auxiliaryRadioCompareResult_' + verdict, [result.counts.different, result.counts.open])
            + (result.noModule ? ' ' + radioWizardPlainMessage('auxiliaryRadioCompareNoModule') : '')
            + ' ' + radioWizardPlainMessage('auxiliaryRadioCompareNotLoaded'));
    const findings = result.modes.map(function (mode) {
        return {
            level: mode.level,
            i18n: {
                key: 'auxiliaryRadioCompareMode_' + mode.status,
                params: [radioWizardCompareModes([mode.id]), mode.channels.map(function (ch) { return 'CH' + ch; }).join(', ')],
            },
        };
    });
    fillRadioWizardFindings($findings, findings);

    $table.find('.radio-wizard-compare-expected').toggle(againstWizard);
    const addRow = function (cells, expected, row) {
        const $tr = $('<tr>');
        cells.concat(againstWizard ? [expected] : []).forEach(function (text) { $tr.append($('<td>').text(text || '-')); });
        // Against the FC a position is only shown, not judged
        const text = row.status === 'shown' ? '-' : radioWizardPlainMessage('auxiliaryRadioCompareStatus_' + row.status)
            + (row.reason ? ': ' + radioWizardCompareReason(row.reason, row.detail) : '')
            + (row.status === 'different' && !row.reason && !againstWizard ? ': ' + radioWizardPlainMessage('auxiliaryRadioCompareStickExpected', [expected]) : '');
        $body.append($tr.append($('<td>').toggleClass('radio-wizard-finding-error', row.status === 'different' || row.status === 'none').text(text)));
    };
    const micros = function (row) {
        return row.us ? row.us.filter(function (v, i) { return row.us.indexOf(v) === i; }).join(' - ') : '';
    };
    result.rows.forEach(function (row) {
        addRow([row.where, 'CH' + row.channel, micros(row), row.us ? radioWizardCompareModes(row.ids) : ''], radioWizardCompareModes(row.expected), row);
    });
    result.sticks.forEach(function (stick) {
        const actual = stick.actual && stick.reversed ? radioWizardPlainMessage('auxiliaryRadioCompareReversed', [stick.actual]) : stick.actual;
        addRow([i18n.getMessage('auxiliaryRadioCompareStick'), 'CH' + stick.channel, micros(stick), actual], stick.expected, stick);
    });
    $table.show();
}

// ---- Camber and Butterfly: the Servo Wizard's trigger logic conditions as mode boxes ---------------
// Logic without DOM: js/gliderTriggers.js. Two categories right after "Fixed Wing", cloned from the
// tab's own templates (same markup and classes as the modes): "Camber" with Speed, Neutral and
// Thermal on one channel, and "Air Brakes" with Butterfly (Spoilers and Land Assist have no
// function yet). They appear only where the store has lcRoles for this FC and the FC holds the
// expected form, and are written only with the tab's Save. The boxes carry the class glider-mode,
// which the tab's own mode handling skips (Save, the radio wizard's apply, the slider read-out),
// so they are never taken for real modes. Each box has exactly the one range of its role
// condition: Add Range stays disabled and there is no delete, because a role condition is never
// emptied (the Servo Wizard's mixer hangs on it); removing camber or butterfly is the Servo
// Wizard's job. The slider positions snap to the 25 us grid, the model keeps the FC's exact values
// (e.g. 1333) until a handle is moved, so opening and saving never rewrites an untouched threshold.
const GLIDER_READ_TIMEOUT_MS = 15000;
const GLIDER_WRITE_TIMEOUT_MS = 5000;
// The FC's own state of the role conditions, for the boxes' "active" look as with real modes
const GLIDER_STATUS_INTERVAL_MS = 250;
const glider = {
    shown: false,      // boxes belong to the DOM of the open tab
    busy: false,       // a save with logic conditions is running (module-wide, survives a tab change)
    loading: false,
    seq: 0,            // drops a read overtaken by a newer one or by leaving the tab
    roles: null,       // lcRoles from the store, null = no boxes at all
    conditions: null,  // the 64 slots as last read, null = not read
    read: null,        // readTriggers() of those
    model: null,       // { camber: { thermal, speed } | null, butterfly: { low, high } | null }
    channel: { camber: -1, butterfly: -1 },  // AUX index as in the mode rows' channel select
    sliders: {},       // noUiSlider elements by box (speed, neutral, thermal, butterfly)
    auxChannelCount: 0,
};
const GLIDER_PIPS = { mode: 'values', values: [900, 1000, 1200, 1400, 1500, 1600, 1800, 2000, 2100], density: 4, stepped: true };

function initGliderTriggers(auxChannelCount) {
    glider.shown = true;
    glider.auxChannelCount = auxChannelCount;
    glider.loading = false;
    glider.conditions = null;
    glider.read = null;
    glider.model = null;
    glider.channel = { camber: -1, butterfly: -1 };   // those of the FC before
    glider.sliders = {};
    glider.roles = rolesFromBuild(readPerFc(store, SERVO_WIZARD_BUILDS_KEY, FC));
    // Without roles there are no boxes; the radio wizard still needs the channels of the conditions.
    if (!glider.roles && !radioWizardState.enabled) {
        return;
    }
    if (glider.busy) {
        // a save from an earlier opening still runs; it reloads the boxes when it is done
        glider.loading = true;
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

// Reads the FC and draws the boxes. Why a category is missing (not readable, role changed in the
// Programming tab) goes to the log line only, not into the tab.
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
        if (!glider.read) {
            if (glider.roles) {
                GUI.log(gliderText('auxiliaryGliderReadFailed'));
            }
        } else {
            ['camber', 'butterfly'].forEach(function (trigger) {
                const r = glider.read[trigger];
                if (r && !r.ok) {
                    GUI.log(gliderText('auxiliaryGliderMismatch', [gliderLabel(trigger),
                        gliderText('auxiliaryGliderMismatch_' + r.code, [r.index === undefined ? '' : r.index])]));
                }
            });
        }
        const camber = glider.read && glider.read.camber && glider.read.camber.ok ? glider.read.camber : null;
        const butterfly = glider.read && glider.read.butterfly && glider.read.butterfly.ok ? glider.read.butterfly : null;
        glider.model = camber || butterfly ? {
            camber: camber ? { thermal: camber.thermal, speed: camber.speed } : null,
            butterfly: butterfly ? { low: butterfly.low, high: butterfly.high } : null,
        } : null;
        glider.channel = {
            camber: camber ? camber.channel - FIRST_AUX_CHANNEL : -1,
            butterfly: butterfly ? butterfly.channel - FIRST_AUX_CHANNEL : -1,
        };
        renderGliderTriggers();
        renderRadioWizard();
    });
}

function gliderText(key, params) {
    return radioWizardPlainMessage(key, (params || []).map(String));
}

// Name of a trigger in the save dialog and the log
function gliderLabel(trigger) {
    return gliderText(trigger === 'camber' ? 'auxiliaryGliderCamber' : 'auxiliaryGliderButterfly');
}

// Where the categories go: right after the Fixed Wing section, i.e. before the next section that
// follows it; without Fixed Wing before the first section that comes after it in the tab's order;
// else at the end.
function gliderInsertAnchor($body) {
    const $fixedWing = $body.children('[id="section-Fixed Wing"]').first();
    if ($fixedWing.length) {
        return $fixedWing.nextAll('.modeSection').first();
    }
    const after = ['Multi-rotor', 'OSD Modes', 'FPV Camera Modes', 'VTOL', 'Beeper', 'Gimbal', 'Misc Modes'];
    for (const name of after) {
        const $section = $body.children('[id="section-' + name + '"]').first();
        if ($section.length) {
            return $section;
        }
    }
    return $();
}

function gliderSection(key) {
    const $section = $('#tab-auxiliary-templates .modeSection').clone();
    $section.attr('id', 'section-glider-' + key).addClass('glider-row');
    $section.find('.modeSectionName').text(gliderText('auxiliaryGliderCategory_' + key));
    return $section;
}

// A mode box from the tab's template; Add Range shown disabled (see the block comment)
function gliderBox(key) {
    const $mode = $('#tab-auxiliary-templates .mode').clone();
    $mode.attr('id', 'glider-mode-' + key).addClass('glider-row glider-mode').attr('data-glider', key);
    $mode.find('.name').text(gliderText('auxiliaryGliderMode_' + key));
    $mode.find('a.addRange').addClass('disabled').attr('aria-disabled', 'true').on('click', function (e) {
        e.preventDefault();
    });
    return $mode;
}

// The range line from the tab's template (channel select, Min/Max, slider with scale and marker),
// without the delete link
function gliderRange($mode, auxIndex) {
    const $range = $('#tab-auxiliary-templates .range').clone();
    $range.find('.delete').remove();
    const $channel = $range.find('.channel');
    if (auxIndex >= 0 && $channel.find('option[value="' + auxIndex + '"]').length === 0) {
        $channel.append($('<option>').val(auxIndex).text('CH ' + (auxIndex + FIRST_AUX_CHANNEL)));
    }
    $channel.val(auxIndex);
    $mode.find('.ranges').append($range);
    return $range;
}

function gliderSlider($range, options) {
    const slider = $range.find('.channel-slider')[0];
    noUiSlider.create(slider, Object.assign({
        step: TRIGGER_STEP,
        range: { min: TRIGGER_MIN, max: TRIGGER_MAX },
        format: wNumb({ decimals: 0 }),
        pips: GLIDER_PIPS,
    }, options));
    return slider;
}

function renderGliderTriggers() {
    if (!glider.shown) {
        return;
    }
    const $body = $('.tab-auxiliary table.modes > tbody').first();
    $body.children('.glider-row').remove();
    glider.sliders = {};
    if (!glider.model) {
        interval.remove('glider_lc_status');
        return;
    }
    const rows = [];
    if (glider.model.camber) {
        rows.push(gliderSection('camber'));
        CAMBER_BOXES.forEach(function (box) {
            rows.push(buildGliderCamberBox(box));
        });
    }
    // Air Brakes comes with any basis; without a butterfly role its box stays empty like Spoilers
    rows.push(gliderSection('airBrakes'));
    rows.push(buildGliderButterflyBox());
    rows.push(gliderBox('spoilers'));
    rows.push(gliderBox('landAssist'));
    const $anchor = gliderInsertAnchor($body);
    rows.forEach(function ($row) {
        if ($anchor.length) {
            $row.insertBefore($anchor);
        } else {
            $body.append($row);
        }
    });
    updateGliderLimits();
    interval.add('glider_lc_status', pollGliderStatus, GLIDER_STATUS_INTERVAL_MS);
}

function buildGliderCamberBox(box) {
    const $mode = gliderBox(box);
    const $range = gliderRange($mode, glider.channel.camber);
    const ranges = camberBoxRanges(glider.model.camber.thermal, glider.model.camber.speed);
    // Speed and Thermal end at the fixed 2100 / 900: one handle, the bar runs to that end
    const options = {
        speed: { start: [ranges.speed.start], connect: [false, true], behaviour: 'snap' },
        neutral: { start: [ranges.neutral.start, ranges.neutral.end], connect: true, margin: CAMBER_MIN_GAP, behaviour: 'snap' },
        thermal: { start: [ranges.thermal.end], connect: [true, false], behaviour: 'snap' },
    }[box];
    const slider = gliderSlider($range, options);
    glider.sliders[box] = slider;
    // Moves of the user only ('slide', 'change'; never fired by create or set)
    slider.noUiSlider.on('slide', function (values, handle) {
        moveGliderCamber(box, handle, values[handle], false);
    });
    slider.noUiSlider.on('change', function (values, handle) {
        moveGliderCamber(box, handle, values[handle], true);
    });
    // The three boxes share one channel
    $range.find('.channel').on('change', function () {
        setGliderCamberChannel(Number.parseInt($(this).val(), 10));
    });
    return $mode;
}

// A handle moved: the shared limit changes, the neighbour box follows. The box being dragged is
// set only on release (clamped), the others at once.
function moveGliderCamber(box, handle, value, released) {
    const limit = CAMBER_BOX_HANDLES[box][handle];
    glider.model.camber = moveCamberLimit(glider.model.camber, limit, value);
    const ranges = camberBoxRanges(glider.model.camber.thermal, glider.model.camber.speed);
    CAMBER_BOXES.forEach(function (b) {
        const slider = glider.sliders[b];
        if (!slider || (b === box && !released)) {
            return;
        }
        slider.noUiSlider.set({ speed: [ranges.speed.start], neutral: [ranges.neutral.start, ranges.neutral.end], thermal: [ranges.thermal.end] }[b]);
    });
    updateGliderLimits();
}

function setGliderCamberChannel(auxIndex) {
    const before = glider.channel.camber;
    glider.channel.camber = Number.isInteger(auxIndex) ? auxIndex : -1;
    $('.tab-auxiliary .glider-mode').each(function () {
        if (CAMBER_BOXES.includes($(this).attr('data-glider'))) {
            $(this).find('.channel').val(glider.channel.camber);
        }
    });
    if (glider.channel.camber !== before) {
        renderRadioWizard();   // reserved channels changed
    }
}

function buildGliderButterflyBox() {
    const $mode = gliderBox('butterfly');
    if (!glider.model.butterfly) {
        return $mode;
    }
    const model = glider.model.butterfly;
    const $range = gliderRange($mode, glider.channel.butterfly);
    const slider = gliderSlider($range, {
        start: [model.low, model.high],
        behaviour: 'snap-drag',
        margin: BUTTERFLY_MIN_WIDTH,
        connect: true,
    });
    glider.sliders.butterfly = slider;
    // A handle whose slider value changed takes that value, the other keeps its exact one
    // (dragging the bar moves both)
    let last = slider.noUiSlider.get(true).map(Math.round);
    const onMove = function (values) {
        const now = values.map(function (v) { return Math.round(Number(v)); });
        now.forEach(function (v, i) {
            if (v !== last[i]) {
                model[i === 0 ? 'low' : 'high'] = v;
            }
        });
        last = now;
        updateGliderLimits();
    };
    slider.noUiSlider.on('slide', onMove);
    slider.noUiSlider.on('change', onMove);
    $range.find('.channel').on('change', function () {
        const v = Number.parseInt($(this).val(), 10);
        glider.channel.butterfly = Number.isInteger(v) ? v : -1;
        renderRadioWizard();   // reserved channels changed
    });
    return $mode;
}

// Min / Max of every box from the exact model values, not the snapped slider positions
function updateGliderLimits() {
    if (!glider.model) {
        return;
    }
    const limits = {};
    if (glider.model.camber) {
        Object.assign(limits, camberBoxRanges(glider.model.camber.thermal, glider.model.camber.speed));
    }
    if (glider.model.butterfly) {
        limits.butterfly = { start: glider.model.butterfly.low, end: glider.model.butterfly.high };
    }
    Object.entries(limits).forEach(function ([box, range]) {
        const $box = $('#glider-mode-' + box);
        $box.find('.lowerLimitValue').text(range.start);
        $box.find('.upperLimitValue').text(range.end);
    });
}

function pollGliderStatus() {
    if (!glider.shown || !glider.model || glider.busy || !CONFIGURATOR.connectionValid) {
        return;
    }
    mspHelper.loadLogicConditionsStatus();
}

function gliderChannelNumber(auxIndex) {
    return Number.isInteger(auxIndex) && auxIndex >= 0 ? auxIndex + FIRST_AUX_CHANNEL : null;
}

function gliderWanted() {
    const m = glider.model;
    return {
        camber: m && m.camber ? { channel: gliderChannelNumber(glider.channel.camber), thermal: m.camber.thermal, speed: m.camber.speed } : null,
        butterfly: m && m.butterfly ? { channel: gliderChannelNumber(glider.channel.butterfly), low: m.butterfly.low, high: m.butterfly.high } : null,
    };
}

// Channels of the real mode ranges in the sliders, with the mode's name (for the save checks)
function gliderModeChannels() {
    const modes = [];
    $('.tab-auxiliary .modes .mode:not(.glider-mode)').each(function () {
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

// FC state of a role condition: true / false, null when not known (not read yet)
function gliderRoleActive(role) {
    const index = glider.roles ? glider.roles[role] : undefined;
    if (index === undefined) {
        return null;
    }
    const value = FC.LOGIC_CONDITIONS_STATUS.get(index);
    return value === null ? null : value !== 0;
}

// From the tab's 50 ms MSP_RC cycle, after its own update_ui(): the boxes take the classes of a mode
// (on: the FC's role condition is true; inRange: the channel is in the box's range; off), boxes
// without a range none, and are hidden like unused modes. The marker on the slider is moved by
// the tab's own update_marker(). A camber box switched by auto detect takes the other two along.
function updateGliderLive() {
    if (!glider.shown || !glider.model) {
        return;
    }
    const $boxes = $('.tab-auxiliary .glider-mode');
    if (glider.model.camber) {
        $boxes.each(function () {
            if (!CAMBER_BOXES.includes($(this).attr('data-glider'))) {
                return;
            }
            const v = Number.parseInt($(this).find('.channel').val(), 10);
            if (Number.isInteger(v) && v !== glider.channel.camber) {
                setGliderCamberChannel(v);
            }
        });
    }
    const value = function (ch) {
        const v = ch ? FC.RC.channels[ch - 1] : undefined;
        return Number.isFinite(v) ? v : null;
    };
    const wanted = gliderWanted();
    const state = {};
    if (wanted.camber) {
        const zone = camberZone(value(wanted.camber.channel), wanted.camber.thermal, wanted.camber.speed);
        const speed = gliderRoleActive('camberSpeed');
        const thermal = gliderRoleActive('camberThermal');
        let neutral = gliderRoleActive('camberMid');
        if (neutral === null && speed !== null && thermal !== null) {
            neutral = !speed && !thermal;
        }
        state.speed = liveState(speed, zone === 'speed');
        state.neutral = liveState(neutral, zone === 'neutral');
        state.thermal = liveState(thermal, zone === 'thermal');
    }
    if (wanted.butterfly) {
        const b = wanted.butterfly;
        state.butterfly = liveState(gliderRoleActive('butterfly'), butterflyActive(value(b.channel), b.low, b.high));
    }
    const hideUnused = $('#switch-toggle-unused').prop('checked');
    $boxes.each(function () {
        const s = state[$(this).attr('data-glider')];
        $(this).removeClass('on inRange off');
        if (s) {
            $(this).addClass(s);
        }
        $(this).toggle(!(hideUnused && !s));
    });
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

function runGliderSave(prepared, modesSave) {
    glider.busy = true;
    // An error reply of the FC ends the save only while the wizard is on; it never counts as stored
    let accepted = true;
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
                mspHelper.sendModeRanges(function (all) {
                    accepted = all;
                    resolve(all || !radioWizardState.enabled);
                });
            }), GLIDER_READ_TIMEOUT_MS, false);
        },
        saveToEeprom: function () {
            const saved = MSP.promise(MSPCodes.MSP_EEPROM_WRITE).then(function (result) {
                accepted = accepted && mspAccepted(result);
                return result !== false && (accepted || !radioWizardState.enabled);
            });
            return withTimeout(saved, GLIDER_WRITE_TIMEOUT_MS, false);
        },
    }).then(function (result) {
        finishGliderSave(result, modesSave, accepted);
    });
}

function finishGliderSave(result, modesSave, accepted) {
    glider.busy = false;
    if (result.status === 'saved') {
        finishModesSave(modesSave, accepted);
        if (result.written > 0) {
            GUI.log(gliderText('auxiliaryGliderSaved', [result.written]));
        }
    } else {
        // Before the mode ranges went out, FC.MODE_RANGES must keep what the FC holds
        if (result.status !== 'failed' || (result.step !== 'modes' && result.step !== 'eeprom')) {
            cancelModesSave(modesSave);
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
