// Builders of hand-written EdgeTX preset files (tests/radio-setup-presets.test.mjs) and the Pocket Flight & Navigation
// preset as the wizard wrote it before 10.12.2026, with RTH and NAV LAUNCH on their own channel CH7: such files are on
// radios already and must still be read (tests/radio-load.test.mjs). Hand-written, not made with the generator.
import { goldenLogical, goldenLockLine, goldenTimer, goldenFlightModes, goldenWarnings } from './basics.mjs';

export const crlf = (lines) => lines.join('\r\n') + '\r\n';
export const mix = (ch, src, weight, extra = []) => [' -', `   destCh: ${ch}`, `   srcRaw: "${src}"`, ...extra.filter((e) => e.startsWith('   mltpx')), `   weight: ${weight}`, ...extra.filter((e) => e.startsWith('   swtch'))];
export const repl = (ch, weight, sw) => mix(ch, 'MAX', weight, ['   mltpx: REPL', `   swtch: "${sw}"`]);
export const lim = (ch, name) => [`   ${ch}:`, `      name: "${name}"`];

// Pocket Flight & Navigation AS THE WIZARD WROTE IT UNTIL 9.12.2026 (RTH on its own channel CH7), written by hand: 4 levels on CH6 (weights -100/-44/44/100, base ANGLE),
// 3 levels on CH7 (base none, SD Down LAUNCH, SC Down RTH last), CH8 MULTI FUNCTION while armed (2 levels -100/100,
// L1 = SE pressed AND armed), CH9 the OSD layouts on S1 (source P1, 5 levels -100/-44/0/44/100 from > -60/-20/20/60 %,
// L2-L5).
// Basic functions (since 9.12.2026, L6-L22): arm lock on SA Down (disarm = SA Up = -100); MANUAL is the CH6 level -100
// (1000 us, range up to 1150 us: (1150 - 1500) / 5.12 = -68.4 -> below -68 %), RTH the CH7 level 100 (range from
// 1750 us: 48.8 -> above 49 %); warnings SA Up (ARM off), SC Mid (RTH off, Mid free), SD Up (LAUNCH is Down);
// SB has three modes, SE is a push button. Timer name of 3, flight mode name of 6 characters (128x64 schema).
// Button chain (IFWG stage 2, L23-L35): safe = L24 = (SA not Down AND throttle down (L6), AND switch not armed (L12))
// AND no re-arm window (L17); release after <= 1.5 s reset timer 1, a tone at 1.5 / 3.0 / 4.5 / 6.0 s, release
// within 1.5-3.0 s OSD menu (0.5 s), 3.0-4.5 s save (1 s), 4.5-6.0 s mission (1 s), the override on AND(window, safe).
// Override values per channel of AETR: menu A 0 E 100 T 0 R -100, save 100 -100 -100 -100, mission 100 100 -100 0.
export const lsLine = (i, func, def, andsw, duration) => [`   ${i}:`, `      func: ${func}`, `      def: "${def}"`,
    ...(andsw ? [`      andsw: "${andsw}"`] : []), ...(duration ? [`      duration: ${duration}`] : [])];
