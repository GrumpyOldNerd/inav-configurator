'use strict';

// Dragging an element on the avatar of the Modes & Radio Wizard (DOM). In the mode "Edit Physical Switch Positions"
// (js/radioAvatarPositions.js draggable()) an element is grabbed on its symbol, knob or slider and let go where it
// belongs, on the same face or the other one; the tab stores the place and draws the avatar anew, so callout and leader
// follow it. A click opens no dialog in that mode (the tab). The same pointer handling as the editor of a radio of the
// pilot's own (js/radioWizardRadioEditor.js).
//
// createAvatarDrag({ $avatar, model, moved }):
//   $avatar  the .radio-wizard-avatar of the panel
//   model()  the avatar model drawn now (js/radioAvatar.js), null = none
//   moved(name, place)  an element was let go: place { face, x, y } 0..1 (dragPlace())
// Returns { consumeClick() (true once right after a drag: the click it ends in opens nothing), detach() }.

import { dragPlace, draggable } from './radioAvatarPositions.js';

const DRAG_START_PX = 4;
const NS = '.radioWizardAvatarDrag';
// The symbol of a switch, a knob or slider and its click area; not a callout (it stands beside the radio)
const GRAB = '.radio-avatar-switch[data-sw], .radio-avatar-analog[data-el], .radio-avatar-hit[data-sw]';

function svgPoint(svg, clientX, clientY) {
    const point = svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    const p = point.matrixTransform(svg.getScreenCTM().inverse());
    return { face: svg.getAttribute('data-face'), x: p.x, y: p.y };
}

export function createAvatarDrag({ $avatar, model, moved }) {
    let pointer = null;
    let swallow = false;
    $avatar.off(NS);
    $(document).off(NS);

    const faceAt = function (clientX, clientY) {
        const svg = document.elementFromPoint(clientX, clientY)?.closest('svg.radio-avatar-svg');
        return svg && $avatar[0].contains(svg) ? svgPoint(svg, clientX, clientY) : null;
    };

    $avatar.on('pointerdown' + NS, GRAB, function (e) {
        swallow = false;
        const name = $(this).attr('data-sw') || $(this).attr('data-el');
        const svg = this.closest('svg.radio-avatar-svg');
        if (e.button !== 0 || !svg || !draggable(model(), name)) {
            return;
        }
        e.preventDefault();
        pointer = { name: name, from: svgPoint(svg, e.clientX, e.clientY), x: e.clientX, y: e.clientY, moved: false };
    });
    $(document)
        .on('pointermove' + NS, function (e) {
            if (pointer && Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > DRAG_START_PX) {
                pointer.moved = true;
                $avatar.css('cursor', 'grabbing');
            }
        })
        .on('pointerup' + NS, function (e) {
            const done = pointer;
            pointer = null;
            $avatar.css('cursor', '');
            if (!done || !done.moved) {
                return;
            }
            // The click this ends in is no click on the element; cleared after it, whether it comes or not
            swallow = true;
            setTimeout(function () { swallow = false; }, 0);
            const to = faceAt(e.clientX, e.clientY);
            const place = to ? dragPlace(model(), done.name, done.from, to) : null;
            if (place) {
                moved(done.name, place);
            }
        });

    return {
        consumeClick: function () {
            const was = swallow;
            swallow = false;
            return was;
        },
        detach: function () {
            $avatar.off(NS);
            $(document).off(NS);
            pointer = null;
            swallow = false;
        },
    };
}
