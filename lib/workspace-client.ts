/**
 * Browser side of "one account, several companies". The session cookie is shared by all the tabs, so each page names the
 * company it was opened in on every write (checked by lib/workspace-header.ts) and reloads when the company changes.
 */
export const WORKSPACE_HEADER = 'x-workspace-id';
/** Set by the server (lib/session.ts) when it opened another company because the previous one closed its door. */
export const WORKSPACE_MOVED_COOKIE = 'workspace-moved';

const WRAPPED = Symbol.for('roby.workspaceFetchWrapped');
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
let pageCompanyId: string | null = null;

/** The company shown by this page; null = none (sign-in pages): no header is sent. */
export function setPageCompany(companyId: string | null) {
  pageCompanyId = companyId;
  const current = window.fetch as typeof window.fetch & { [WRAPPED]?: boolean };
  if (current[WRAPPED]) return;
  const original = current.bind(window);
  const wrapped = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (!pageCompanyId) return original(input, init);
    const request = input instanceof Request ? input : null;
    const url = new URL(request ? request.url : String(input), window.location.href);
    const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
    if (SAFE_METHODS.has(method) || url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return original(input, init);
    const headers = new Headers(init?.headers ?? request?.headers);
    headers.set(WORKSPACE_HEADER, pageCompanyId);
    return original(input, { ...init, headers });
  }) as typeof window.fetch & { [WRAPPED]?: boolean };
  wrapped[WRAPPED] = true;
  window.fetch = wrapped;
}

/** Name of the company the server moved this person to, once. */
export function takeMovedNotice(): string | null {
  const entry = document.cookie.split('; ').find((item) => item.startsWith(`${WORKSPACE_MOVED_COOKIE}=`));
  if (!entry) return null;
  document.cookie = `${WORKSPACE_MOVED_COOKIE}=; path=/; max-age=0`;
  try {
    return decodeURIComponent(entry.slice(WORKSPACE_MOVED_COOKIE.length + 1)) || null;
  } catch {
    return null;
  }
}
