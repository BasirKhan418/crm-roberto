/**
 * M02/B3: thin wrappers used by the record routes (clients, suppliers, catalogue, quotes, invoices).
 */
import { NextResponse } from "next/server";

import { getActiveWorkflow } from "@/db/repository/workflow";
import { createI18nKey } from "@/lib/i18n/messages";
import type { TenantScope } from "@/lib/tenant";
import { isWorkflowEntity, workflowStepCondition, WORKFLOW_STEP_FILTER_PARAM } from "@/lib/workflows/list-filter";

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

/**
 * List conditions from the query: `cf.<key>[.min|.max]` (B3) plus, for workflow entities, the internal step
 * `workflowStep=<key>` (M02/F6, D46). Lists and their exports share this, so both apply the same filters.
 */
export async function customFieldListConditions(params: {
  companyId: string;
  entity: CustomFieldEntity;
  searchParams: URLSearchParams;
}): Promise<{ ok: true; conditions: Record<string, unknown>[] } | Denied> {
  const result = await parseCustomFieldListFilters(params);
  if (!result.ok) return { ok: false, response: NextResponse.json(result.payload, { status: result.status }) };
  const step = await workflowStepListCondition(params);
  if (!step.ok) return step;
  return { ok: true, conditions: step.condition ? [...result.conditions, step.condition] : result.conditions };
}

/** `workflowStep=<key>`: must be a step of the entity's ACTIVE workflow (else 400 on field workflowStep). */
async function workflowStepListCondition(params: {
  companyId: string;
  entity: CustomFieldEntity;
  searchParams: URLSearchParams;
}): Promise<{ ok: true; condition: Record<string, unknown> | null } | Denied> {
  const values = params.searchParams.getAll(WORKFLOW_STEP_FILTER_PARAM);
  if (values.length === 0 || !isWorkflowEntity(params.entity)) return { ok: true, condition: null };
  const def = values.length === 1 ? await getActiveWorkflow(params.companyId, params.entity) : null;
  const condition = def ? workflowStepCondition(def, values[0]) : null;
  if (!condition) {
    const message = createI18nKey("workflow.invalidStepFilter");
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          message,
          errors: [{ field: WORKFLOW_STEP_FILTER_PARAM, message, code: "custom" }],
          fieldErrors: { [WORKFLOW_STEP_FILTER_PARAM]: [message] },
          missingFields: [],
        },
        { status: 400 }
      ),
    };
  }
  return { ok: true, condition };
}

/** Removes a raw `customFields` key from a parsed body and puts the validated value (or nothing) back. */
export function withCustomFields<T extends { customFields?: unknown }>(data: T, value: CustomFieldValues | undefined): T {
  const { customFields: _raw, ...rest } = data;
  void _raw;
  return (value === undefined ? rest : { ...rest, customFields: value }) as T;
}
