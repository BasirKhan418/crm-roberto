'use client';

import useSWR from 'swr';

import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type {
  LocalizedName,
  WorkflowActionType,
  WorkflowEntity,
  WorkflowStepColor,
} from '@/lib/workflows/constants';

/** A workflow as returned by GET /api/workflows (lean document serialised to JSON). */
export type WorkflowStepItem = {
  key: string;
  label: LocalizedName;
  color: WorkflowStepColor;
  order: number;
  isInitial: boolean;
  isFinal: boolean;
};

export type WorkflowTransitionItem = { from: string; to: string; allowedRoles: string[]; requireComment: boolean };

export type WorkflowAutomationItem = {
  trigger: { onEnterStep: string };
  action: {
    type: WorkflowActionType;
    userIds: string[];
    roles: string[];
    taskTitle?: { en?: string | null; fr?: string | null } | null;
    taskAssigneeId?: string | null;
    taskDueInDays?: number | null;
  };
  isActive: boolean;
};

export type WorkflowItem = {
  _id: string;
  entity: WorkflowEntity;
  name: LocalizedName;
  isActive: boolean;
  steps: WorkflowStepItem[];
  transitions: WorkflowTransitionItem[];
  automations: WorkflowAutomationItem[];
  updatedAt?: string;
};

type ListResponse = { success: boolean; items?: WorkflowItem[] };

export function workflowsKey(entity: WorkflowEntity | null, activeOnly = false): string | null {
  if (!entity) return null;
  return activeOnly ? `/api/workflows?entity=${entity}&activeOnly=true` : `/api/workflows?entity=${entity}`;
}

/** M02/F6: every workflow of one entity (settings page). */
export function useWorkflows(entity: WorkflowEntity | null) {
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(workflowsKey(entity), fetchJson, { revalidateOnFocus: false });
  return { workflows: data?.items ?? [], isLoading, error: error as ApiError | undefined, mutate };
}

/**
 * M02/F6: the entity's ACTIVE workflow, or null. Readable with the entity's view permission. A refusal
 * (feature off, no permission) also yields null: records then use their standard statuses only.
 */
export function useActiveWorkflow(entity: WorkflowEntity | null, enabled = true) {
  const { data, isLoading, mutate } = useSWR<ListResponse>(enabled ? workflowsKey(entity, true) : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return { workflow: data?.items?.[0] ?? null, isLoading, mutate };
}

export type WorkflowHistoryItem = {
  from: string | null;
  to: string;
  at: string | null;
  comment: string | null;
  by: { _id: string; name: string } | null;
};

type HistoryResponse = { success: boolean; workflowStep: string | null; items: WorkflowHistoryItem[] };

export function workflowHistoryKey(entity: WorkflowEntity, recordId: string | null | undefined): string | null {
  return recordId ? `/api/workflows/history?entity=${entity}&recordId=${recordId}` : null;
}

/** M02/F6: a record's step history with user names (GET /api/workflows/history). */
export function useWorkflowHistory(entity: WorkflowEntity, recordId: string | null | undefined, enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<HistoryResponse>(enabled ? workflowHistoryKey(entity, recordId) : null, fetchJson, {
    revalidateOnFocus: false,
  });
  return { history: data?.items ?? [], workflowStep: data?.workflowStep ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

export type WorkflowApiIssue = { field?: string; message: string };

/** JSON request to a workflow route; returns the payload, the field issues and the message. */
export async function sendWorkflowRequest<T = unknown>(
  url: string,
  method: 'POST' | 'PATCH',
  body?: unknown
): Promise<{ ok: boolean; status: number; data: T | null; issues: WorkflowApiIssue[]; message: string }> {
  const response = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as T & {
    message?: string;
    errors?: Array<{ field: string; message: string }>;
  };
  return {
    ok: response.ok,
    status: response.status,
    data: response.ok ? payload : null,
    issues: (payload.errors ?? []).map((issue) => ({ field: issue.field, message: issue.message })),
    message: payload.message ?? '',
  };
}
