'use strict';

import jBox from 'jbox';

// Confirmation dialog of the radio wizard in the Configurator's own modal style (jBox plus the
// modal__* classes of the calibration dialogs), instead of the OS message box. Text goes in via
// jQuery text(), never as HTML. Resolves true only on the confirm button; Cancel, Esc and closing
// resolve false. Options: title, intro, rows ([label, value] pairs, [label, path, 'path'] for a
// wrapping file path), notes (paragraphs),
// warning (paragraph shown in the warning colour), confirmLabel, cancelLabel (leave out for a notice).
export function radioWizardConfirm(options) {
    return new Promise(function (resolve) {
        let confirmed = false;
        const $content = $('<div class="radio-wizard-dialog">');
        $('<h1 class="modal__title">').text(options.title).appendTo($content);
        if (options.intro) {
            $('<p class="modal__text">').text(options.intro).appendTo($content);
        }
        if (options.rows && options.rows.length > 0) {
            const $table = $('<table class="radio-wizard-dialog__rows">').appendTo($content);
            options.rows.forEach(function (row) {
                const $tr = $('<tr>').appendTo($table);
                $('<th>').text(row[0]).appendTo($tr);
                // A third element 'path' lets a long file path wrap instead of widening the dialog.
                $('<td>').text(row[1]).toggleClass('radio-wizard-dialog__path', row[2] === 'path').appendTo($tr);
            });
        }
        (options.notes || []).forEach(function (note) {
            $('<p class="modal__text">').text(note).appendTo($content);
        });
        if (options.warning) {
            $('<p class="modal__text radio-wizard-dialog__warning">').text(options.warning).appendTo($content);
        }
        const $buttons = $('<div class="radio-wizard-dialog__buttons">').appendTo($content);
        // Without cancelLabel the dialog is a notice with a single button.
        const $cancel = options.cancelLabel
            ? $('<a class="modal__button" href="#">').text(options.cancelLabel).appendTo($buttons)
            : $();
        const $confirm = $('<a class="modal__button modal__button--main" href="#">').text(options.confirmLabel).appendTo($buttons);

        const modal = new jBox('Modal', {
            width: 460,
            animation: false,
            closeButton: false,
            closeOnClick: 'overlay',
            closeOnEsc: true,
            content: $content,
            onClose: function () {
                resolve(confirmed);
            },
            onCloseComplete: function () {
                this.destroy();
            },
        });
        $cancel.on('click', function (event) {
            event.preventDefault();
            modal.close();
        });
        $confirm.on('click', function (event) {
            event.preventDefault();
            confirmed = true;
            modal.close();
        });
        modal.open();
    });
}
