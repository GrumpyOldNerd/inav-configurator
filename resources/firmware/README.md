# Bundled firmware

The Firmware Flasher offers every `.hex` file in this folder as Grumpy's Unofficial Beta, without internet.
The files keep the names of the firmware build:

    inav_<version>_<TARGET>.hex
    inav-with-servotester_<version>_<TARGET>.hex
    inav-grumpys-unofficial-beta-with-servotester_<version>_<TARGET>.hex

If a target has both, the one with the servo tester is preselected. `forge.config.js` copies the
folder into the packaged app. An empty folder is fine.
