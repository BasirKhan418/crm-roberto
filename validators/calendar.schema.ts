/**
 * M03/B3: calendar validators (API + forms). Messages are i18n keys (calendar.validation.*).
 */
import { z } from "zod";

import { CALENDAR_EVENT_SCOPES, CALENDAR_EVENT_TYPES, CALENDAR_REMINDER_CHANNELS, CALENDAR_SOURCES } from "@/lib/calendar/feed-rules";
import { INTERNAL_EVENT_VISIBILITIES, RECURRENCE_FREQUENCIES } from "@/lib/planning/resources";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "calendar.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const nullableText = (max: number, message: string) => z.preprocess(emptyToNull, z.string().trim().max(max, message).nullable().optional());
const requiredDate = z.coerce.date({ message: "calendar.validation.invalidDate" });

const reminderSchema = z
  .object({
    minutesBefore: z.coerce.number({ message: "calendar.validation.invalidReminder" }).int().min(0, "calendar.validation.invalidReminder").max(40320, "calendar.validation.invalidReminder"),
    channels: z.array(z.enum(CALENDAR_REMINDER_CHANNELS, { message: "calendar.validation.invalidChannel" })).min(1, "calendar.validation.channelRequired").max(2),
  })
  .strip();

const baseFields = {
  title: z.string({ message: "calendar.validation.titleRequired" }).trim().min(1, "calendar.validation.titleRequired").max(200, "calendar.validation.titleTooLong"),
  description: nullableText(5000, "calendar.validation.descriptionTooLong"),
  location: nullableText(300, "calendar.validation.locationTooLong"),
  type: z.enum(CALENDAR_EVENT_TYPES, { message: "calendar.validation.invalidType" }).optional(),
  start: requiredDate,
  end: requiredDate,
  allDay: z.boolean().optional(),
  attendeeUserIds: z.array(objectId).max(50, "calendar.validation.tooManyAttendees").optional(),
  clientId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  projectId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  reminders: z.array(reminderSchema).max(5, "calendar.validation.tooManyReminders").optional(),
  // Garage sector (automotive requirements §5): vehicle, intervention and bay / lift of a workshop appointment.
  vehicleId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  resourceId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  interventionType: nullableText(120, "garage.validation.interventionTooLong"),
  /** Not stored: email the appointment's customer a confirmation after saving. */
  notifyCustomer: z.boolean().optional(),
  // ── Universal Planning spec (18 Dec 2026) ──
  scope: z.enum(CALENDAR_EVENT_SCOPES, { message: "agenda.validation.invalidScope" }).optional(),
  category: z.preprocess(emptyToNull, z.string().trim().max(60).regex(/^(custom:)?[a-z0-9_-]+$/, "agenda.validation.invalidCategory").nullable().optional()),
  teamIds: z.array(objectId).max(50, "calendar.validation.tooManyAttendees").optional(),
  allStaff: z.boolean().optional(),
  visibility: z.enum(INTERNAL_EVENT_VISIBILITIES, { message: "agenda.validation.invalidVisibility" }).optional(),
  blocksAvailability: z.boolean().optional(),
  recurrence: z.preprocess(
    (value) => (value === "" ? null : value),
    z
      .object({
        frequency: z.enum(RECURRENCE_FREQUENCIES, { message: "agenda.validation.invalidRecurrence" }),
        interval: z.coerce.number().int().min(1, "agenda.validation.invalidRecurrence").max(52, "agenda.validation.invalidRecurrence").default(1),
        until: z.preprocess(emptyToNull, z.coerce.date({ message: "calendar.validation.invalidDate" }).nullable().optional()),
      })
      .strip()
      .nullable()
      .optional()
  ),
  resourceIds: z.array(objectId).max(20, "agenda.validation.tooManyResources").optional(),
  departmentKey: z.preprocess(emptyToNull, z.string().trim().max(40).regex(/^[a-z0-9_:-]+$/, "agenda.validation.invalidCategory").nullable().optional()),
  estimatedMinutes: z.preprocess(emptyToNull, z.coerce.number().int().min(0).max(100000).nullable().optional()),
};

/** Internal events never carry garage booking fields; a repeat needs an end after the start. */
function internalRules(value: Record<string, unknown>, context: z.RefinementCtx) {
  if (value.scope === "internal") {
    for (const field of ["vehicleId", "resourceId", "resourceIds", "interventionType"] as const) {
      const present = Array.isArray(value[field]) ? (value[field] as unknown[]).length > 0 : value[field] !== undefined && value[field] !== null;
      if (present) context.addIssue({ code: "custom", path: [field], message: "agenda.validation.notForInternal" });
    }
  }
  const recurrence = value.recurrence as { until?: Date | null } | null | undefined;
  const start = value.start as Date | undefined;
  if (recurrence?.until && start && recurrence.until.getTime() < new Date(start.toISOString().slice(0, 10) + "T00:00:00Z").getTime()) {
    context.addIssue({ code: "custom", path: ["recurrence", "until"], message: "agenda.validation.untilBeforeStart" });
  }
}

function endAfterStart(value: { start?: Date; end?: Date }, context: z.RefinementCtx) {
  if (value.start && value.end && value.end.getTime() < value.start.getTime()) {
    context.addIssue({ code: "custom", path: ["end"], message: "calendar.validation.endBeforeStart" });
  }
}

/** Create: companyId, createdBy, reminder sentAt… are never accepted (stripped). */
export const createCalendarEventSchema = z
  .object(baseFields)
  .strip()
  .superRefine((value, context) => {
    endAfterStart(value, context);
    internalRules(value as Record<string, unknown>, context);
  });

export const updateCalendarEventSchema = z
  .object({
    ...Object.fromEntries(Object.entries(baseFields).map(([key, schema]) => [key, (schema as z.ZodTypeAny).optional()])),
    title: baseFields.title.optional(),
    start: requiredDate.optional(),
    end: requiredDate.optional(),
  })
  .strip()
  .superRefine((value, context) => {
    endAfterStart(value as { start?: Date; end?: Date }, context);
    internalRules(value as Record<string, unknown>, context);
  });

/** GET /api/calendar?from&to&sources (repeated or comma list)&userId. Range ≤ 92 days is checked by the route. */
export const calendarFeedQuerySchema = z
  .object({
    from: requiredDate,
    to: requiredDate,
    sources: z.array(z.enum(CALENDAR_SOURCES, { message: "calendar.validation.invalidSource" })).max(CALENDAR_SOURCES.length).optional(),
    userId: objectId.optional(),
    /** M03-D59: items of one project only (project tab). */
    projectId: objectId.optional(),
    /** QA group 1: the interface language of the computed titles ("Échéance tâche…"); default: the user's saved locale. */
    locale: z.enum(["en", "fr"]).optional().catch(undefined),
  })
  .strip();

export function calendarFeedQueryInput(params: URLSearchParams): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const key of ["from", "to", "userId", "projectId", "locale"]) {
    const value = params.get(key);
    if (value) input[key] = value;
  }
  const sources = [...params.getAll("sources"), ...params.getAll("sources[]")].flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
  if (sources.length > 0) input.sources = sources;
  return input;
}

export type CreateCalendarEventInput = z.infer<typeof createCalendarEventSchema>;
export type UpdateCalendarEventInput = Partial<CreateCalendarEventInput>;
