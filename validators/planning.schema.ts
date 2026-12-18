/**
 * M05/B1: assignment and planning validators (API + forms). Messages are i18n keys (planning.validation.*).
 * companyId, projectId (from the URL), createdBy and deletedAt are never accepted from the body.
 */
import { z } from "zod";

import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import {
  ASSIGNMENT_INSTRUCTIONS_MAX,
  ASSIGNMENT_MAX_DAYS,
  ASSIGNMENT_ROLES,
  daySpan,
  isDayString,
  isTimeString,
  PLANNING_GRANULARITIES,
  PLANNING_MAX_DAYS,
} from "@/lib/planning/constants";
import { PROJECT_STATUSES } from "@/lib/projects/status";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, i18nKey("planning.validation.invalidId"));
const day = z.string().trim().refine(isDayString, { message: i18nKey("planning.validation.invalidDate") });
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const time = z.preprocess(emptyToNull, z.string().trim().refine(isTimeString, { message: i18nKey("planning.validation.invalidTime") }).nullable().optional());

function checkRange(value: { startDate?: string; endDate?: string; startTime?: string | null; endTime?: string | null }, context: z.RefinementCtx) {
  if (value.startTime && value.endTime && value.endTime <= value.startTime) {
    context.addIssue({ code: "custom", path: ["endTime"], message: i18nKey("planner.validation.endBeforeStart") });
  }
  if (!value.startDate || !value.endDate) return;
  if (value.endDate < value.startDate) {
    context.addIssue({ code: "custom", path: ["endDate"], message: i18nKey("planning.validation.endBeforeStart") });
  } else if (daySpan(value.startDate, value.endDate) > ASSIGNMENT_MAX_DAYS) {
    context.addIssue({ code: "custom", path: ["endDate"], message: i18nKey("planning.validation.rangeTooLong") });
  }
}

export const createAssignmentSchema = z
  .object({
    userId: objectId,
    role: z.enum(ASSIGNMENT_ROLES, { message: i18nKey("planning.validation.invalidRole") }).optional(),
    startDate: day,
    endDate: day,
    startTime: time,
    departureTime: time,
    instructions: z.preprocess((value) => (value === null ? "" : value), z.string().max(ASSIGNMENT_INSTRUCTIONS_MAX, i18nKey("planning.validation.instructionsTooLong")).optional()),
    // Universal Planning spec (18 Dec 2026) §4: end of the hours, the task of the block and the team it came from.
    endTime: time,
    intervention: z.preprocess((value) => (value === null ? "" : value), z.string().trim().max(120, i18nKey("planning.validation.instructionsTooLong")).optional()),
    teamId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  })
  .strip()
  .superRefine(checkRange);
export type CreateAssignmentInput = z.infer<typeof createAssignmentSchema>;

/** The person of an assignment never changes (delete and assign again): reminders stay attached to one user. */
export const updateAssignmentSchema = z
  .object({
    role: z.enum(ASSIGNMENT_ROLES, { message: i18nKey("planning.validation.invalidRole") }).optional(),
    startDate: day.optional(),
    endDate: day.optional(),
    startTime: time,
    departureTime: time,
    instructions: z.preprocess((value) => (value === null ? "" : value), z.string().max(ASSIGNMENT_INSTRUCTIONS_MAX, i18nKey("planning.validation.instructionsTooLong")).optional()),
    // Universal Planning spec (18 Dec 2026) §4: end of the hours, the task of the block and the team it came from.
    endTime: time,
    intervention: z.preprocess((value) => (value === null ? "" : value), z.string().trim().max(120, i18nKey("planning.validation.instructionsTooLong")).optional()),
    teamId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  })
  .strip()
  .superRefine(checkRange);
export type UpdateAssignmentInput = z.infer<typeof updateAssignmentSchema>;

export const assignmentListQuerySchema = z
  .object({ from: day.optional(), to: day.optional() })
  .strip()
  .superRefine((value, context) => {
    if (value.from && value.to && value.to < value.from) context.addIssue({ code: "custom", path: ["to"], message: i18nKey("planning.validation.endBeforeStart") });
  });

export const planningQuerySchema = z
  .object({
    from: day,
    to: day,
    granularity: z.enum(PLANNING_GRANULARITIES, { message: i18nKey("planning.validation.invalidGranularity") }),
    supervisorId: z.preprocess(emptyToNull, objectId.nullable().optional()),
    status: z.preprocess(emptyToNull, z.enum(PROJECT_STATUSES, { message: i18nKey("planning.validation.invalidStatus") }).nullable().optional()),
    /** Test report v3 C3: a step of the company's chantier journey (key). */
    step: z.preprocess(emptyToNull, z.string().trim().max(60).regex(/^[A-Za-z0-9_-]+$/, i18nKey("planning.validation.invalidStatus")).nullable().optional()),
    search: z.preprocess(emptyToNull, z.string().trim().max(100).nullable().optional()),
    /** Test-only "today" override (01-TESTING-STRATEGY §5): ignored unless NODE_ENV=test. */
    asOf: z.preprocess(emptyToNull, day.nullable().optional()),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.to < value.from) {
      context.addIssue({ code: "custom", path: ["to"], message: i18nKey("planning.validation.endBeforeStart") });
    } else if (daySpan(value.from, value.to) > PLANNING_MAX_DAYS[value.granularity]) {
      context.addIssue({ code: "custom", path: ["to"], message: i18nKey("planning.validation.rangeTooLong") });
    }
  });
export type PlanningQuery = z.infer<typeof planningQuerySchema>;
