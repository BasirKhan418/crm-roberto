/**
 * M02: shared helpers for the API contract specs (01-TESTING-STRATEGY §4.3).
 * Contract specs mutate Alpha only; Beta is reserved for the feature-flag spec (m02-feature-flags.spec.ts)
 * so parallel spec files never see each other's flag changes.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";
import { z } from "zod";

import type { SeedCompany, SeedIds } from "../../scripts/seed-test";
import { adminCookieFor, cookieFor } from "../setup/auth";

export const seed = JSON.parse(readFileSync(path.join(process.cwd(), "tests", ".seed-ids.json"), "utf8")) as SeedIds;
export const alpha = seed.companies.alpha;
export const beta = seed.companies.beta;
export const gamma = seed.companies.gamma;
export const UNKNOWN_ID = "64b0000000000000000000ff";

export type Role = keyof SeedCompany["users"];

export function as(company: SeedCompany, role: Role = "administrator"): Record<string, string> {
  const user = company.users[role];
  if (!user) throw new Error(`No ${role} in ${company.key}`);
  return { cookie: cookieFor({ id: user.id, name: user.name, email: user.email, role: user.role, companyId: company.id }) };
}

export const superAdmin = () => ({ cookie: adminCookieFor({ id: seed.admin.id, name: "Roby Super Admin", email: seed.admin.email }) });

export async function send(
  api: APIRequestContext,
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  headers: Record<string, string> = {},
  data?: unknown
): Promise<APIResponse> {
  return api.fetch(url, { method, headers, data: method === "GET" ? undefined : (data ?? {}), maxRedirects: 0, failOnStatusCode: false });
}

/** buildValidationError() shape (utils/api/validation.ts). */
export const validationErrorSchema = z.object({
  success: z.literal(false),
  message: z.string(),
  errors: z.array(z.object({ field: z.string(), message: z.string(), code: z.string() })),
  fieldErrors: z.record(z.string(), z.array(z.string())),
  missingFields: z.array(z.string()),
});

export async function expectValidationError(response: APIResponse, field: string) {
  expect(response.status()).toBe(400);
  const body = validationErrorSchema.parse(await response.json());
  expect(body.errors.map((error) => error.field)).toContain(field);
  return body;
}

export async function expectStatus(response: APIResponse, status: number, message?: string) {
  const text = await response.text();
  expect(response.status(), text).toBe(status);
  if (message) expect(JSON.parse(text).message).toBe(message);
}

/** Feature flags of a company through the Super Admin API (the only legitimate way to toggle them). */
export async function setFeatureFlags(api: APIRequestContext, company: SeedCompany, flags: Record<string, boolean>) {
  const detail = await send(api, "GET", `/api/admin/companies/${company.id}`, superAdmin());
  expect(detail.status()).toBe(200);
  const current = (await detail.json()).data.company.featureFlags as Record<string, boolean>;
  const response = await send(api, "PATCH", `/api/admin/companies/${company.id}`, superAdmin(), { featureFlags: { ...current, ...flags } });
  expect(response.status(), await response.text()).toBe(200);
}
