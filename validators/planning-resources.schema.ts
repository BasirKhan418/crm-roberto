/**
 * Universal Planning spec (18 Dec 2026): teams, company planning / agenda settings and a member's planning profile.
 * Messages are i18n keys (planning.validation.*). companyId, createdBy… are never accepted.
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import {
  BIRTHDAY_VISIBILITIES,
  CUSTOM_CATEGORY_MAX,
  DEPARTMENT_COLORS,
  DEPARTMENT_MAX,
  INTERNAL_EVENT_VISIBILITIES,
  minutesOf,
  TEAM_MEMBERS_MAX,
  TEAM_NAME_MAX,
  TEAM_NOTES_MAX,
  WEEKDAYS,
} from "@/lib/planning/resources";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("planner.validation.invalidId"));
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const time = z.string().trim().refine((value) => Number.isFinite(minutesOf(value)), { message: i18nKey("planner.validation.invalidTime") });
const keySlug = z.string().trim().min(1).max(40).regex(/^[a-z0-9_:-]+$/, i18nKey("planner.validation.invalidKey"));

export const teamSchema = z
  .object({
    name: z.string({ message: i18nKey("planner.validation.nameRequired") }).trim().min(1, i18nKey("planner.validation.nameRequired")).max(TEAM_NAME_MAX),
    color: z.preprocess(emptyToNull, z.enum(DEPARTMENT_COLORS).nullable().optional()),
    leaderUserId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    memberUserIds: z.array(objectId).max(TEAM_MEMBERS_MAX).optional(),
    departmentKey: z.preprocess(emptyToNull, keySlug.nullable().optional()),
    notes: z.preprocess(emptyToNull, z.string().trim().max(TEAM_NOTES_MAX).nullable().optional()),
    order: z.coerce.number().int().min(0).max(10_000).optional(),
  })
  .strip();
export type TeamInput = z.infer<typeof teamSchema>;

export const updateTeamSchema = teamSchema.partial().extend({ archived: z.boolean().optional() }).strip();
export type UpdateTeamInput = z.infer<typeof updateTeamSchema>;

const departmentSchema = z.object({ key: keySlug, label: z.string().trim().min(1, i18nKey("planner.validation.nameRequired")).max(60), color: z.enum(DEPARTMENT_COLORS).default("slate") }).strip();

const customCategorySchema = z
  .object({
    key: z.string().trim().regex(/^custom:[a-z0-9_-]{1,40}$/, i18nKey("planner.validation.invalidKey")),
    label: z.string().trim().min(1, i18nKey("planner.validation.nameRequired")).max(60),
    color: z.string().trim().max(20).default("slate"),
    blocks: z.boolean().default(false),
    visibility: z.enum(INTERNAL_EVENT_VISIBILITIES).default("company"),
  })
  .strip();

export const planningSettingsSchema = z
  .object({
    workingDays: z.array(z.coerce.number().int().refine((day) => (WEEKDAYS as readonly number[]).includes(day))).min(1, i18nKey("planner.validation.workingDaysRequired")).max(7).optional(),
    dayStart: time.optional(),
    dayEnd: time.optional(),
    showWeekend: z.boolean().optional(),
    departments: z.array(departmentSchema).max(DEPARTMENT_MAX).optional(),
    customCategories: z.array(customCategorySchema).max(CUSTOM_CATEGORY_MAX).optional(),
    birthdays: z.enum(BIRTHDAY_VISIBILITIES).optional(),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.dayStart && value.dayEnd && minutesOf(value.dayEnd) <= minutesOf(value.dayStart)) {
      context.addIssue({ code: "custom", path: ["dayEnd"], message: i18nKey("planner.validation.endBeforeStart") });
    }
    const keys = (value.departments ?? []).map((row) => row.key);
    if (new Set(keys).size !== keys.length) context.addIssue({ code: "custom", path: ["departments"], message: i18nKey("planner.validation.duplicateKey") });
    const categories = (value.customCategories ?? []).map((row) => row.key);
    if (new Set(categories).size !== categories.length) context.addIssue({ code: "custom", path: ["customCategories"], message: i18nKey("planner.validation.duplicateKey") });
  });
export type PlanningSettingsBody = z.infer<typeof planningSettingsSchema>;

/** PATCH /api/settings/users/[id]/planning-profile: job title, department, birth date (YYYY-MM-DD or null). */
export const userPlanningProfileSchema = z
  .object({
    jobTitle: z.preprocess(emptyToNull, z.string().trim().max(80).nullable().optional()),
    departmentKey: z.preprocess(emptyToNull, keySlug.nullable().optional()),
    birthDate: z.preprocess(
      emptyToNull,
      z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, i18nKey("planner.validation.invalidDate"))
        .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && value >= "1900-01-01" && value <= new Date().toISOString().slice(0, 10), { message: i18nKey("planner.validation.invalidDate") })
        .nullable()
        .optional()
    ),
  })
  .strip();
