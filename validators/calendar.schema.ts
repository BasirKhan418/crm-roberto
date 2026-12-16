/**
 * M03/B3: calendar validators (API + forms). Messages are i18n keys (calendar.validation.*).
 */
import { z } from "zod";

import { CALENDAR_EVENT_TYPES, CALENDAR_REMINDER_CHANNELS, CALENDAR_SOURCES } from "@/lib/calendar/feed-rules";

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
};

function endAfterStart(value: { start?: Date; end?: Date }, context: z.RefinementCtx) {
  if (value.start && value.end && value.end.getTime() < value.start.getTime()) {
    context.addIssue({ code: "custom", path: ["end"], message: "calendar.validation.endBeforeStart" });
  }
}

/** Create: companyId, createdBy, reminder sentAt… are never accepted (stripped). */
export const createCalendarEventSchema = z.object(baseFields).strip().superRefine(endAfterStart);

export const updateCalendarEventSchema = z
  .object({
    ...Object.fromEntries(Object.entries(baseFields).map(([key, schema]) => [key, (schema as z.ZodTypeAny).optional()])),
    title: baseFields.title.optional(),
    start: requiredDate.optional(),
    end: requiredDate.optional(),
  })
  .strip()
  .superRefine((value, context) => endAfterStart(value as { start?: Date; end?: Date }, context));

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
