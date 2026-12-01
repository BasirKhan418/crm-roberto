/**
 * M02/B3: thin wrappers used by the record routes (clients, suppliers, catalogue, quotes, invoices).
 */
import { NextResponse } from "next/server";

import type { TenantScope } from "@/lib/tenant";

import type { CustomFieldEntity, CustomFieldValues } from "./constants";
import type { CustomFieldDefinitionRecord } from "@/db/repository/custom-field";
import { loadRecordCustomFields, parseCustomFieldListFilters, validateRecordCustomFields } from "./server";

type Denied = { ok: false; response: NextResponse };

/** Create: always validates (required fields must be present even when the body has no customFields). */
export async function customFieldsForCreate(params: {
  companyId: string;
  entity: CustomFieldEntity;
  input: unknown;
}): Promise<{ ok: true; value: CustomFieldValues } | Denied> {
  const result = await validateRecordCustomFields({ companyId: params.companyId, entity: params.entity, input: params.input });
  if (!result.ok) return { ok: false, response: NextResponse.json(result.payload, { status: result.status }) };
  return { ok: true, value: result.value };
}

/**
 * Update: only when the body sends customFields. `value` undefined = leave the stored values untouched
 * (also when the record is not visible: the repository then answers 404 as before).
 */
export async function customFieldsForUpdate(params: {
  companyId: string;
  entity: CustomFieldEntity;
  scope: TenantScope;
  id: string;
  input: unknown;
}): Promise<{ ok: true; value?: CustomFieldValues; changedKeys: string[]; definitions: CustomFieldDefinitionRecord[] } | Denied> {
  if (params.input === undefined) return { ok: true, changedKeys: [], definitions: [] };
  const existing = await loadRecordCustomFields({ entity: params.entity, scope: params.scope, id: params.id });
  if (existing === null) return { ok: true, changedKeys: [], definitions: [] };
  const result = await validateRecordCustomFields({ companyId: params.companyId, entity: params.entity, input: params.input, existing });
  if (!result.ok) return { ok: false, response: NextResponse.json(result.payload, { status: result.status }) };
  return { ok: true, value: result.value, changedKeys: result.changedKeys, definitions: result.definitions };
}

export async function customFieldListConditions(params: {
  companyId: string;
  entity: CustomFieldEntity;
  searchParams: URLSearchParams;
}): Promise<{ ok: true; conditions: Record<string, unknown>[] } | Denied> {
  const result = await parseCustomFieldListFilters(params);
  if (!result.ok) return { ok: false, response: NextResponse.json(result.payload, { status: result.status }) };
  return { ok: true, conditions: result.conditions };
}

/** Removes a raw `customFields` key from a parsed body and puts the validated value (or nothing) back. */
export function withCustomFields<T extends { customFields?: unknown }>(data: T, value: CustomFieldValues | undefined): T {
  const { customFields: _raw, ...rest } = data;
  void _raw;
  return (value === undefined ? rest : { ...rest, customFields: value }) as T;
}
