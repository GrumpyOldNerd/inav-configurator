'use strict';

// SVG markup of the transmitter avatar (model from js/radioAvatar.js), one drawing per face.
// Pure: returns a string, no DOM. Sizes are user units of the viewBox, so the drawing scales with
// its container; colours come from classes in src/css/tabs/auxiliary.css. The tab finds the live
// parts by data-sw / data-pos and only moves classes and the live text:
//   .radio-avatar-row[data-sw][data-pos]   callout row of a position (.locked or .editable)
//   .radio-avatar-dot[data-sw][data-pos]   position marker on the switch
//   .radio-avatar-btn[data-sw][data-pos]   button of a multi-button switch (GX12 GR1)
//   .radio-avatar-live[data-sw]            live text in the callout header
//   tspan[data-mode]                       one mode of a row
// Body outlines and the shoulder depth are drawing only, no hardware facts (the layout block of
// the template holds positions only; its comment in templates.js says why).

import { ACRO, modeById } from './radioSetup/index.js';

export const AVATAR_W = 1300;
const BX = 300;
const BW = 700;
const BY = 20;
const CW = 230;
const HH = 24;
const RH = 20;
const GAP = 10;
const MARGIN = 10;
const NOTE_H = 26;
// Depth of the shoulder relative to the width of the radio; not measured.
export const TOP_ASPECT = 0.35;

// Shoulder view: seen from the pilot's side and above, camera TILT_DEG over the horizontal. The
// shoulder (face 'top', y 0 = front edge at the stick face, 1 = rear edge) is foreshortened in
// depth by sin(TILT_DEG), the upper part of the stick face (face 'front', y 0 = top edge) below
// it by cos(TILT_DEG). x is the same on both faces, so a shoulder switch stands right above the
// front switch under it. The drawn shoulder is TILT_PAD larger than the layout's 0..1 box at the
// rear and at the front edge, so switches placed on the edge (Horus y 0.035) lie inside it.
export const TILT_DEG = 75;
export const TILT_PAD = 24;
// Front elements down to this layout y count as "near the top edge" and are shown below the
// shoulder as marks; their names stand FRONT_STRIP_MARGIN below the lowest of them.
export const FRONT_STRIP_MAX_Y = 0.35;
export const FRONT_STRIP_MARGIN = 0.06;
const FRONT_STRIP_DEFAULT = 0.15;
// Stick gimbals (position derived in js/radioAvatar.js): radius in canvas units as in the front
// view, the stick cap STICK_CAP of it, and the stick length out of the front face towards the
// pilot in body widths (drawing only, not measured). The strip of the front face reaches
// STICK_STRIP_MARGIN below the gimbal circles.
export const STICK_R = 0.085 * BW;
const STICK_CAP = 0.35;
export const STICK_LEN = 0.04;
const STICK_STRIP_MARGIN = 0.03;

// Front outline after the owner-approved mockup (radio-setup/mockup/templates/horus.js), shoulder
// and the visible strip of the stick face in the tilted view as plain bodies; all in units of
// their box. The shoulder box's bottom line is the front edge.
const FRONT_OUTLINE = 'M0.05,0.10 Q0.05,0.02 0.14,0.02 L0.86,0.02 Q0.95,0.02 0.95,0.10 L0.99,0.80 Q1.0,0.98 0.9,0.98 L0.82,0.98 Q0.75,0.98 0.72,0.90 L0.28,0.90 Q0.25,0.98 0.18,0.98 L0.10,0.98 Q0.0,0.98 0.01,0.80 Z';
const TILT_TOP_OUTLINE = 'M0.03,0.30 Q0.03,0 0.12,0 L0.88,0 Q0.97,0 0.97,0.30 L0.99,1 L0.01,1 Z';
const TILT_FRONT_OUTLINE = 'M0.01,0 L0.99,0 L0.985,1 L0.015,1 Z';