export const fnLine = (i, swtch, func, def) => [`   ${i}:`, `      swtch: "${swtch}"`, `      func: ${func}`, `      def: "${def}"`];
export const POCKET_CHAIN_LS = (b) => [
    ...lsLine(22, 'FUNC_AND', '!SA2,L6', '!L12'), ...lsLine(23, 'FUNC_AND', 'L23,!L17'),
    ...lsLine(24, 'FUNC_EDGE', `${b},0,15`, 'L24'),
    ...lsLine(25, 'FUNC_EDGE', `${b},15,<`, 'L24'), ...lsLine(26, 'FUNC_EDGE', `${b},15,30`, 'L24', 5), ...lsLine(27, 'FUNC_AND', 'L27,L24'),
    ...lsLine(28, 'FUNC_EDGE', `${b},30,<`, 'L24'), ...lsLine(29, 'FUNC_EDGE', `${b},30,45`, 'L24', 10), ...lsLine(30, 'FUNC_AND', 'L30,L24'),
    ...lsLine(31, 'FUNC_EDGE', `${b},45,<`, 'L24'), ...lsLine(32, 'FUNC_EDGE', `${b},45,60`, 'L24', 10), ...lsLine(33, 'FUNC_AND', 'L33,L24'),
    ...lsLine(34, 'FUNC_EDGE', `${b},60,<`, 'L24'),
];
export const POCKET_CHAIN_FN = [
    ...fnLine(0, 'L25', 'RESET', 'Tmr1,1'),
    ...fnLine(1, 'L26', 'PLAY_SOUND', 'Bp1,1,1x'),
    ...fnLine(2, 'L28', 'OVERRIDE_CHANNEL', '0,0,1'), ...fnLine(3, 'L28', 'OVERRIDE_CHANNEL', '1,100,1'),
    ...fnLine(4, 'L28', 'OVERRIDE_CHANNEL', '2,0,1'), ...fnLine(5, 'L28', 'OVERRIDE_CHANNEL', '3,-100,1'),
    ...fnLine(6, 'L29', 'PLAY_SOUND', 'Bp2,1,1x'),
    ...fnLine(7, 'L31', 'OVERRIDE_CHANNEL', '0,100,1'), ...fnLine(8, 'L31', 'OVERRIDE_CHANNEL', '1,-100,1'),
    ...fnLine(9, 'L31', 'OVERRIDE_CHANNEL', '2,-100,1'), ...fnLine(10, 'L31', 'OVERRIDE_CHANNEL', '3,-100,1'),
    ...fnLine(11, 'L32', 'PLAY_SOUND', 'Bp3,1,1x'),
    ...fnLine(12, 'L34', 'OVERRIDE_CHANNEL', '0,100,1'), ...fnLine(13, 'L34', 'OVERRIDE_CHANNEL', '1,100,1'),
    ...fnLine(14, 'L34', 'OVERRIDE_CHANNEL', '2,-100,1'), ...fnLine(15, 'L34', 'OVERRIDE_CHANNEL', '3,0,1'),
    ...fnLine(16, 'L35', 'PLAY_SOUND', 'Wrn1,1,1x'),
];
export const goldenPocketNavBefore = (button) => crlf([
    'header:', '   name: "MYPLANE"', ...goldenTimer('Flt', 5), 'mixData:',
    ...mix(0, 'Ail', 100), ...mix(1, 'Ele', 100), ...mix(2, 'Thr', 100), ...mix(3, 'Rud', 100),
    ...mix(4, 'SA', 100), ...goldenLockLine(-100, 5),
    ...mix(5, 'MAX', 44), ...repl(5, -44, 'SB1'), ...repl(5, 100, 'SC0'), ...repl(5, -100, 'SB2'), ...repl(5, 44, 'SC2'),
    ...mix(6, 'MAX', -100), ...repl(6, 0, 'SD2'), ...repl(6, 100, 'SC2'),
    ...mix(7, 'MAX', -100), ...repl(7, 100, 'L1'),
    ...mix(8, 'MAX', -100), ...repl(8, -44, 'L2'), ...repl(8, 0, 'L3'), ...repl(8, 44, 'L4'), ...repl(8, 100, 'L5'),
    'limitData:', ...lim(0, 'Ail'), ...lim(1, 'Ele'), ...lim(2, 'Thr'), ...lim(3, 'Rud'),
    ...lim(4, 'ARM'), ...lim(5, 'MODE'), ...lim(6, 'RTH'), ...lim(7, 'FUNC'), ...lim(8, 'OSD'),
    'logicalSw:', ...lsLine(0, 'FUNC_AND', `${button},L12`),
    ...lsLine(1, 'FUNC_VPOS', 'P1,-60'), ...lsLine(2, 'FUNC_VPOS', 'P1,-20'), ...lsLine(3, 'FUNC_VPOS', 'P1,20'), ...lsLine(4, 'FUNC_VPOS', 'P1,60'),
    ...goldenLogical({ base: 5, on: 'SA2', manual: ['FUNC_VNEG', 'ch(5),-68'], rth: ['FUNC_VPOS', 'ch(6),49'] }),
    ...POCKET_CHAIN_LS(button),
    'customFn:', ...POCKET_CHAIN_FN,
    ...goldenFlightModes('Stab', 5), ...goldenWarnings([['SA', 'up'], ['SC', 'mid'], ['SD', 'up']]),
]);

// The FC's mode ranges of that file (box ids: ARM 0, ANGLE 1, MANUAL 12, NAV POSHOLD 11, NAV LAUNCH 36, NAV RTH 10,
// MULTI FUNCTION 61, OSD OFF 19, OSD ALT 1-3 42-44): CH6 4 levels, CH7 3 levels, CH8 2 levels, CH9 the OSD knob
const R = (id, channel, start, end) => ({ id, auxChannelIndex: channel - 5, range: { start, end } });
export const POCKET_NAV_RANGES_BEFORE = Object.freeze([R(0, 5, 1500, 2100), R(12, 6, 900, 1150), R(1, 6, 1500, 2100), R(11, 6, 1875, 2100),
    R(36, 7, 1250, 1750), R(10, 7, 1750, 2100), R(61, 8, 1500, 2100), R(19, 9, 900, 1150), R(42, 9, 1400, 1625), R(43, 9, 1625, 1875),
    R(44, 9, 1875, 2100)]);
