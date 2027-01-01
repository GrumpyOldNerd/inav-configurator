'use strict';

import GUI from './gui';
import FC from './fc';
import CONFIGURATOR from './data_storage';
import MSP from './msp';
import MSPCodes from './msp/MSPCodes';
import { craftNameForDisplay } from './craftName';
import mspDeduplicationQueue from './msp/mspDeduplicationQueue';

 var periodicStatusUpdater = (function () {

    var publicScope = {},
        privateScope = {};

    var stoppped = false;

    /**
     *
     * @param {number=} baudSpeed
     * @returns {number}
     */
    publicScope.getUpdateInterval = function (baudSpeed) {

        if (!baudSpeed) {
            baudSpeed = 115200;
        }

        if (baudSpeed >= 115200) {
            return 300;
        } else if (baudSpeed >= 57600) {
            return 600;
        } else if (baudSpeed >= 38400) {
            return 800;
        } else {
            return 1000;
        }
    };

    privateScope.updateView = function () {

        var active = ((Date.now() - MSP.analog_last_received_timestamp) < publicScope.getUpdateInterval(CONFIGURATOR.connection.bitrate) * 3);

        if (FC.isModeEnabled('ARM')) {
            $("#armedIcon").removeClass('armed');
            $("#armedIcon").addClass('armed-active');
        } else {
            $("#armedIcon").removeClass('armed-active');
            $("#armedIcon").addClass('armed');
        }
        if (FC.isModeEnabled('FAILSAFE')) {
            $("#failsafeicon").removeClass('failsafe');
            $("#failsafeicon").addClass('failsafe-active');
        } else {
            $("#failsafeicon").removeClass('failsafe-active');
            $("#failsafeicon").addClass('failsafe');
        }

        if (FC.ANALOG != undefined) {
            var nbCells;

            nbCells = FC.ANALOG.cell_count;
            var min = FC.MISC.vbatmincellvoltage * nbCells;
            var max = FC.MISC.vbatmaxcellvoltage * nbCells;
            var warn = FC.MISC.vbatwarningcellvoltage * nbCells;

            $(".battery-status").css({
                width: FC.ANALOG.battery_percentage + "%",
                display: 'inline-block'
            });
        
            if (active) {
                $("#linkicon").removeClass('link');
                $("#linkicon").addClass('link-active');
            } else {
                $("#linkicon").removeClass('link-active');
                $("#linkicon").addClass('link');
            }

            if (((FC.ANALOG.use_capacity_thresholds && FC.ANALOG.battery_remaining_capacity <= FC.MISC.battery_capacity_warning - FC.MISC.battery_capacity_critical) || (!FC.ANALOG.use_capacity_thresholds && FC.ANALOG.voltage < warn)) || FC.ANALOG.voltage < min) {
                $(".battery-status").css('background-color', '#D42133');
            } else {
                $(".battery-status").css('background-color', '#59AA29');
            }

            $(".battery-legend").text(FC.ANALOG.voltage + " V");
        }

        $('#quad-status_wrapper').show();
        publicScope.updateCraftName();
    };

    // Craft name left of the battery box; hidden while the FC has none and in the servo tester
    publicScope.updateCraftName = function () {
        const name = craftNameForDisplay(FC.CONFIG && FC.CONFIG.name);
        const $box = $('#craft-name_wrapper');
        $box.find('.craft-name').text(name);
        $box.toggle(CONFIGURATOR.connectionValid && name.length > 0 && !FC.SERVO_TESTER?.active);
    };

    // Not locked yet: armed when the Configurator connected, or restarted behind a link that stays open (radio link)
    privateScope.keepArmingLock = function (response) {
        const armedOrLocked = (1 << 2) | (1 << 31);
        const code = MSPCodes.MSP2_INAV_SET_ARMING_DISABLED;
        // Not while one is on its way: it would be tried again and could follow the release of a disconnect
        if (response && FC.hasArmingLock() && !(FC.CONFIG.armingFlags & armedOrLocked) && !mspDeduplicationQueue.check(code)) {
            MSP.send_message(code, [1]);
        }
    };

    publicScope.run = function () {

        if (!CONFIGURATOR.connectionValid) {
            return;
        }

        $(".quad-status-contents").css({
            display: 'inline-block'
        });

        if (!stoppped && !CONFIGURATOR.cliActive) {

            MSP.send_message(MSPCodes.MSP_SENSOR_STATUS, false, false);
            MSP.send_message(MSPCodes.MSPV2_INAV_STATUS, false, false, privateScope.keepArmingLock);
            MSP.send_message(MSPCodes.MSP_ACTIVEBOXES, false, false);
            MSP.send_message(MSPCodes.MSPV2_INAV_ANALOG, false, false);
            

            privateScope.updateView();
        }
    };

    publicScope.stop = function() {
        stoppped = true;
    }

    publicScope.resume = function() {
        stoppped = false;
    }

    return publicScope;
})();

export default periodicStatusUpdater;
