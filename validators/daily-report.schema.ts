/**
 * Site journal (daily report) API + form validation. Messages are i18n keys (dailyReports.validation.*).
 * Never accepted from a body: companyId, projectId and date (path), status, author / validation fields, staff names
 * (snapshotted server-side). Unknown keys are stripped. Numbers accept "12,5" as typed on a phone.
 */
import { z } from "zod";

import {
  DAILY_REPORT_HEADCOUNT_MAX,
  DAILY_REPORT_EXCLUDED_MEDIA_MAX,
  DAILY_REPORT_MEDIA_MAX,
  DAILY_REPORT_NAME_MAX,
  DAILY_REPORT_STAFF_MAX,
  DAILY_REPORT_STOPPAGE_HOURS_MAX,
  DAILY_REPORT_SUBCONTRACTORS_MAX,
  DAILY_REPORT_TEMPERATURE_MAX,
  DAILY_REPORT_TEMPERATURE_MIN,
  DAILY_REPORT_TEXT_MAX,
  DAILY_REPORT_WEATHER,
  DAILY_REPORT_WORK_ITEMS_MAX,
} from "@/lib/daily-reports/constants";
import { isDayString } from "@/lib/calendar/view";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";

const objectId = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, i18nKey("dailyReports.validation.invalidId"));
const emptyToNull = (value: unknown) =>
  value === undefined || (typeof value === "string" && value.trim() === "")
    ? null
    : value;

function decimal(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return value;
  return Number(text);
}

const text = z.preprocess(
  emptyToNull,
  z
    .string()
    .trim()
    .max(DAILY_REPORT_TEXT_MAX, i18nKey("dailyReports.validation.textTooLong"))
    .nullable(),
);

const temperature = z.preprocess(
  (value) => decimal(emptyToNull(value)),
  z
    .number({ message: i18nKey("dailyReports.validation.invalidTemperature") })
    .finite(i18nKey("dailyReports.validation.invalidTemperature"))
    .min(
      DAILY_REPORT_TEMPERATURE_MIN,
      i18nKey("dailyReports.validation.invalidTemperature"),
    )
    .max(
      DAILY_REPORT_TEMPERATURE_MAX,
      i18nKey("dailyReports.validation.invalidTemperature"),
    )
    .nullable(),
);

export const dailyReportDaySchema = z
  .string()
  .refine((value) => isDayString(value), {
    message: i18nKey("dailyReports.validation.invalidDate"),
  });

