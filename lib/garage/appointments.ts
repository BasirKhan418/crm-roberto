/**
 * Garage sector (automotive requirements §5): workshop appointments.
 * - the customer's confirmation email (French, like every garage customer email: clients carry no language);
 * - "create the repair order" from an appointment: customer, vehicle, arrival / expected end, bay, mechanics and the
 *   intervention carried over; the appointment is then linked to the order (once: a second call answers 409).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import CalendarEvent from "@/db/models/CalendarEvent";
import Client from "@/db/models/Client";
import Company from "@/db/models/Company";
import Vehicle from "@/db/models/Vehicle";
import { recordAuditLog } from "@/db/repository/audit";
import type { CalendarEventRow } from "@/db/repository/calendar";
import { createProject, type ProjectAccess, type ProjectView } from "@/db/repository/project";
import { resolveVehicleLink } from "@/db/repository/vehicle";
import { sendAppointmentConfirmationEmail } from "@/lib/email";
import { createI18nKey } from "@/lib/i18n/messages";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { vehicleLabel } from "@/lib/vehicles/format";

type ObjectId = mongoose.Types.ObjectId;
type Failure = { success: false; status: number; message: string; field?: string; details?: Record<string, unknown> };

const fail = (status: number, key: string, field?: string, details?: Record<string, unknown>): Failure => ({
  success: false,
  status,
  message: createI18nKey(key),
  ...(field ? { field } : {}),
  ...(details ? { details } : {}),
});

const TIME_ZONE = "Europe/Luxembourg";

/** "mercredi 17 décembre 2026 à 09:00" (Luxembourg time; the date only for an all-day appointment). */
export function appointmentWhen(start: Date, allDay: boolean, locale: "en" | "fr" = "fr"): string {
  const tag = locale === "en" ? "en-GB" : "fr-LU";
  if (allDay) return new Intl.DateTimeFormat(tag, { dateStyle: "full", timeZone: "UTC" }).format(start);
  const day = new Intl.DateTimeFormat(tag, { dateStyle: "full", timeZone: TIME_ZONE }).format(start);
  const time = new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE }).format(start);
  return locale === "en" ? `${day} at ${time}` : `${day} à ${time}`;
}

export type ConfirmationOutcome = "sent" | "no_client" | "no_email" | "failed";

/** Emails the appointment's customer a confirmation and records when (never throws). */
export async function sendAppointmentConfirmation(params: { companyId: ObjectId; scope: TenantScope; eventId: ObjectId | string; userId: string }): Promise<ConfirmationOutcome> {
  try {
    await ConnectDb();
    const event = await CalendarEvent.findOne({ _id: new mongoose.Types.ObjectId(String(params.eventId)), companyId: params.companyId, deletedAt: null }).lean<CalendarEventRow | null>();
    if (!event?.clientId) return "no_client";
    const [client, company, vehicle] = await Promise.all([
      Client.findOne(scopedFilter(params.scope, "user", { _id: event.clientId })).select("fullName email").lean<{ fullName?: string | null; email?: string | null } | null>(),
      Company.findOne({ _id: params.companyId }).select("name").lean<{ name?: string | null } | null>(),
      event.vehicleId ? Vehicle.findOne({ _id: event.vehicleId, companyId: params.companyId }).select("plate make model").lean<{ plate: string; make?: string | null; model?: string | null } | null>() : null,
    ]);
    if (!client) return "no_client";
    if (!client.email) return "no_email";
    const label = vehicle ? [vehicle.plate, vehicleLabel(vehicle)].filter(Boolean).join(" · ") : null;
    await sendAppointmentConfirmationEmail({
      to: client.email,
      clientName: client.fullName ?? "",
      companyName: company?.name ?? "",
      companyId: params.companyId, // Client report 18 Dec 2026 (I16): the company logo, inline
      when: appointmentWhen(new Date(event.start), Boolean(event.allDay)),
      vehicle: label,
      intervention: event.interventionType ?? null,
      location: event.location ?? null,
      locale: "fr",
    });
    await CalendarEvent.updateOne({ _id: event._id, companyId: params.companyId }, { $set: { confirmationSentAt: new Date() } });
    await recordAuditLog({
      entityType: "calendarEvent",
      entityId: String(event._id),
      companyId: String(params.companyId),
      action: "emailed",
      performedBy: params.userId,
      newValue: { to: client.email, kind: "appointment_confirmation" },
    });
    return "sent";
  } catch (error) {
    console.error("[garage] appointment confirmation failed", error);
    return "failed";
  }
}

/**
 * Creates the repair order of an appointment (customer required) and links the appointment to it. The order starts with
 * the appointment's customer, vehicle, mechanics (team), bay and times (arrival = start, expected completion = end).
 */
export async function createRepairOrderFromAppointment(params: {
  companyId: ObjectId;
  scope: TenantScope;
  access: ProjectAccess;
  eventId: string;
  ipAddress?: string | null;
}): Promise<{ success: true; data: ProjectView } | Failure> {
  await ConnectDb();
  if (!/^[a-f0-9]{24}$/i.test(params.eventId)) return fail(404, "calendar.notFound");
  const event = await CalendarEvent.findOne({ _id: new mongoose.Types.ObjectId(params.eventId), companyId: params.companyId, deletedAt: null }).lean<CalendarEventRow | null>();
  if (!event) return fail(404, "calendar.notFound");
  if (event.projectId) return fail(409, "garage.appointments.errors.alreadyLinked", undefined, { projectId: String(event.projectId) });
  if (!event.clientId) return fail(400, "garage.appointments.errors.clientRequired", "clientId");

  const vehicle = await resolveVehicleLink({ companyId: params.companyId, clientId: event.clientId, vehicleId: event.vehicleId ? String(event.vehicleId) : null, source: { kind: "project" } });
  if (!vehicle.success) return vehicle;

  const team = [...new Set((event.attendeeUserIds ?? []).map(String))];
  const created = await createProject({
    companyId: params.companyId,
    scope: params.scope,
    userId: params.access.userId,
    input: {
      name: (event.interventionType || event.title).slice(0, 140),
      clientId: String(event.clientId),
      description: event.description ?? null,
      teamUserIds: team,
      startDate: event.allDay ? new Date(event.start) : null,
      repairOrder: {
        arrivalAt: new Date(event.start),
        expectedCompletionAt: new Date(event.end).getTime() > new Date(event.start).getTime() ? new Date(event.end) : null,
        resourceId: event.resourceId ? String(event.resourceId) : null,
      },
    },
    customFields: {},
    ipAddress: params.ipAddress,
    extras: { vehicle: { vehicleId: vehicle.data.vehicleId, vehicleSnapshot: vehicle.data.vehicleSnapshot } },
  });
  if (!created.success) return created;
  // Linked once: a concurrent second call that created another order would find projectId set and keep the first.
  const linked = await CalendarEvent.updateOne({ _id: event._id, companyId: params.companyId, projectId: null }, { $set: { projectId: created.data._id } });
  if (linked.modifiedCount !== 1) console.warn("[garage] appointment already linked while creating its repair order", String(event._id));
  return created;
}