export function escapeSvg(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const n = (v) => Math.round(v * 10) / 10;

export function positionSymbols(element) {
    if (element.type === '3pos') return ['↑', '–', '↓'];
    if (element.type === '2pos') return ['↑', '↓'];
    if (element.type === 'momentary') return ['○', '●'];
    return element.positions.map((_, p) => String(p + 1));
}

export function modeLabel(mode) {
    if (mode === ACRO) return ACRO;
    const found = modeById(mode);
    return found ? found.name : `box #${mode}`;
}

function frontBodyHeight(model) {
    return Math.round(BW * model.aspect);
}

// Layout y just below the front elements near the top edge (y <= FRONT_STRIP_MAX_Y): the marks of
// the tilted view lie above it, their names right below it.
export function frontMarkEnd(model) {
    const ys = model.elements.filter((e) => e.place && e.place.face === 'front' && e.place.y <= FRONT_STRIP_MAX_Y).map((e) => e.place.y);
    return ys.length ? Math.min(1, Math.max(...ys) + FRONT_STRIP_MARGIN) : FRONT_STRIP_DEFAULT;
}

// Lowest y of the stick face drawn in the tilted view: below the marks and below the gimbal
// circles of the sticks.
export function frontStripEnd(model) {
    const gimbalR = STICK_R / frontBodyHeight(model);
    const ends = [frontMarkEnd(model)].concat(model.sticks.map((st) => st.y + gimbalR + STICK_STRIP_MARGIN));
    return Math.min(1, Math.max(...ends));
}

// Projection of the tilted shoulder view. project(face, x, y) -> { x, y } in canvas units:
//   top:   y_c = BY + TILT_PAD + (1 - y) * topDepth,  topDepth = BW * TOP_ASPECT * sin(tilt)
//   front: y_c = edgeY + y * frontScale,             frontScale = BW * aspect * cos(tilt)
// edgeY is the front edge where both faces meet.
export function tiltProjection(model, tiltDeg = TILT_DEG) {
    const rad = (tiltDeg * Math.PI) / 180;
    const topDepth = BW * TOP_ASPECT * Math.sin(rad);
    const frontScale = frontBodyHeight(model) * Math.cos(rad);
    const edgeY = BY + TILT_PAD + topDepth + TILT_PAD;
    const stripEnd = frontStripEnd(model);
    const project = (face, x, y) => {
        const px = BX + x * BW;
        if (face === 'top') return { x: px, y: BY + TILT_PAD + (1 - y) * topDepth };
        return { x: px, y: edgeY + y * frontScale };
    };
    return {
        topDepth,
        frontScale,
        edgeY,
        stripEnd,
        stripBottom: edgeY + stripEnd * frontScale,
        labelY: edgeY + frontMarkEnd(model) * frontScale + 8,
        project,
        // A stick: gimbal circle on the front face (an ellipse, flattened by cos), the stick points
        // out of the face towards the pilot, which the camera sees as a shift down by
        // length * sin; the cap is a ball, so it stays round.
        stick(st) {
            const c = project('front', st.x, st.y);
            return {
                cx: c.x, cy: c.y, rx: STICK_R, ry: STICK_R * Math.cos(rad),
                headX: c.x, headY: c.y + STICK_LEN * BW * Math.sin(rad), headR: STICK_R * STICK_CAP,
            };
        },
    };
}

// Front elements drawn as orientation marks in the tilted view (no callout, no live state).
export function tiltGhosts(model) {
    const end = frontMarkEnd(model);
    return model.elements.filter((e) => e.place && e.place.face === 'front' && !e.place.points && e.place.y < end);
}

// Projection frame of one face without the callouts: X/Y (layout -> canvas), body height, tilt.
function faceFrame(model, face) {
    const tilt = face === 'top' ? tiltProjection(model) : null;
    const bodyHeight = tilt ? tilt.topDepth : frontBodyHeight(model);
    const X = (x) => BX + x * BW;
    const Y = tilt ? (y) => tilt.project('top', 0, y).y : (y) => BY + y * bodyHeight;
    return { X, Y, tilt, bodyHeight };
}

// Does the segment cross the box's inside? Liang-Barsky clip; touching an edge counts as free.
function segmentCrossesBox(x1, y1, x2, y2, b) {
    let t0 = 0;
    let t1 = 1;
    const dx = x2 - x1;
    const dy = y2 - y1;
    for (const [p, q] of [[-dx, x1 - b.x0], [dx, b.x1 - x1], [-dy, y1 - b.y0], [dy, b.y1 - y1]]) {
        if (p === 0) {
            if (q <= 0) return false;
            continue;
        }
        const r = q / p;
        if (p < 0) {
            if (r > t1) return false;
            if (r > t0) t0 = r;
        } else {
            if (r < t0) return false;
            if (r < t1) t1 = r;
        }
    }
    return t1 - t0 > 1e-6;
}

// Stacks one column top-down in the given order; returns the number of leader lines that cross
// another glyph (own glyph and own buttons excepted).
function stackColumn(list, side, glyphs) {
    let cur = MARGIN;
    let crossings = 0;
    list.forEach((b) => {
        b.y = Math.max(b.ideal, cur);
        b.x = side === 'left' ? MARGIN : AVATAR_W - MARGIN - CW;
        cur = b.y + b.h + GAP;
        const sx = side === 'left' ? b.x + CW : b.x;
        glyphs.forEach((g) => {
            if (g.name !== b.sw && !g.name.startsWith(`${b.sw}#`) && segmentCrossesBox(sx, b.y + b.h / 2, b.ex, b.ey, g)) crossings++;
        });
    });
    return crossings;
}

// Callout boxes of one face: left and right column, each stacked top-down without overlap, in
// the order of their element's height. Elements on the same height go farther-first (the order so
// far) unless nearer-first lets fewer leader lines cross a glyph (Pocket shoulder: SA/SB and
// SC/SD in one row, the leader of the farther one would run straight through the nearer one).
// The canvas grows to fit the columns. Face 'top' is the tilted shoulder view.
export function avatarGeometry(model, face) {
    const frame = faceFrame(model, face);
    const { X, Y, tilt } = frame;
    const bh = frame.bodyHeight;
    const boxes = [];
    model.elements.forEach((e) => {
        if (e.kind !== 'switch' || !e.place || e.place.face !== face) return;
        const h = HH + e.positions.length * RH + 6;
        const ex = X(e.place.x);
        const ey = Y(e.place.y);
        boxes.push({ sw: e.name, side: e.place.side, h, ex, ey, ideal: ey - h / 2, x: 0, y: 0, w: CW });
    });
    let bottom = BY + bh;
    if (tilt) {
        bottom = Math.max(tilt.stripBottom, tilt.labelY + GHOST_LABEL_H,
            ...model.sticks.map((st) => { const k = tilt.stick(st); return k.headY + k.headR; }));
    }
    const glyphs = frameGlyphBoxes(model, face, frame);
    ['left', 'right'].forEach((side) => {
        const column = boxes.filter((b) => b.side === side);
        const nearer = side === 'left' ? (a, b) => a.ex - b.ex : (a, b) => b.ex - a.ex;
        const farther = (a, b) => a.ideal - b.ideal || a.ex - b.ex;
        const byFarther = column.slice().sort(farther);
        const byNearer = column.slice().sort((a, b) => a.ey - b.ey || nearer(a, b));
        const order = stackColumn(byNearer, side, glyphs) < stackColumn(byFarther, side, glyphs) ? byNearer : byFarther;
        stackColumn(order, side, glyphs);
        order.forEach((b) => { bottom = Math.max(bottom, b.y + b.h); });
    });
    const note = face === 'front' && model.unplaced.length > 0;
    const height = Math.ceil(bottom + MARGIN + (note ? NOTE_H : 0));
    return { width: AVATAR_W, height, bodyHeight: bh, boxes, noteY: note ? height - MARGIN : null, X, Y, tilt };
}

const GHOST_LABEL_H = 18;
const GHOST_R = 12;

// Switch glyphs. The position dots are three times their first size (owner 6.12.: r 2.4 -> 7.2,
// 6-position ring 3 -> 9) and are click targets like the callout rows. A toggle switch or button
// keeps its body and name; the dot column right of the name (owner 1.12.: dots in the direction
// the lever travels, position 0 at the top) reaches over the body's edge, the dots carry an
// outline for that. The bodies did not grow, so the leader lines of neighbouring switches keep
// their way past them. A 6-position element has its dots on a ring around a smaller body that
// holds only the name; the ring keeps the old extent of 30.
export const DOT_R = 7.2;
export const DOT_STEP = 15.4;    // centre distance in the column: 2 * DOT_R + 1 gap
const DOT_X = 10;                // column centre right of the switch centre
const NAME_X = -6;               // name centre left of it
const SWITCH_R = 17;             // body of a 2-/3-position switch
const BUTTON_HALF = 16;          // half side of the rounded square of a momentary button
export const SIX_DOT_R = 9;
export const SIX_RING = 21;      // dot ring radius; neighbours 21 apart (chord of 60 deg), gap 3
const SIX_BODY_R = 12;

// Half extents { rx, ry } of a switch glyph incl. its dots (not the "not verified" ring).
export function switchGlyphHalf(e) {
    if (e.type === '6pos') return { rx: SIX_RING + SIX_DOT_R, ry: SIX_RING + SIX_DOT_R };
    const body = e.type === 'momentary' ? BUTTON_HALF : SWITCH_R;
    const column = ((e.positions.length - 1) / 2) * DOT_STEP + DOT_R;
    return { rx: Math.max(body, DOT_X + DOT_R), ry: Math.max(body, column) };
}

function unverifiedRingR(e) {
    const h = switchGlyphHalf(e);
    return Math.max(h.rx, h.ry) + 4;
}

// Approximate extent of every drawn element of a face (glyph incl. its position markers, without
// text labels), for the collision check: { name, x0, y0, x1, y1 }. Ghosts of the tilted view are
// flattened by cos(tilt) like the face they sit on.
export function glyphBoxes(model, face) {
    return frameGlyphBoxes(model, face, faceFrame(model, face));
}

function frameGlyphBoxes(model, face, g) {
    const out = [];
    const box = (name, cx, cy, rx, ry) => out.push({ name, x0: cx - rx, y0: cy - ry, x1: cx + rx, y1: cy + ry });
    model.elements.forEach((e) => {
        if (!e.place || e.place.face !== face) return;
        if (e.place.points) {
            e.place.points.forEach((pt, p) => box(`${e.name}#${p + 1}`, g.X(pt[0]), g.Y(pt[1]), 10, 10));
            return;
        }
        const px = g.X(e.place.x);
        const py = g.Y(e.place.y);
        const v = e.place.orient === 'v';
        if (e.kind === 'switch') box(e.name, px, py, switchGlyphHalf(e).rx, switchGlyphHalf(e).ry);
        else if (e.kind === 'pot') box(e.name, px, py, 15, 15);
        else if (e.kind === 'slider') {
            const len = (v ? g.bodyHeight : BW) * (e.place.len || 0.1);
            box(e.name, px, py, v ? 9 : len / 2, v ? len / 2 : 9);
        } else if (e.kind === 'trim') box(e.name, px, py, v ? 6 : 17, v ? 17 : 6);
        else box(e.name, px, py, 8, 8);
    });
    if (face === 'front') {
        model.sticks.forEach((st) => box(`stick-${st.side}`, g.X(st.x), g.Y(st.y), STICK_R, STICK_R));
    } else {
        const flat = Math.cos((TILT_DEG * Math.PI) / 180);
        tiltGhosts(model).forEach((e) => {
            const p = g.tilt.project('front', e.place.x, e.place.y);
            box(`front:${e.name}`, p.x, p.y, GHOST_R, Math.max(1, GHOST_R * flat));
            // Name below the marks: about 0.6 em per character, 11 units high, baseline at labelY.
            box(`label:${e.name}`, p.x, g.tilt.labelY - 4, e.name.length * 3.5, 6);
        });
        model.sticks.forEach((st) => {
            const k = g.tilt.stick(st);
            out.push({
                name: `stick-${st.side}`, x0: k.cx - k.rx, x1: k.cx + k.rx,
                y0: Math.min(k.cy - k.ry, k.headY - k.headR), y1: Math.max(k.cy + k.ry, k.headY + k.headR),
            });
        });
    }
    return out;
}

// Centres of the position dots: { x, y, r } per position.
export function dotCentres(e, px, py) {
    const count = e.positions.length;
    if (e.type === '6pos') {
        return e.positions.map((_, p) => {
            const a = ((-150 + p * (300 / (count - 1))) * Math.PI) / 180;
            return { x: px + SIX_RING * Math.cos(a), y: py + SIX_RING * Math.sin(a), r: SIX_DOT_R };
        });
    }
    // Owner (1.12.): the dots lie in the direction the lever travels. Toggle switches and buttons
    // on both faces travel along the face's y axis (shoulder: front/rear, front face: up/down), so
    // the dots form a column right of the name, position 0 ("Up") at the top of the drawing.
    return e.positions.map((_, p) => ({ x: px + DOT_X, y: py + (p - (count - 1) / 2) * DOT_STEP, r: DOT_R }));
}

// A dot is a click target like its callout row: editable unless it is a locked core cell.
function dots(e, px, py, texts) {
    return dotCentres(e, px, py).map((d, p) => {
        const cell = e.positions[p];
        return `<circle class="radio-avatar-dot ${cellClass(cell)}" data-sw="${escapeSvg(e.name)}" data-pos="${p}" cx="${n(d.x)}" cy="${n(d.y)}" r="${d.r}"><title>${escapeSvg(cellTitle(e, cell, texts))}</title></circle>`;
    }).join('');
}

// locked: fixed core (lock icon); editable: click target; fixed: only shown (preset model).
function cellClass(cell) {
    if (cell.locked) return 'locked';
    return cell.editable === false ? 'fixed' : 'editable';
}

function cellTitle(e, cell, texts) {
    const what = cell.modes.length ? cell.modes.map(modeLabel).join(' + ') : texts.free;
    return `${e.name} ${cell.label}: ${what}${cell.locked ? ` (${texts.locked})` : ''}`;
}

function switchGlyph(e, g, texts) {
    const name = escapeSvg(e.name);
    const state = e.used ? 'used' : 'free';
    const px = g.X(e.place.x);
    const py = g.Y(e.place.y);
    let s = `<g class="radio-avatar-el radio-avatar-switch ${state}${e.unverified ? ' unverified' : ''}" data-sw="${name}">`;
    if (e.place.points) {
        e.place.points.forEach((pt, p) => {
            const cell = e.positions[p];
            if (!cell) return;
            const x = g.X(pt[0]);
            const y = g.Y(pt[1]);
            s += `<g class="radio-avatar-btn ${cellClass(cell)}" data-sw="${name}" data-pos="${p}">`;
            s += `<rect x="${n(x - 10)}" y="${n(y - 10)}" width="20" height="20" rx="4"/>`;
            s += `<text x="${n(x)}" y="${n(y + 4)}" text-anchor="middle" font-size="11">${p + 1}</text></g>`;
        });
        s += `<text class="radio-avatar-label" x="${n(px)}" y="${n(g.Y(e.place.y) + 26)}" text-anchor="middle" font-size="11">${name}</text>`;
    } else if (e.type === 'momentary') {
        s += `<rect class="radio-avatar-body-sw" x="${n(px - BUTTON_HALF)}" y="${n(py - BUTTON_HALF)}" width="${2 * BUTTON_HALF}" height="${2 * BUTTON_HALF}" rx="8"/>`;
        s += `<text class="radio-avatar-name" x="${n(px + NAME_X)}" y="${n(py + 4)}" text-anchor="middle" font-size="11">${name}</text>`;
        s += dots(e, px, py, texts);
    } else {
        const six = e.type === '6pos';
        s += `<circle class="radio-avatar-body-sw" cx="${n(px)}" cy="${n(py)}" r="${six ? SIX_BODY_R : SWITCH_R}"/>`;
        s += `<text class="radio-avatar-name" x="${n(six ? px : px + NAME_X)}" y="${n(py + (six ? 3 : 4))}" text-anchor="middle" font-size="${e.name.length > 2 ? 9 : 11}">${name}</text>`;
        s += dots(e, px, py, texts);
    }
    if (e.unverified) {
        const ring = unverifiedRingR(e);
        s += `<circle class="radio-avatar-unverified-ring" cx="${n(px)}" cy="${n(py)}" r="${ring}"/>`;
        s += `<text class="radio-avatar-unverified-mark" x="${n(px + ring)}" y="${n(py - 0.75 * ring)}" font-size="14">?</text>`;
        s += `<title>${escapeSvg(e.verifyNote)}</title>`;
    }
    return `${s}</g>`;
}

function analogGlyph(e, g) {
    const name = escapeSvg(e.name);
    const px = g.X(e.place.x);
    const py = g.Y(e.place.y);
    const label = (x, y, anchor = 'middle') => `<text class="radio-avatar-label" x="${n(x)}" y="${n(y)}" text-anchor="${anchor}" font-size="11">${name}</text>`;
    const left = px < BX + BW / 2;
    let s = `<g class="radio-avatar-el radio-avatar-analog" data-el="${name}">`;
    if (e.kind === 'pot') {
        s += `<circle cx="${n(px)}" cy="${n(py)}" r="15"/><line x1="${n(px)}" y1="${n(py)}" x2="${n(px + 7)}" y2="${n(py - 10)}"/>`;
        s += label(px, py + 29);
    } else if (e.kind === 'slider') {
        const v = e.place.orient === 'v';
        const len = (v ? g.bodyHeight : BW) * (e.place.len || 0.1);
        if (v) {
            s += `<rect x="${n(px - 5)}" y="${n(py - len / 2)}" width="10" height="${n(len)}" rx="5"/><rect class="radio-avatar-knob" x="${n(px - 9)}" y="${n(py - 5)}" width="18" height="10" rx="3"/>`;
            s += label(px + (left ? 14 : -14), py + 4, left ? 'start' : 'end');
        } else {
            s += `<rect x="${n(px - len / 2)}" y="${n(py - 5)}" width="${n(len)}" height="10" rx="5"/><rect class="radio-avatar-knob" x="${n(px - 5)}" y="${n(py - 9)}" width="10" height="18" rx="3"/>`;
            s += label(px, py + 22);
        }
    } else if (e.kind === 'trim') {
        const v = e.place.orient === 'v';
        s += `<rect x="${n(px - (v ? 6 : 17))}" y="${n(py - (v ? 17 : 6))}" width="${v ? 12 : 34}" height="${v ? 34 : 12}" rx="3"/>`;
        s += v ? label(px + (left ? -10 : 10), py + 4, left ? 'end' : 'start') : label(px, py + 22);
    } else {
        s += `<circle cx="${n(px)}" cy="${n(py)}" r="8"/>`;
        s += label(px, py + 22);
    }
    return `${s}</g>`;
}

function lockIcon(x, y) {
    return `<g class="radio-avatar-lock" transform="translate(${n(x)},${n(y)})"><rect x="1" y="6" width="10" height="7" rx="1.5"/><path d="M3,6 V4 a3,3 0 0 1 6,0 V6"/></g>`;
}

function callout(e, b, texts) {
    const name = escapeSvg(e.name);
    const symbols = positionSymbols(e);
    const channels = e.channels && e.channels.length ? e.channels : (e.channel ? [e.channel] : []);
    const head = channels.length ? `${e.name} → ${channels.map((c) => `CH${c}`).join(', ')}` : e.name;
    let s = `<g class="radio-avatar-callout ${e.used ? 'used' : 'free'}${e.unverified ? ' unverified' : ''}" data-sw="${name}">`;
    s += `<rect class="radio-avatar-box" x="${n(b.x)}" y="${n(b.y)}" width="${CW}" height="${b.h}" rx="6"/>`;
    s += `<path class="radio-avatar-head" d="M${n(b.x)},${n(b.y + HH)} V${n(b.y + 6)} Q${n(b.x)},${n(b.y)} ${n(b.x + 6)},${n(b.y)} H${n(b.x + CW - 6)} Q${n(b.x + CW)},${n(b.y)} ${n(b.x + CW)},${n(b.y + 6)} V${n(b.y + HH)} Z"/>`;
    s += `<text class="radio-avatar-head-text" x="${n(b.x + 10)}" y="${n(b.y + 17)}" font-size="13">${escapeSvg(head)}${e.unverified ? ` (${escapeSvg(texts.unverified)})` : ''}</text>`;
    s += `<text class="radio-avatar-live" data-sw="${name}" x="${n(b.x + CW - 10)}" y="${n(b.y + 17)}" text-anchor="end" font-size="11">${e.used ? '' : escapeSvg(texts.notMixed)}</text>`;
    if (e.unverified) s += `<title>${escapeSvg(e.verifyNote)}</title>`;
    e.positions.forEach((cell, p) => {
        const ry = b.y + HH + p * RH;
        s += `<g class="radio-avatar-row ${cellClass(cell)}" data-sw="${name}" data-pos="${p}">`;
        s += `<title>${escapeSvg(cellTitle(e, cell, texts))}</title>`;
        s += `<rect class="radio-avatar-row-bg" x="${n(b.x + 3)}" y="${n(ry + 1)}" width="${CW - 6}" height="${RH - 2}" rx="4"/>`;
        s += `<text class="radio-avatar-symbol" x="${n(b.x + 12)}" y="${n(ry + 15)}" font-size="14">${escapeSvg(symbols[p])}</text>`;
        if (cell.modes.length) {
            const spans = cell.modes.map((m) => `<tspan data-mode="${escapeSvg(String(m))}">${escapeSvg(modeLabel(m))}</tspan>`).join(' + ');
            s += `<text class="radio-avatar-mode" x="${n(b.x + 34)}" y="${n(ry + 15)}" font-size="13">${spans}</text>`;
        } else {
            s += `<text class="radio-avatar-mode radio-avatar-mode-free" x="${n(b.x + 34)}" y="${n(ry + 15)}" font-size="13">${escapeSvg(texts.free)}</text>`;
        }
        if (cell.locked) s += lockIcon(b.x + CW - 22, ry + 3);
        s += '</g>';
    });
    return `${s}</g>`;
}

function outline(cls, path, y, height) {
    return `<g transform="translate(${BX},${n(y)}) scale(${BW},${n(height)})"><path class="${cls}" d="${path}" vector-effect="non-scaling-stroke"/></g>`;
}

// Shoulder body, the visible strip of the stick face below the front edge, a dashed line where
// the drawing of the stick face ends, and its upper elements as flat orientation marks with their
// names (no data-sw: no callout, click or live state; those belong to the front view).
function tiltBody(model, g) {
    const t = g.tilt;
    const flat = Math.cos((TILT_DEG * Math.PI) / 180);
    let s = outline('radio-avatar-outline', TILT_TOP_OUTLINE, BY, t.edgeY - BY);
    s += outline('radio-avatar-outline radio-avatar-outline-front', TILT_FRONT_OUTLINE, t.edgeY, t.stripBottom - t.edgeY);
    s += `<line class="radio-avatar-cut" x1="${n(BX + 0.015 * BW)}" y1="${n(t.stripBottom)}" x2="${n(BX + 0.985 * BW)}" y2="${n(t.stripBottom)}"/>`;
    tiltGhosts(model).forEach((e) => {
        const p = t.project('front', e.place.x, e.place.y);
        const state = e.kind === 'switch' ? (e.used ? 'used' : 'free') : 'analog';
        s += `<g class="radio-avatar-ghost ${state}" data-el="${escapeSvg(e.name)}">`;
        s += `<ellipse cx="${n(p.x)}" cy="${n(p.y)}" rx="${GHOST_R}" ry="${n(Math.max(1, GHOST_R * flat))}"/>`;
        s += `<text x="${n(p.x)}" y="${n(t.labelY)}" text-anchor="middle" font-size="11">${escapeSvg(e.name)}</text></g>`;
    });
    // Sticks: gimbal ellipse, shaft towards the pilot, round cap. Orientation only.
    model.sticks.forEach((st) => {
        const k = t.stick(st);
        s += `<g class="radio-avatar-stick radio-avatar-stick-tilt" data-el="stick-${st.side}">`;
        s += `<ellipse cx="${n(k.cx)}" cy="${n(k.cy)}" rx="${n(k.rx)}" ry="${n(k.ry)}"/>`;
        s += `<line class="radio-avatar-stick-shaft" x1="${n(k.cx)}" y1="${n(k.cy)}" x2="${n(k.headX)}" y2="${n(k.headY)}"/>`;
        s += `<circle class="radio-avatar-stick-cap" cx="${n(k.headX)}" cy="${n(k.headY)}" r="${n(k.headR)}"/></g>`;
    });
    return s;
}

// texts: { title, free, locked, notMixed, unverified } as plain text (escaped here), unplaced(list)
// returns the plain note for the elements whose place is unknown.
export function renderAvatarSvg(model, face, texts) {
    const g = avatarGeometry(model, face);
    const byName = new Map(model.elements.map((e) => [e.name, e]));
    let s = `<svg xmlns="http://www.w3.org/2000/svg" class="radio-avatar-svg" data-face="${face}" data-transmitter="${escapeSvg(model.transmitter)}" viewBox="0 0 ${g.width} ${g.height}" role="img" aria-label="${escapeSvg(`${model.name}: ${texts.title}`)}">`;
    if (face === 'front') {
        s += outline('radio-avatar-outline', FRONT_OUTLINE, BY, g.bodyHeight);
    } else {
        s += tiltBody(model, g);
    }
    if (face === 'front') {
        model.sticks.forEach((st) => {
            const r = STICK_R;
            s += `<g class="radio-avatar-stick"><circle cx="${n(g.X(st.x))}" cy="${n(g.Y(st.y))}" r="${n(r)}"/><circle class="radio-avatar-stick-cap" cx="${n(g.X(st.x))}" cy="${n(g.Y(st.y))}" r="${n(r * 0.35)}"/></g>`;
        });
    }
    g.boxes.forEach((b) => {
        const e = byName.get(b.sw);
        const sx = b.side === 'left' ? b.x + CW : b.x;
        s += `<line class="radio-avatar-leader ${e.used ? 'used' : 'free'}" x1="${n(sx)}" y1="${n(b.y + b.h / 2)}" x2="${n(b.ex)}" y2="${n(b.ey)}"/>`;
    });
    model.elements.forEach((e) => {
        if (!e.place || e.place.face !== face) return;
        s += e.kind === 'switch' ? switchGlyph(e, g, texts) : analogGlyph(e, g);
    });
    g.boxes.forEach((b) => { s += callout(byName.get(b.sw), b, texts); });
    if (g.noteY !== null) {
        s += `<text class="radio-avatar-note" x="${BX}" y="${g.noteY}" font-size="12">${escapeSvg(texts.unplaced(model.unplaced.join(', ')))}</text>`;
    }
    return `${s}</svg>`;
}