export const upsertDailyReportSchema = z
  .object({
    weather: z
      .object({
        condition: z.preprocess(
          emptyToNull,
          z
            .enum(DAILY_REPORT_WEATHER, {
              message: i18nKey("dailyReports.validation.invalidWeather"),
            })
            .nullable(),
        ),
        temperatureMin: temperature,
        temperatureMax: temperature,
      })
      .strip()
      .refine(
        (value) =>
          value.temperatureMin == null ||
          value.temperatureMax == null ||
          value.temperatureMin <= value.temperatureMax,
        {
          message: i18nKey("dailyReports.validation.temperatureOrder"),
          path: ["temperatureMax"],
        },
      )
      .default({ condition: null, temperatureMin: null, temperatureMax: null }),
    weatherStoppage: z
      .object({
        stopped: z.boolean().default(false),
        hours: z.preprocess(
          (value) => decimal(emptyToNull(value)),
          z
            .number({
              message: i18nKey("dailyReports.validation.invalidHours"),
            })
            .finite(i18nKey("dailyReports.validation.invalidHours"))
            .min(0, i18nKey("dailyReports.validation.invalidHours"))
            .max(
              DAILY_REPORT_STOPPAGE_HOURS_MAX,
              i18nKey("dailyReports.validation.invalidHours"),
            )
            .nullable(),
        ),
      })
      .strip()
      // No stoppage → no hours (the form may keep a stale value in its state).
      .transform((value) =>
        value.stopped ? value : { stopped: false, hours: null },
      )
      .default({ stopped: false, hours: null }),
    staffUserIds: z
      .array(objectId)
      .max(
        DAILY_REPORT_STAFF_MAX,
        i18nKey("dailyReports.validation.tooManyStaff"),
      )
      .default([]),
    subcontractors: z
      .array(
        z
          .object({
            name: z
              .string()
              .trim()
              .min(
                1,
                i18nKey("dailyReports.validation.subcontractorNameRequired"),
              )
              .max(
                DAILY_REPORT_NAME_MAX,
                i18nKey("dailyReports.validation.textTooLong"),
              ),
            headcount: z.preprocess(
              decimal,
              z
                .number({
                  message: i18nKey("dailyReports.validation.invalidHeadcount"),
                })
                .int(i18nKey("dailyReports.validation.invalidHeadcount"))
                .min(1, i18nKey("dailyReports.validation.invalidHeadcount"))
                .max(
                  DAILY_REPORT_HEADCOUNT_MAX,
                  i18nKey("dailyReports.validation.invalidHeadcount"),
                ),
            ),
          })
          .strip(),
      )
      .max(
        DAILY_REPORT_SUBCONTRACTORS_MAX,
        i18nKey("dailyReports.validation.tooManySubcontractors"),
      )
      .default([]),
    workDone: text.default(null),
    workItemIds: z
      .array(objectId)
      .max(
        DAILY_REPORT_WORK_ITEMS_MAX,
        i18nKey("dailyReports.validation.tooManyWorkItems"),
      )
      .default([]),
    // Client spec 21 Dec 2026 §3.2: today's quantity (≥ 0, 3 decimals) or « terminé » per work item.
    progressLines: z
      .array(
        z
          .object({
            workItemId: objectId,
            quantity: z.preprocess(
              (value) => (value === "" || value === undefined ? null : typeof value === "string" ? Number(value.trim().replace(/\s/g, "").replace(",", ".")) : value),
              z
                .number({ message: i18nKey("dailyReports.validation.invalidProgressQuantity") })
                .finite(i18nKey("dailyReports.validation.invalidProgressQuantity"))
                .min(0, i18nKey("dailyReports.validation.invalidProgressQuantity"))
                .max(1_000_000_000, i18nKey("dailyReports.validation.invalidProgressQuantity"))
                .nullable(),
            ),
            completed: z.boolean().default(false),
          })
          .strip(),
      )
      .max(DAILY_REPORT_WORK_ITEMS_MAX, i18nKey("dailyReports.validation.tooManyWorkItems"))
      .default([]),
    problems: text.default(null),
    deliveries: text.default(null),
    visitors: text.default(null),
    mediaIds: z
      .array(objectId)
      .max(
        DAILY_REPORT_MEDIA_MAX,
        i18nKey("dailyReports.validation.tooManyMedia"),
      )
      .default([]),
    // Client report 18 Dec 2026 I13: photos of that day removed from the report (kept out of the same-day merge).
    excludedMediaIds: z
      .array(objectId)
      .max(
        DAILY_REPORT_EXCLUDED_MEDIA_MAX,
        i18nKey("dailyReports.validation.tooManyMedia"),
      )
      .default([]),
  })
  .strip();
export type UpsertDailyReportInput = z.infer<typeof upsertDailyReportSchema>;
export type UpsertDailyReportBody = z.input<typeof upsertDailyReportSchema>;

/** GET list: ?month=YYYY-MM, or ?from=YYYY-MM-DD&to=YYYY-MM-DD (range rules checked by the repository). */
export const dailyReportListQuerySchema = z
  .object({
    month: z
      .string()
      .regex(
        /^\d{4}-(0[1-9]|1[0-2])$/,
        i18nKey("dailyReports.validation.invalidMonth"),
      )
      .optional(),
    from: dailyReportDaySchema.optional(),
    to: dailyReportDaySchema.optional(),
  })
  .strip()
  .refine(
    (value) =>
      Boolean(value.month) || (Boolean(value.from) && Boolean(value.to)),
    {
      message: i18nKey("dailyReports.validation.rangeRequired"),
      path: ["month"],
    },
  );
export type DailyReportListQuery = z.infer<typeof dailyReportListQuerySchema>;