export type UserPlanningProfileInput = z.infer<typeof userPlanningProfileSchema>;

// ── planner board, bookings and conflict preflight ───────────────────────────

const dayString = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, i18nKey("planner.validation.invalidDate"));
const optionalTime = z.preprocess(emptyToNull, time.nullable().optional());
const idList = (max: number) => z.array(objectId).max(max, i18nKey("planner.validation.tooMany")).optional();

/** GET /api/planning/board?from&to: at most 42 days (a month view, a 6-week list). */
export const planningBoardQuerySchema = z
  .object({ from: dayString, to: dayString })
  .strip()
  .superRefine((value, context) => {
    if (value.to < value.from) context.addIssue({ code: "custom", path: ["to"], message: i18nKey("planner.validation.endBeforeStart") });
    else if ((Date.parse(`${value.to}T00:00:00Z`) - Date.parse(`${value.from}T00:00:00Z`)) / 86_400_000 + 1 > 42) {
      context.addIssue({ code: "custom", path: ["to"], message: i18nKey("planning.validation.rangeTooLong") });
    }
  });

const bookingFields = {
  projectId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  userIds: idList(50),
  teamId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  resourceIds: idList(20),
  startDate: dayString,
  endDate: dayString,
  startTime: optionalTime,
  endTime: optionalTime,
  intervention: z.preprocess((value) => (value === null ? "" : value), z.string().trim().max(120, i18nKey("planner.validation.tooLong")).optional()),
  instructions: z.preprocess((value) => (value === null ? "" : value), z.string().max(4000, i18nKey("planner.validation.tooLong")).optional()),
};

function bookingRules(value: { startDate?: string; endDate?: string; startTime?: string | null; endTime?: string | null; userIds?: string[]; resourceIds?: string[]; teamId?: string | null; projectId?: string | null }, context: z.RefinementCtx) {
  if (value.startDate && value.endDate) {
    if (value.endDate < value.startDate) context.addIssue({ code: "custom", path: ["endDate"], message: i18nKey("planner.validation.endBeforeStart") });
    else if ((Date.parse(`${value.endDate}T00:00:00Z`) - Date.parse(`${value.startDate}T00:00:00Z`)) / 86_400_000 + 1 > 366) {
      context.addIssue({ code: "custom", path: ["endDate"], message: i18nKey("planning.validation.rangeTooLong") });
    }
  }
  if (value.startTime && value.endTime && minutesOf(value.endTime) <= minutesOf(value.startTime)) {
    context.addIssue({ code: "custom", path: ["endTime"], message: i18nKey("planner.validation.endBeforeStart") });
  }
}

/** POST /api/planning/bookings: one booking of several people, a team and / or resources (spec §4.4). */
export const createBookingSchema = z
  .object(bookingFields)
  .strip()
  .superRefine((value, context) => {
    bookingRules(value, context);
    const people = (value.userIds?.length ?? 0) > 0 || Boolean(value.teamId);
    if (!people && (value.resourceIds?.length ?? 0) === 0) context.addIssue({ code: "custom", path: ["userIds"], message: i18nKey("planner.validation.nothingBooked") });
    if (people && !value.projectId) context.addIssue({ code: "custom", path: ["projectId"], message: i18nKey("planner.validation.projectRequired") });
  });
export type CreateBookingInput = z.infer<typeof createBookingSchema>;

/** PATCH /api/planning/bookings/[ref]: move (days / hours), edit the task, reassign one person, change the resources. */
export const updateBookingSchema = z
  .object({
    startDate: dayString.optional(),
    endDate: dayString.optional(),
    startTime: optionalTime,
    endTime: optionalTime,
    intervention: bookingFields.intervention,
    instructions: bookingFields.instructions,
    resourceIds: idList(20),
    reassign: z.object({ fromUserId: objectId, toUserId: objectId }).strip().nullable().optional(),
  })
  .strip()
  .superRefine((value, context) => bookingRules(value, context));
export type UpdateBookingInput = z.infer<typeof updateBookingSchema>;

/** POST /api/planning/conflicts: the same check as the save, before saving (the dialog lists the conflicts). */
export const conflictQuerySchema = z
  .object({
    userIds: idList(50),
    teamId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    resourceIds: idList(20),
    vehicleId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    startDate: dayString,
    endDate: dayString,
    startTime: optionalTime,
    endTime: optionalTime,
    /** Exact instants (garage appointment): replaces the day / time pair when given. */
    start: z.coerce.date().optional(),
    end: z.coerce.date().optional(),
    exclude: z
      .object({ batchId: z.string().max(40).nullable().optional(), assignmentIds: idList(100), eventIds: idList(100), repairOrderProjectId: z.preprocess(emptyToNull, objectId.nullable().optional()) })
      .strip()
      .optional(),
  })
  .strip()
  .superRefine((value, context) => bookingRules(value, context));
export type ConflictQueryInput = z.infer<typeof conflictQuerySchema>;
