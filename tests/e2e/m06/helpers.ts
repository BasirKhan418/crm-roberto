/**
 * M06/T5–T6 helpers: API sessions per seeded role, own draft projects of Alpha (removed afterwards), own materials
 * (purchase price 0, M06-D12) and the cleanup of everything a journey created. Never touches the seeded M06 records.
 */
import { expect, type APIRequestContext, type APIResponse, type PlaywrightWorkerArgs } from "@playwright/test";

import { TEST_BASE_URL } from "../../setup/test-env";
import { ADMIN_AUTH_FILE, authFile, type CrmRole } from "../fixtures";

type Playwright = PlaywrightWorkerArgs["playwright"];

/** API session of a seeded Alpha role (cookies from tests/.auth, created by the global setup). */
export function alphaApi(playwright: Playwright, role: CrmRole): Promise<APIRequestContext> {
  return playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: authFile("alpha", role) });
}

/** Super Admin API session (paid options / quotas of a company). */
export function superAdminApi(playwright: Playwright): Promise<APIRequestContext> {
  return playwright.request.newContext({ baseURL: TEST_BASE_URL, storageState: ADMIN_AUTH_FILE });
}

/** `item` of a JSON answer after checking the status (the body is printed when it differs). */
export async function itemOf<T>(response: APIResponse, status: number): Promise<T> {
  const text = await response.text();
  expect(response.status(), text).toBe(status);
  return (JSON.parse(text) as { item: T }).item;
}

/** A draft project of Alpha's first client (draft projects can be deleted directly). */
export async function createDraftProject(api: APIRequestContext, body: { name: string; clientId: string; supervisorId?: string | null; teamUserIds?: string[] }): Promise<string> {
  return (await itemOf<{ _id: string }>(await api.post("/api/projects", { data: body }), 201))._id;
}

/** A material of Alpha with purchase price 0 (M06-D12: specs that consume stock never change Alpha's material costs). */
export async function createMaterial(api: APIRequestContext, body: { name: string; unit: string; defaultSupplierId?: string | null }): Promise<string> {
  return (await itemOf<{ _id: string }>(await api.post("/api/materials", { data: { ...body, purchasePriceExclTax: 0 } }), 201))._id;
}

/** Collects every cleanup step and runs all of them even when one fails; the failures are reported together. */
export class Cleanup {
  private readonly problems: string[] = [];

  async attempt(label: string, run: () => Promise<APIResponse>, accepted: number[]) {
    try {
      const response = await run();
      if (!accepted.includes(response.status())) this.problems.push(`${label}: ${response.status()} ${await response.text()}`);
    } catch (error) {
      this.problems.push(`${label}: ${String(error)}`);
    }
  }

  note(problem: string) {
    this.problems.push(problem);
  }

  assertClean(what: string) {
    expect(this.problems, `cleanup of ${what}`).toEqual([]);
  }
}

/** Deletes the project's live assignments, then the (draft) project itself. */
export async function removeDraftProject(api: APIRequestContext, cleanup: Cleanup, projectId: string) {
  try {
    const list = await api.get(`/api/projects/${projectId}/assignments`);
    if (list.status() === 200) {
      for (const item of ((await list.json()) as { items: Array<{ _id: string }> }).items) {
        await cleanup.attempt(`delete assignment ${item._id}`, () => api.delete(`/api/projects/${projectId}/assignments/${item._id}`), [200, 404]);
      }
    }
  } catch (error) {
    cleanup.note(`list assignments: ${String(error)}`);
  }
  await cleanup.attempt(`delete project ${projectId}`, () => api.delete(`/api/projects/${projectId}`), [200, 404]);
}

/**
 * Ends own purchase orders a failed journey may leave open (so their requirements and materials can be deleted):
 * cancel (draft → sent without receipt), else close-short (sent / partially received). A received order is final.
 */
export async function settlePurchaseOrders(api: APIRequestContext, cleanup: Cleanup, ids: string[]) {
  for (const id of ids) {
    await cleanup.attempt(`cancel PO ${id}`, () => api.post(`/api/purchase-orders/${id}/cancel`, { data: { reason: "T5 cleanup" } }), [200, 404, 409]);
    await cleanup.attempt(`close-short PO ${id}`, () => api.post(`/api/purchase-orders/${id}/close-short`, { data: { reason: "T5 cleanup" } }), [200, 404, 409]);
  }
}

/**
 * Removes own materials: open requirements of the project are deleted first (their reservations are released), then
 * the remaining stock is adjusted to 0 and the material is deleted.
 */
export async function removeMaterials(api: APIRequestContext, cleanup: Cleanup, projectId: string | null, materialIds: string[]) {
  if (projectId) {
    try {
      const list = await api.get(`/api/projects/${projectId}/material-requirements?limit=100`);
      if (list.status() === 200) {
        for (const item of ((await list.json()) as { items: Array<{ _id: string }> }).items) {
          await cleanup.attempt(`delete requirement ${item._id}`, () => api.delete(`/api/projects/${projectId}/material-requirements/${item._id}`), [200, 404]);
        }
      }
    } catch (error) {
      cleanup.note(`list requirements: ${String(error)}`);
    }
  }
  for (const id of materialIds) {
    try {
      const current = await api.get(`/api/materials/${id}`);
      if (current.status() === 200) {
        const onHand = ((await current.json()) as { item: { stockOnHand: number } }).item.stockOnHand;
        if (onHand !== 0) await cleanup.attempt(`zero stock of ${id}`, () => api.post(`/api/materials/${id}/adjust`, { data: { quantity: -onHand, reason: "T5 cleanup" } }), [201]);
      }
    } catch (error) {
      cleanup.note(`read material ${id}: ${String(error)}`);
    }
    await cleanup.attempt(`delete material ${id}`, () => api.delete(`/api/materials/${id}`), [200, 404]);
  }
}

/** Every key of a JSON value, at any depth (money / location keys must be absent from a payload). */
export function allKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const entry of value) allKeys(entry, keys);
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      keys.add(key);
      allKeys(entry, keys);
    }
  }
  return keys;
}
