/**
 * One /api/activity/events connection per page, shared by its listeners (sidebar badges, notifications bell), and none
 * while the tab is in the background: browsers allow 6 HTTP/1.1 connections per origin and every open stream holds one,
 * so two streams per tab froze every request of the second tab.
 */
type ActivityListener = {
  onChange: (event: MessageEvent<string>) => void;
  /** The connection dropped (the browser reconnects by itself). */
  onError?: () => void;
  /** The tab is visible again: events sent while it was hidden were missed. */
  onResume?: () => void;
};

const listeners = new Set<ActivityListener>();
let source: EventSource | null = null;

function open() {
  if (source || listeners.size === 0 || document.visibilityState !== 'visible') return;
  source = new EventSource('/api/activity/events');
  source.addEventListener('activity_changed', (event) => {
    listeners.forEach((listener) => listener.onChange(event as MessageEvent<string>));
  });
  source.onerror = () => listeners.forEach((listener) => listener.onError?.());
}

function close() {
  source?.close();
  source = null;
}

function handleVisibilityChange() {
  if (document.visibilityState !== 'visible') {
    close();
    return;
  }
  open();
  listeners.forEach((listener) => listener.onResume?.());
}

export function subscribeActivityEvents(listener: ActivityListener): () => void {
  if (listeners.size === 0) document.addEventListener('visibilitychange', handleVisibilityChange);
  listeners.add(listener);
  open();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    close();
  };
}
