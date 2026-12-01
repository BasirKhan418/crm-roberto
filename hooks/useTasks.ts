'use client';

import useSWR, { useSWRConfig } from 'swr';

import { buildKey, type QueryValue } from '@/hooks/business-query';
import { fetchJson, type ApiError } from '@/hooks/useCustomFields';
import type { TaskPriority, TaskStatus } from '@/lib/tasks/constants';

export type TaskListItem = {
  _id: string;
  title: string;
  description?: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate?: string | null;
  assigneeId?: string | null;
  assignee?: { _id: string; name: string } | null;
  creator?: { _id: string; name: string } | null;
  projectId?: string | null;
  project?: { _id: string; number: string; name: string } | null;
  relatedType?: string | null;
  relatedId?: string | null;
  checklist?: Array<{ _id?: string; label: string; done: boolean }>;
  overdue: boolean;
  updatedAt?: string;
  [key: string]: unknown;
};

type ListResponse = { success: boolean; items: TaskListItem[]; pagination: { page: number; limit: number; total: number; totalPages: number } };

/** M03/F1: GET /api/tasks (assigneeId=me|none|id, status csv, priority csv, projectId, dueBefore/dueAfter, overdue, search, sortBy). */
export function tasksKey(params: Record<string, QueryValue> = {}) {
  return buildKey('/api/tasks', params);
}

export function useTasks(params: Record<string, QueryValue> = {}, enabled = true) {
  const key = enabled ? tasksKey(params) : null;
  const { data, error, isLoading, mutate } = useSWR<ListResponse>(key, fetchJson, { revalidateOnFocus: false, keepPreviousData: true });
  return { tasks: data?.items ?? [], pagination: data?.pagination ?? null, isLoading, error: error as ApiError | undefined, mutate, key };
}

/** GET /api/tasks/[id] (detail with comments, delegation, related record, user names). */
export function useTask(id: string | null) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: TaskListItem & Record<string, unknown> }>(id ? `/api/tasks/${id}` : null, fetchJson, { revalidateOnFocus: false });
  return { task: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** GET /api/tasks/supervision?from&to (tasks:manage). */
export function useTaskSupervision(params: { from?: string; to?: string }, enabled = true) {
  const { data, error, isLoading, mutate } = useSWR<{ success: boolean; item: Record<string, unknown> }>(enabled ? buildKey('/api/tasks/supervision', params) : null, fetchJson, { revalidateOnFocus: false });
  return { supervision: data?.item ?? null, isLoading, error: error as ApiError | undefined, mutate };
}

/** M03-D55: GET /api/tasks/assignees: people a task can be assigned/delegated to (tasks:view). */
export function useTaskAssignees(enabled = true) {
  const { data } = useSWR<{ success: boolean; items: Array<{ _id: string; name: string }> }>(enabled ? '/api/tasks/assignees' : null, fetchJson, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return data?.items ?? null;
}

/** M03/F3: revalidates every cached task list / detail / supervision (after a change in the detail panel). */
export function useRefreshTasks() {
  const { mutate } = useSWRConfig();
  return () => mutate((key) => typeof key === 'string' && key.startsWith('/api/tasks'));
}
