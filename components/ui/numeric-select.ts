/**
 * Client report 24 Dec 2026 P1-12: reaching a numeric field (click, tap or Tab) selects what it holds, so typing « 5 »
 * always gives 5, never 50 nor 05. Shared by every numeric field of the CRM (components/ui/input.tsx,
 * components/ui/number-input.tsx, components/tenders/respond/fields.tsx).
 */
import type * as React from 'react';

type InputHandlers = Pick<React.ComponentProps<'input'>, 'onFocus' | 'onPointerDown' | 'onMouseUp' | 'onClick'>;

export function isNumericField(type: string | undefined, inputMode: string | undefined): boolean {
  return type === 'number' || ((type === undefined || type === 'text') && (inputMode === 'decimal' || inputMode === 'numeric'));
}

/**
 * Report of 29 Dec 2026: the first field of a window gets the cursor, its content selected, when the window opens. A click
 * on a selected text only drops the selection once the click is over, so « 45 » typed over « 26 » gave 2645. The
 * selection is dropped before that first click instead, which then selects as usual.
 */
function reachedBefore(input: HTMLInputElement): boolean {
  if (document.activeElement !== input) return true;
  // Null for type="number". A field already clicked, or typed in, keeps its cursor where it is put.
  if (input.dataset.clicked || input.selectionStart !== 0 || input.selectionEnd !== input.value.length || !input.value) return false;
  input.setSelectionRange(0, 0);
  return true;
}

/** The caller's handlers with the selection added. The first click selects; a second click places the cursor. */
export function selectOnReach(handlers: InputHandlers): Required<InputHandlers> {
  return {
    onPointerDown: (event) => {
      if (reachedBefore(event.currentTarget)) event.currentTarget.dataset.reached = 'click';
      handlers.onPointerDown?.(event);
    },
    onFocus: (event) => {
      delete event.currentTarget.dataset.clicked;
      event.currentTarget.select();
      handlers.onFocus?.(event);
    },
    onMouseUp: (event) => {
      // Safari and iPhone put the cursor back after the click, which gave « 3045 »: not on the click that reaches the field.
      if (event.currentTarget.dataset.reached) event.preventDefault();
      handlers.onMouseUp?.(event);
    },
    onClick: (event) => {
      // The browser places the cursor when the button is released: select again after the click that gave the focus.
      if (event.currentTarget.dataset.reached) {
        delete event.currentTarget.dataset.reached;
        event.currentTarget.select();
      }
      event.currentTarget.dataset.clicked = 'true';
      handlers.onClick?.(event);
    },
  };
}
