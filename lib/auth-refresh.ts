export const AUTH_REFRESH_EVENT = 'auth:refresh';
export const AUTH_REFRESH_STORAGE_KEY = 'crm.auth.refresh';

/** After a company switch: the other tabs reload; this one is about to leave the page by itself. */
export function announceWorkspaceSwitch() {
  try {
    window.localStorage.setItem(AUTH_REFRESH_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage write failures (the other tabs still refresh on focus).
  }
}

export function broadcastAuthRefresh() {
  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(new Event(AUTH_REFRESH_EVENT));

  try {
    window.localStorage.setItem(AUTH_REFRESH_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore storage write failures.
  }
}