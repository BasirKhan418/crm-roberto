"use client";

import useSWR, { useSWRConfig } from "swr";

import { sendBusinessRequest } from "@/hooks/business-query";
import { ApiError, fetchJson } from "@/hooks/useCustomFields";
import type {
  DailyReportStatus,
  DailyReportWeather,
} from "@/lib/daily-reports/constants";
import { hasRecentPendingPhoto, type MediaItem } from "@/lib/media/ui-gallery";
import type { UpsertDailyReportBody } from "@/validators/daily-report.schema";

/**
 * Site journal (daily site reports) of a project (app/api/projects/[id]/daily-reports/**):
 *  - useDailyReports: GET …/daily-reports?month=YYYY-MM (newest day first);
 *  - useDailyReport: GET …/daily-reports/[day] (null when the day has no report);
 *  - saveDailyReport (PUT, upsert by day), validate / unlock (POST), delete (DELETE); then refreshDailyReports().
 */
type Person = { _id: string; name: string } | null;

export type DailyReportItem = {
  _id: string;
  projectId: string;
  date: string;
  weather: {
    condition: DailyReportWeather | null;
    temperatureMin: number | null;
    temperatureMax: number | null;
  };
  weatherStoppage: { stopped: boolean; hours: number | null };
  staff: Array<{ userId: string; name: string }>;
  subcontractors: Array<{ name: string; headcount: number }>;
  staffCount: { company: number; subcontractors: number; total: number };
  workDone: string | null;
  workItems: Array<{ _id: string; number: string | null; description: string; unit?: string | null }>;
  /** Client spec 21 Dec 2026 §3.2. */
  progressLines?: Array<{ workItemId: string; quantity: number | null; completed: boolean }>;
  problems: string | null;
  deliveries: string | null;
  visitors: string | null;
  hasProblems: boolean;
  mediaIds: string[];
  /** Client report 18 Dec 2026 I13: photos of that day removed from the report. */
  excludedMediaIds?: string[];
  /** Client report 17 Dec 2026 I13/R27: linked media + the project's photos of that day. */
  photoCount: number;
  status: DailyReportStatus;
  author: Person;
  updatedBy: Person;
  validatedAt: string | null;
  validatedBy: Person;
  unlockedAt: string | null;
  unlockedBy: Person;
  createdAt: string | null;
  updatedAt: string | null;
  can: { edit: boolean; validate: boolean; unlock: boolean; delete: boolean };
};

export type DailyReportDetailItem = DailyReportItem & { photos: MediaItem[] };

const base = (projectId: string) => `/api/projects/${projectId}/daily-reports`;
export const dailyReportsKey = (projectId: string | null, month: string) =>
  projectId ? `${base(projectId)}?month=${month}` : null;
export const dailyReportKey = (projectId: string | null, day: string | null) =>
  projectId && day ? `${base(projectId)}/${day}` : null;
export const dailyReportPdfUrl = (projectId: string, day: string) =>
  `${base(projectId)}/${day}/pdf`;
export const dailyReportRangePdfUrl = (
  projectId: string,
  from: string,
  to: string,
) => `${base(projectId)}/pdf?from=${from}&to=${to}`;

export function useDailyReports(projectId: string | null, month: string) {
  const { data, error, isLoading, mutate } = useSWR<{
    success: boolean;
    items: DailyReportItem[];
  }>(dailyReportsKey(projectId, month), fetchJson, {
    revalidateOnFocus: false,
    keepPreviousData: true,
  });
  return {
    items: data?.items ?? null,
    isLoading,
    error: error as ApiError | undefined,
    mutate,
  };
}

/** A day without a report answers 404: the hook returns null (not an error). */
async function fetchDay(url: string): Promise<DailyReportDetailItem | null> {
  try {
    const payload = await fetchJson<{ item: DailyReportDetailItem }>(url);
    return payload.item;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/** Poll interval of a day whose photos are still being processed. */
export const DAILY_REPORT_PENDING_POLL_MS = 5000;

export function useDailyReport(projectId: string | null, day: string | null) {
  const { data, error, isLoading, mutate } =
    useSWR<DailyReportDetailItem | null>(
      dailyReportKey(projectId, day),
      fetchDay,
      {
        revalidateOnFocus: false,
        // Client report 18 Dec 2026 I13: while a photo of the report is still being processed, the day is re-read so
        // its tile updates by itself (and a photo stuck without a worker is taken over by the server on that read).
        refreshInterval: (latest) =>
          latest && hasRecentPendingPhoto(latest.photos, Date.now())
            ? DAILY_REPORT_PENDING_POLL_MS
            : 0,
      },
    );
  return {
    item: data ?? null,
    loaded: data !== undefined,
    isLoading,
    error: error as ApiError | undefined,
    mutate,
  };
}

/** Revalidates every cached journal list / day of the project. */
export function useRefreshDailyReports(projectId: string) {
  const { mutate } = useSWRConfig();
  return () =>
    mutate((key) => typeof key === "string" && key.startsWith(base(projectId)));
}

export function saveDailyReport(
  projectId: string,
  day: string,
  body: UpsertDailyReportBody,
) {
  return sendBusinessRequest<{ item: DailyReportItem; created: boolean }>(
    `${base(projectId)}/${day}`,
    "PUT",
    body,
  );
}

export function validateDailyReport(projectId: string, day: string) {
  return sendBusinessRequest<{ item: DailyReportItem }>(
    `${base(projectId)}/${day}/validate`,
    "POST",
  );
}

export function unlockDailyReport(projectId: string, day: string) {
  return sendBusinessRequest<{ item: DailyReportItem }>(
    `${base(projectId)}/${day}/unlock`,
    "POST",
  );
}

export function deleteDailyReport(projectId: string, day: string) {
  return sendBusinessRequest<{ item: { _id: string; date: string } }>(
    `${base(projectId)}/${day}`,
    "DELETE",
  );
}
