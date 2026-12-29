/**
 * Client report 27 Dec 2026 (one click must send): a send window keeps the same height while its content changes
 * (history and pre-filled recipients loading, a new chip). It is centred on the screen, so a window that grew moved
 * its buttons between the press and the release of the mouse and the click was lost. The content scrolls inside.
 */
export const SEND_WINDOW_CLASS =
  'h-[min(46rem,calc(var(--app-viewport-height)-1.5rem-var(--app-safe-area-top)-var(--app-safe-area-bottom)))]';
