'use client';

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

export type BusinessRequestResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; message: string; errors?: Array<{ field: string; message: string }> };

/** JSON request; never throws for HTTP errors (the caller shows the translated message). */
export async function sendBusinessRequest<T = Record<string, unknown>>(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<BusinessRequestResult<T>> {
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => ({}))) as T & { message?: string; errors?: Array<{ field: string; message: string }> };
    if (!response.ok) return { ok: false, status: response.status, message: payload.message ?? `HTTP ${response.status}`, errors: payload.errors };
    return { ok: true, status: response.status, data: payload };
  } catch {
    return { ok: false, status: 0, message: 'common.genericErrorRefresh' };
  }
}
