/**
 * M02/B3: server-side custom field handling for record routes.
 *  - validateRecordCustomFields: validates body.customFields against the company's ACTIVE definitions,
 *    merges with the record's existing values (values of archived / unknown definitions are kept),
 *    and returns the clean object or a buildValidationError-shaped 400 payload (paths customFields.<key>).
 *  - parseCustomFieldListFilters: cf.<key>=… / cf.<key>.min / cf.<key>.max query params → Mongo conditions,
 *    built ONLY from this company's filterable definitions (anything else → 400).
 */
import { cache } from "react";
import { z } from "zod";

import { listDefinitions, type CustomFieldDefinitionRecord } from "@/db/repository/custom-field";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { buildValidationError } from "@/utils/api/validation";

import { CUSTOM_FIELD_KEY_PATTERN, type CustomFieldEntity, type CustomFieldValues } from "./constants";
import { recordModelFor } from "./entity-models";
import { buildCustomFieldFilter, buildValueSchema, type CustomFieldFilterInput } from "./values";

/** Definitions loaded once per server request (React cache); outside a request it calls through. */
const loadDefinitionsForRequest = cache(async (companyId: string, entity: CustomFieldEntity, includeArchived: boolean) =>
  listDefinitions({ companyId, entity, includeArchived })
);

export function loadActiveDefinitions(companyId: string, entity: CustomFieldEntity): Promise<CustomFieldDefinitionRecord[]> {
  return loadDefinitionsForRequest(String(companyId), entity, false);
}

export function loadAllDefinitions(companyId: string, entity: CustomFieldEntity): Promise<CustomFieldDefinitionRecord[]> {
  return loadDefinitionsForRequest(String(companyId), entity, true);
}

export type ValidationPayload = ReturnType<typeof buildValidationError>;

/** Collapses nested issue paths (customFields.surface.unit) to the field (customFields.surface) for the forms. */
function fieldLevelPaths(payload: ValidationPayload): ValidationPayload {
  const collapse = (field: string) => field.split(".").slice(0, 2).join(".");
  const errors = payload.errors.map((error) => ({ ...error, field: collapse(error.field) }));
  const fieldErrors: Record<string, string[]> = {};
  for (const error of errors) (fieldErrors[error.field] ??= []).push(error.message);
  return { ...payload, errors, fieldErrors, missingFields: [...new Set(payload.missingFields.map(collapse))] };
}

export type RecordCustomFieldsResult =
  | { ok: true; value: CustomFieldValues; changedKeys: string[]; definitions: CustomFieldDefinitionRecord[] }
  | { ok: false; status: 400; payload: ValidationPayload };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * `input` = body.customFields (undefined on create means {}); `existing` = the record's stored values (update).
 * Unknown keys in `input` are stripped. Only active definitions are validated; existing values of other keys stay.
 */
export async function validateRecordCustomFields(params: {
  companyId: string;
  entity: CustomFieldEntity;
  input: unknown;
  existing?: CustomFieldValues | null;
}): Promise<RecordCustomFieldsResult> {
  const definitions = await loadActiveDefinitions(params.companyId, params.entity);
  const existing: CustomFieldValues = isPlainObject(params.existing) ? (params.existing as CustomFieldValues) : {};
  const input = params.input === undefined || params.input === null ? {} : params.input;

  const wrapper = z.object({ customFields: z.record(z.string(), z.unknown(), { message: "customFields.invalid" }) });
  const shape = wrapper.safeParse({ customFields: input });
  if (!shape.success) return { ok: false, status: 400, payload: buildValidationError(shape.error) };

  const activeKeys = new Set(definitions.map((def) => def.key));
  const activeExisting = Object.fromEntries(Object.entries(existing).filter(([key]) => activeKeys.has(key)));
  const candidate = { ...activeExisting, ...shape.data.customFields };

  const schema = z.object({ customFields: buildValueSchema(definitions, existing) });
  const parsed = schema.safeParse({ customFields: candidate });
  if (!parsed.success) return { ok: false, status: 400, payload: fieldLevelPaths(buildValidationError(parsed.error)) };

  const clean = parsed.data.customFields as CustomFieldValues;
  const merged: CustomFieldValues = { ...existing };
  for (const key of activeKeys) {
    if (key in clean && clean[key] !== undefined) merged[key] = clean[key];
  }
  const changedKeys = [...activeKeys].filter((key) => key in clean && !sameValue(existing[key], clean[key]));

  return { ok: true, value: merged, changedKeys, definitions };
}

export type ListFiltersResult =
  | { ok: true; conditions: Record<string, unknown>[] }
  | { ok: false; status: 400; payload: { success: false; message: string; errors: Array<{ field: string; message: string; code: string }> } };

/** Groups cf.* query params by key: cf.k → eq, cf.k.min → min, cf.k.max → max. */
export function collectCustomFieldParams(searchParams: URLSearchParams): Map<string, CustomFieldFilterInput> | null {
  const byKey = new Map<string, CustomFieldFilterInput>();
  for (const [name, value] of searchParams.entries()) {
    if (!name.startsWith("cf.")) continue;
    const rest = name.slice(3);
    const match = /^([a-z][a-z0-9_]{1,39})(?:\.(min|max))?$/.exec(rest);
    if (!match || !CUSTOM_FIELD_KEY_PATTERN.test(match[1])) return null;
    const entry = byKey.get(match[1]) ?? {};
    entry[(match[2] as "min" | "max" | undefined) ?? "eq"] = value;
    byKey.set(match[1], entry);
  }
  return byKey;
}

function filterError(field: string, message: string): ListFiltersResult {
  return { ok: false, status: 400, payload: { success: false, message, errors: [{ field, message, code: "custom" }] } };
}

export async function parseCustomFieldListFilters(params: {
  companyId: string;
  entity: CustomFieldEntity;
  searchParams: URLSearchParams;
}): Promise<ListFiltersResult> {
  const byKey = collectCustomFieldParams(params.searchParams);
  if (!byKey) return filterError("cf", "customFields.invalidFilter");
  if (byKey.size === 0) return { ok: true, conditions: [] };

  const definitions = await loadActiveDefinitions(params.companyId, params.entity);
  const conditions: Record<string, unknown>[] = [];
  for (const [key, input] of byKey) {
    const def = definitions.find((item) => item.key === key);
    if (!def || !def.filterable) return filterError(`cf.${key}`, "customFields.notFilterable");
    const result = buildCustomFieldFilter(def, input);
    if (!result.ok) return filterError(`cf.${key}`, result.message);
    conditions.push(result.condition);
  }
  return { ok: true, conditions };
}

const OWNER_FIELD: Record<CustomFieldEntity, string> = {
  client: "user",
  supplier: "user",
  catalogue: "user",
  quote: "user",
  invoice: "userId",
  project: "createdBy",
  task: "createdBy",
  vehicle: "createdBy",
};

/** The record's stored custom values (company-scoped), or null when the record is not visible. */
export async function loadRecordCustomFields(params: {
  entity: CustomFieldEntity;
  scope: TenantScope;
  id: string;
}): Promise<CustomFieldValues | null> {
  const model = recordModelFor(params.entity);
  if (!model || !/^[a-f0-9]{24}$/i.test(params.id)) return null;
  const record = await model
    .findOne(scopedFilter(params.scope, OWNER_FIELD[params.entity], { _id: params.id }))
    .select("customFields")
    .lean<{ customFields?: CustomFieldValues | null } | null>();
  if (!record) return null;
  return record.customFields ?? {};
}
