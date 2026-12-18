import mongoose, { type Model } from "mongoose";

import { CALENDAR_EVENT_SCOPES, CALENDAR_EVENT_TYPES, CALENDAR_REMINDER_CHANNELS } from "@/lib/calendar/feed-rules";
import { INTERNAL_EVENT_VISIBILITIES, RECURRENCE_FREQUENCIES } from "@/lib/planning/resources";

/**
 * M03 §4.3: a MANUAL calendar entry (appointment, site visit, meeting, reminder). Deadlines (quotes, invoices,
 * tasks, supplier payments, follow-ups, projects) are computed by lib/calendar/feed.ts and never stored here.
 * Reminders are sent once each by the calendar reminder cron (conditional `sentAt` update).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ReminderSchema = new mongoose.Schema(
  {
    minutesBefore: { type: Number, required: true, min: 0, max: 40320 },
    channels: { type: [{ type: String, enum: CALENDAR_REMINDER_CHANNELS }], default: ["in_app"] },
    sentAt: { type: Date, default: null },
  },
  { _id: false }
);

const CalendarEventSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    title: { type: String, required: true, maxlength: 200, trim: true },
    description: { type: String, default: null, maxlength: 5000 },
    location: { type: String, default: null, maxlength: 300 },
    type: { type: String, enum: CALENDAR_EVENT_TYPES, default: "appointment" },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    allDay: { type: Boolean, default: false },
    attendeeUserIds: { type: [{ type: ObjectId, ref: "User" }], default: [] },
    clientId: { type: ObjectId, ref: "Client", default: null },
    projectId: { type: ObjectId, ref: "Project", default: null },
    // Garage sector (automotive requirements §5): the customer's vehicle, the intervention and the bay / lift booked,
    // and when the customer was last sent a confirmation of the appointment.
    vehicleId: { type: ObjectId, ref: "Vehicle", default: null },
    resourceId: { type: ObjectId, ref: "WorkshopResource", default: null },
    interventionType: { type: String, default: null, maxlength: 120, trim: true },
    confirmationSentAt: { type: Date, default: null },
    reminders: { type: [ReminderSchema], default: [] },
    // ── Universal Planning spec (18 Dec 2026) ──
    // "general" (client appointments, bookings: the General agenda) or "internal" (meetings, training, closures…: the
    // Internal agenda, no client or project needed). Missing = general (every event stored before).
    scope: { type: String, enum: CALENDAR_EVENT_SCOPES, default: "general" },
    // Internal category: a built-in key or "custom:<slug>" of Settings → Planning.
    category: { type: String, default: null, maxlength: 60 },
    // Participants besides attendeeUserIds: whole teams (members read at use time) or every member of the company.
    teamIds: { type: [{ type: ObjectId, ref: "Team" }], default: [] },
    allStaff: { type: Boolean, default: false },
    visibility: { type: String, enum: INTERNAL_EVENT_VISIBILITIES, default: "company" },
    // The participants are unavailable in the operational planning during the event.
    blocksAvailability: { type: Boolean, default: false },
    // Repeats (internal events), expanded when read: never stored as copies.
    recurrence: {
      type: new mongoose.Schema(
        { frequency: { type: String, enum: RECURRENCE_FREQUENCIES, required: true }, interval: { type: Number, default: 1, min: 1, max: 52 }, until: { type: Date, default: null } },
        { _id: false }
      ),
      default: null,
    },
    // Bookings: every resource reserved (resourceId above stays the first one for the existing garage screens), the
    // department (garage) and the estimated duration in minutes; batchId ties the rows of one multi-resource booking.
    resourceIds: { type: [{ type: ObjectId, ref: "WorkshopResource" }], default: [] },
    departmentKey: { type: String, default: null, maxlength: 40 },
    estimatedMinutes: { type: Number, default: null, min: 0, max: 100000 },
    batchId: { type: String, default: null, maxlength: 40 },
    createdBy: { type: ObjectId, ref: "User", required: true },
    updatedBy: { type: ObjectId, ref: "User", default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, minimize: false }
);

CalendarEventSchema.index({ companyId: 1, start: 1 });
CalendarEventSchema.index({ companyId: 1, attendeeUserIds: 1, start: 1 });
CalendarEventSchema.index({ companyId: 1, projectId: 1, start: 1 });
CalendarEventSchema.index({ companyId: 1, resourceId: 1, start: 1 }, { partialFilterExpression: { resourceId: { $type: "objectId" } } });
CalendarEventSchema.index({ companyId: 1, resourceIds: 1, start: 1 }, { partialFilterExpression: { "resourceIds.0": { $exists: true } } });
CalendarEventSchema.index({ companyId: 1, scope: 1, start: 1 });
CalendarEventSchema.index({ companyId: 1, vehicleId: 1, start: -1 }, { partialFilterExpression: { vehicleId: { $type: "objectId" } } });
CalendarEventSchema.index({ "reminders.sentAt": 1, start: 1 }, { partialFilterExpression: { deletedAt: { $type: "null" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CalendarEvent: Model<any> = mongoose.models.CalendarEvent || mongoose.model("CalendarEvent", CalendarEventSchema);
export default CalendarEvent;
