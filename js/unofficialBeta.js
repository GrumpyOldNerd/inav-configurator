'use strict';

/*
 * This build is not an INAV release. Its version number stays 10.0.0 for every comparison and
 * for MSP, so the user sees this name instead.
 */

export const BETA_NAME = "Grumpy's Unofficial Beta";

// Of this Configurator. The firmware says its own only in the CLI: 1.5.4 here and in Beta 1.5.4, 1.5 in Beta 1.5 to 1.5.3, and 1.1 in Beta 1.1 to 1.4.1. All have the same source revision.
export const BETA_VERSION = '1.6';

// Start of the bundled firmware file names, in place of "inav"
export const BETA_FIRMWARE_PREFIX = 'inav-grumpys-unofficial-beta';

// Source revision of the bundled firmware, as MSP_BUILD_INFO reports it
const BETA_FIRMWARE_REVISION = 'd4493bd7';

/** The connected flight controller runs the firmware that came with this Configurator. */
export function isBetaFirmware(config) {
    return config?.buildRevision === BETA_FIRMWARE_REVISION && config.flightControllerVersion === '10.0.0';
}
