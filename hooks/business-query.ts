'use client';

import { resolveTranslatedText, translate, type TranslationLocale } from '@/lib/i18n/messages';

/**
 * M03/F1: shared helpers of the Business Center SWR hooks (keys = URL with sorted query params, so identical
 * filters share one cache entry). Mutations go through sendBusinessRequest and then mutate() the key.
 */
export type QueryValue = string | number | boolean | null | undefined | ReadonlyArray<string>;

export function buildKey(path: string, params: Record<string, QueryValue> = {}): string {
  const search = new URLSearchParams();
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length > 0) search.set(key, value.join(','));
    } else {
      search.set(key, String(value));
    }
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/** A failure keeps the whole JSON body in `payload` (extra details such as the existing record of a 409). */
export type BusinessRequestResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; message: string; errors?: Array<{ field: string; message: string }>; payload?: Record<string, unknown> };

/** JSON request; never throws for HTTP errors (the caller shows the translated message). */
export async function sendBusinessRequest<T = Record<string, unknown>>(url: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown): Promise<BusinessRequestResult<T>> {
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as T & { message?: string; errors?: Array<{ field: string; message: string }> };
    if (!response.ok) return { ok: false, status: response.status, message: payload.message ?? `HTTP ${response.status}`, errors: payload.errors, payload: payload as Record<string, unknown> };
    return { ok: true, status: response.status, data: payload };
  } catch {
    return { ok: false, status: 0, message: 'common.genericErrorRefresh' };
  }
}

/** Multipart request (file uploads); same result shape as sendBusinessRequest. */
export async function sendFormRequest<T = Record<string, unknown>>(url: string, form: FormData, method: 'POST' | 'PUT' = 'POST'): Promise<BusinessRequestResult<T>> {
  try {
    const response = await fetch(url, { method, body: form });
    const payload = (await response.json().catch(() => ({}))) as T & { message?: string; errors?: Array<{ field: string; message: string }> };
    if (!response.ok) return { ok: false, status: response.status, message: payload.message ?? `HTTP ${response.status}`, errors: payload.errors, payload: payload as Record<string, unknown> };
    return { ok: true, status: response.status, data: payload };
  } catch {
    return { ok: false, status: 0, message: 'common.genericErrorRefresh' };
  }
}

const BARE_KEY = /^[a-zA-Z][a-zA-Z0-9]*(\.[a-zA-Z0-9_]+)+$/;

/**
 * M03/F2: text of an API message. Server messages are "__i18n__:"-prefixed keys; Zod field messages are bare
 * keys ("projects.validation.nameRequired"); anything else is shown as is.
 */
export function apiMessageText(locale: TranslationLocale, message: string | null | undefined, fallbackKey = 'common.genericErrorRefresh'): string {
  if (!message) return translate(locale, fallbackKey);
  if (BARE_KEY.test(message)) return translate(locale, message);
  return resolveTranslatedText(locale, message, translate(locale, fallbackKey));
}

/** Field errors of a 400 (buildValidationError shape) keyed by path, translated; first message per field. */
export function apiFieldErrors(locale: TranslationLocale, errors: Array<{ field: string; message: string }> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const error of errors ?? []) {
    if (!out[error.field]) out[error.field] = apiMessageText(locale, error.message);
  }
  return out;
}

/**
 * M03/F3: sets (or removes) one query param of the current URL with history.replaceState. Next.js keeps
 * useSearchParams in sync with native history calls, and no server round trip is needed (router.replace on a
 * static page with only a query change did not navigate).
 */
export function replaceQueryParam(name: string, value: string | null) {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  // A null state: Next.js only syncs useSearchParams for history calls that do not carry its internal state.
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}
