/**
 * Client report 24 Dec 2026 P1-12: reaching a numeric field (click, tap or Tab) selects what it holds, so typing « 5 »
 * always gives 5, never 50 nor 05. Shared by every numeric field of the CRM (components/ui/input.tsx,
 * components/ui/number-input.tsx, components/tenders/respond/fields.tsx).
 */
import type * as React from 'react';

type InputHandlers = Pick<React.ComponentProps<'input'>, 'onFocus' | 'onPointerDown' | 'onClick'>;

export function isNumericField(type: string | undefined, inputMode: string | undefined): boolean {
  return type === 'number' || ((type === undefined || type === 'text') && (inputMode === 'decimal' || inputMode === 'numeric'));
}

/** The caller's handlers with the selection added. The first click selects; a second click places the cursor. */
export function selectOnReach(handlers: InputHandlers): Required<InputHandlers> {
  return {
    onPointerDown: (event) => {
      if (document.activeElement !== event.currentTarget) event.currentTarget.dataset.reached = 'click';
      handlers.onPointerDown?.(event);
    },
    onFocus: (event) => {
      event.currentTarget.select();
      handlers.onFocus?.(event);
    },
    onClick: (event) => {
      // The browser places the cursor when the button is released: select again after the click that gave the focus.
      if (event.currentTarget.dataset.reached) {
        delete event.currentTarget.dataset.reached;
        event.currentTarget.select();
      }
      handlers.onClick?.(event);
    },
  };
}
