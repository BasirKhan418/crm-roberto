import mongoose, { type Model } from "mongoose";

import { CALENDAR_EVENT_TYPES, CALENDAR_REMINDER_CHANNELS } from "@/lib/calendar/feed-rules";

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
CalendarEventSchema.index({ companyId: 1, vehicleId: 1, start: -1 }, { partialFilterExpression: { vehicleId: { $type: "objectId" } } });
CalendarEventSchema.index({ "reminders.sentAt": 1, start: 1 }, { partialFilterExpression: { deletedAt: { $type: "null" } } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CalendarEvent: Model<any> = mongoose.models.CalendarEvent || mongoose.model("CalendarEvent", CalendarEventSchema);
export default CalendarEvent;
