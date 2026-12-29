/**
 * Human resources (client request 29 Dec 2026): validators of the HR and self-service routes. Messages are i18n keys
 * (hr.validation.*). companyId, the employee of a self route and every « notified » mark are never read from the body.
 */
import { z } from "zod";

import {
  ACCIDENT_SEVERITIES,
  ACCIDENT_STATUSES,
  ADEM_MEASURES,
  CLOCK_ACTIONS,
  CONTRACT_TYPES,
  CREDENTIAL_KINDS,
  CREDENTIAL_LEAD_DAYS,
  CREDENTIAL_STATUSES,
  EMERGENCY_CONTACTS_MAX,
  HR_DOCUMENT_CATEGORIES,
  HR_RELATED_TYPES,
  LANGUAGE_CODES,
  LANGUAGE_LEVELS,
  LANGUAGES_MAX,
  LEAD_DAYS_MAX,
  LICENCE_CATEGORIES,
  MARITAL_STATUSES,
  PAY_KINDS,
  PAY_PERIODS,
  TAX_CLASSES,
  TIME_RANGE_MAX_DAYS,
  VISIT_KINDS,
  RETURN_STATUSES,
  VISIT_OUTCOMES,
  VISIT_STATUSES,
} from "@/lib/hr/constants";
import { ABSENCE_TYPES } from "@/lib/absences/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { EXPENSE_VAT_RATES } from "@/lib/expenses/constants";
import { daySpan, isDayString } from "@/lib/planning/constants";
import { minutesOf } from "@/lib/planning/resources";

const v = (key: string) => i18nKey(`hr.validation.${key}`);
const blankToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const text = (max: number) => z.preprocess(blankToNull, z.string({ message: v("invalid") }).trim().max(max, v("tooLong")).nullable());
const required = (max: number) => z.string({ message: v("required") }).trim().min(1, v("required")).max(max, v("tooLong"));
const requiredDay = z.string({ message: v("dateRequired") }).trim().refine(isDayString, { message: v("dateRequired") });
const day = z.preprocess(blankToNull, z.string().trim().refine(isDayString, { message: v("date") }).nullable());
const time = z.preprocess(blankToNull, z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, v("time")).nullable());
const month = z.preprocess(blankToNull, z.string().trim().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, v("month")).nullable());
const id = z.preprocess(blankToNull, z.string().trim().regex(/^[0-9a-fA-F]{24}$/, v("invalid")).nullable());
const oneOf = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values, { message: v("invalid") });

const email = z.preprocess(blankToNull, z.string().trim().toLowerCase().max(200, v("tooLong")).pipe(z.email({ message: v("email") })).nullable());
const phone = text(40);
const address = z.object({ street: text(200).optional(), postalCode: text(20).optional(), city: text(100).optional(), country: text(60).optional() }).strip();
const emergencyContacts = z
  .array(z.object({ name: required(120), relation: text(60).optional(), phone: required(40), secondPhone: text(40).optional() }).strip())
  .max(EMERGENCY_CONTACTS_MAX, v("tooMany"));
const languages = z
  .array(z.object({ code: oneOf(LANGUAGE_CODES), level: oneOf(LANGUAGE_LEVELS) }).strip())
  .max(LANGUAGES_MAX, v("tooMany"))
  .refine((rows) => new Set(rows.map((row) => row.code)).size === rows.length, { message: v("languageTwice") });

const employeeFields = z
  .object({
    employeeNumber: text(30).optional(),
    firstName: required(80),
    lastName: z.preprocess((value) => value ?? "", z.string().trim().max(80, v("tooLong"))).optional(),
    email: email.optional(),
    phone: phone.optional(),
    address: address.optional(),
    birthDate: day.optional(),
    nationality: text(60).optional(),
    nationalId: text(40).optional(),
    jobTitle: text(120).optional(),
    departmentKey: text(60).optional(),
    managerId: id.optional(),
    contractType: oneOf(CONTRACT_TYPES).optional(),
    startDate: day.optional(),
    trialEndDate: day.optional(),
    contractEndDate: day.optional(),
    weeklyHours: z.preprocess(blankToNull, z.coerce.number({ message: v("invalid") }).min(0, v("invalid")).max(80, v("invalid")).nullable()).optional(),
    notes: text(2000).optional(),
    languages: languages.optional(),
    emergencyContacts: emergencyContacts.optional(),
    /** The user account linked to the file (null = none). */
    userId: id.optional(),
  })
  .strip();
type Dates = { startDate?: string | null; trialEndDate?: string | null; contractEndDate?: string | null };
const checkDates = (value: Dates, context: z.RefinementCtx) => {
  for (const key of ["trialEndDate", "contractEndDate"] as const) {
    if (value.startDate && value[key] && (value[key] as string) < value.startDate) context.addIssue({ code: "custom", path: [key], message: v("beforeStart") });
  }
};
export const createEmployeeSchema = employeeFields.extend({ lastName: required(80) }).superRefine(checkDates);
export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;
/** The last day is not here: a departure has its own steps (departureSchema). */
export const updateEmployeeSchema = employeeFields.partial().superRefine(checkDates);
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;

/** What an employee may change in their own file. */
export const updateOwnFileSchema = z.object({ email: email.optional(), phone: phone.optional(), address: address.optional(), emergencyContacts: emergencyContacts.optional() }).strip();
export type UpdateOwnFileInput = z.infer<typeof updateOwnFileSchema>;

export const credentialSchema = z
  .object({
    kind: oneOf(CREDENTIAL_KINDS),
    title: required(160),
    issuer: text(160).optional(),
    reference: text(80).optional(),
    categories: z.array(oneOf(LICENCE_CATEGORIES)).max(LICENCE_CATEGORIES.length).optional(),
    status: oneOf(CREDENTIAL_STATUSES).optional(),
    obtainedOn: day.optional(),
    expiresOn: day.optional(),
    leadDays: z.coerce.number({ message: v("invalid") }).int().min(0, v("invalid")).max(LEAD_DAYS_MAX, v("invalid")).default(CREDENTIAL_LEAD_DAYS),
    notes: text(1000).optional(),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.obtainedOn && value.expiresOn && value.expiresOn < value.obtainedOn) context.addIssue({ code: "custom", path: ["expiresOn"], message: v("beforeStart") });
    if (value.kind === "driving_licence" && !value.categories?.length) context.addIssue({ code: "custom", path: ["categories"], message: v("licenceCategory") });
    if (value.status === "planned" && value.kind !== "training") context.addIssue({ code: "custom", path: ["status"], message: v("invalid") });
  });
export type CredentialInput = z.infer<typeof credentialSchema>;

export const visitSchema = z
  .object({
    kind: oneOf(VISIT_KINDS),
    status: oneOf(VISIT_STATUSES).default("planned"),
    visitDate: requiredDay,
    visitTime: time.optional(),
    provider: text(160).optional(),
    location: text(200).optional(),
    outcome: z.preprocess(blankToNull, oneOf(VISIT_OUTCOMES).nullable()).optional(),
    restrictions: text(1000).optional(),
    nextDueDate: day.optional(),
    notes: text(1000).optional(),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.nextDueDate && value.nextDueDate <= value.visitDate) context.addIssue({ code: "custom", path: ["nextDueDate"], message: v("beforeStart") });
  });
export type VisitInput = z.infer<typeof visitSchema>;

export const accidentSchema = z
  .object({
    status: oneOf(ACCIDENT_STATUSES).default("reported"),
    severity: oneOf(ACCIDENT_SEVERITIES).default("first_aid"),
    occurredOn: requiredDay,
    occurredTime: time.optional(),
    place: text(200).optional(),
    projectId: id.optional(),
    description: required(3000),
    injury: text(500).optional(),
    witnesses: text(500).optional(),
    stoppageFrom: day.optional(),
    stoppageTo: day.optional(),
    declaredOn: day.optional(),
    declarationReference: text(80).optional(),
    notes: text(2000).optional(),
    /** Also records the work stoppage as an approved sickness absence. */
    recordAbsence: z.boolean().optional(),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.stoppageFrom && value.stoppageTo && value.stoppageTo < value.stoppageFrom) context.addIssue({ code: "custom", path: ["stoppageTo"], message: v("beforeStart") });
    if (value.recordAbsence && (!value.stoppageFrom || !value.stoppageTo)) context.addIssue({ code: "custom", path: ["stoppageTo"], message: v("stoppageDates") });
    if (value.declaredOn && value.declaredOn < value.occurredOn) context.addIssue({ code: "custom", path: ["declaredOn"], message: v("beforeStart") });
  });
export type AccidentInput = z.infer<typeof accidentSchema>;

/** An accident told by the employee: the facts only. */
export const ownAccidentSchema = z.object({ occurredOn: requiredDay, occurredTime: time.optional(), projectId: id.optional(), place: text(200).optional(), description: required(3000), injury: text(500).optional(), witnesses: text(500).optional() }).strip();
export type OwnAccidentInput = z.infer<typeof ownAccidentSchema>;

export const employeeAbsenceSchema = z
  .object({ type: oneOf(ABSENCE_TYPES), startDate: requiredDay, endDate: requiredDay })
  .strip()
  .superRefine((value, context) => {
    if (value.endDate < value.startDate) context.addIssue({ code: "custom", path: ["endDate"], message: v("beforeStart") });
  });
export type EmployeeAbsenceInput = z.infer<typeof employeeAbsenceSchema>;

export const hrUploadUrlSchema = z.object({ fileName: required(255), mimeType: required(255), size: z.number({ message: v("invalid") }).int().positive() }).strip();
export const hrDocumentSchema = z
  .object({
    storageKey: required(500),
    fileName: z.string().trim().max(255).optional(),
    mimeType: z.string().trim().max(255).optional(),
    name: text(200).optional(),
    category: oneOf(HR_DOCUMENT_CATEGORIES).default("other"),
    /** Payslips: the month (YYYY-MM). */
    period: month.optional(),
    confidential: z.boolean().optional(),
    visibleToEmployee: z.boolean().optional(),
    relatedType: oneOf(HR_RELATED_TYPES).nullable().optional(),
    relatedId: id.optional(),
  })
  .strip();
export type HrDocumentInput = z.infer<typeof hrDocumentSchema>;
export const ownDocumentSchema = hrDocumentSchema.pick({ storageKey: true, fileName: true, mimeType: true, name: true });
export const hrDocumentUpdateSchema = z.object({ name: required(200).optional(), category: oneOf(HR_DOCUMENT_CATEGORIES).optional(), confidential: z.boolean().optional(), visibleToEmployee: z.boolean().optional() }).strip();
export type HrDocumentUpdate = z.infer<typeof hrDocumentUpdateSchema>;

// ── second part: pay, administrative data, working time, leave rights, expense claims ──

const optionalNumber = (min: number, max: number) => z.preprocess(blankToNull, z.coerce.number({ message: v("invalid") }).min(min, v("invalid")).max(max, v("invalid")).nullable());
/** Euros (« 3 250,50 » or 3250.5) → cents. */
const euros = z.preprocess(
  (value) => (typeof value === "string" ? Number(value.replace(/[\s\u00a0\u202f']/g, "").replace(",", ".") || Number.NaN) : value),
  z.number({ message: v("amount") }).positive(v("amount")).max(10_000_000, v("amount")).transform((value) => Math.round(value * 100))
);

export const employeeAdminSchema = z
  .object({
    taxClass: z.preprocess(blankToNull, oneOf(TAX_CLASSES).nullable()).optional(),
    taxCardNumber: text(60).optional(),
    taxRate: optionalNumber(0, 100).optional(),
    maritalStatus: z.preprocess(blankToNull, oneOf(MARITAL_STATUSES).nullable()).optional(),
    dependentChildren: optionalNumber(0, 30).optional(),
    iban: z.preprocess((value) => (typeof value === "string" ? value.replace(/\s+/g, "").toUpperCase() || null : value), z.string().regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/, v("iban")).nullable()).optional(),
    ademRegistered: z.boolean().optional(),
    ademMeasure: z.preprocess(blankToNull, oneOf(ADEM_MEASURES).nullable()).optional(),
    ademReference: text(80).optional(),
    ademUntil: day.optional(),
    permitType: text(120).optional(),
    permitNumber: text(80).optional(),
    permitExpiresOn: day.optional(),
  })
  .strip();
export type EmployeeAdminInput = z.infer<typeof employeeAdminSchema>;

export const paySchema = z
  .object({ kind: oneOf(PAY_KINDS), label: text(160).optional(), amount: euros, period: oneOf(PAY_PERIODS), startsOn: requiredDay, endsOn: day.optional(), notes: text(1000).optional() })
  .strip()
  .superRefine((value, context) => {
    if (value.endsOn && value.endsOn < value.startsOn) context.addIssue({ code: "custom", path: ["endsOn"], message: v("beforeStart") });
    if (value.kind === "salary" && value.period === "once") context.addIssue({ code: "custom", path: ["period"], message: v("invalid") });
    if (value.kind !== "salary" && !value.label) context.addIssue({ code: "custom", path: ["label"], message: v("required") });
  });
export type PayInput = z.infer<typeof paySchema>;

const requiredTime = z.string({ message: v("time") }).trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, v("time"));
const breakLength = z.coerce.number({ message: v("invalid") }).int(v("invalid")).min(0, v("invalid")).max(600, v("invalid"));
/** `null` = the company's working time. */
export const scheduleSchema = z.object({
  schedule: z
    .array(
      z
        .object({ day: z.number().int().min(1).max(7), start: requiredTime, end: requiredTime, breakMinutes: breakLength.default(0) })
        .strip()
        .refine((row) => minutesOf(row.end) - minutesOf(row.start) > row.breakMinutes, { message: v("scheduleEnd"), path: ["end"] })
    )
    .max(7)
    .refine((rows) => new Set(rows.map((row) => row.day)).size === rows.length, { message: v("invalid") })
    .nullable(),
});
const recordId = z.string({ message: v("required") }).trim().regex(/^[0-9a-fA-F]{24}$/, v("required"));
export const departureSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("record"), lastDay: requiredDay }).strip(),
  z.object({ action: z.literal("cancel") }).strip(),
  z.object({ action: z.literal("close_access") }).strip(),
  z.object({ action: z.literal("item"), itemId: recordId, status: oneOf(RETURN_STATUSES), note: text(300).optional() }).strip(),
  z.object({ action: z.literal("add_item"), label: required(160) }).strip(),
]);
export const leaveRightSchema = z.object({ year: z.coerce.number().int().min(2000).max(2100), days: z.coerce.number({ message: v("invalid") }).min(0, v("invalid")).max(366, v("invalid")), carryOver: z.preprocess((value) => (value === "" ? 0 : value), z.coerce.number({ message: v("invalid") }).min(0, v("invalid")).max(366, v("invalid"))).default(0) }).strip();
export type LeaveRightInput = z.infer<typeof leaveRightSchema>;

/** `from` (action project): all the hours of this clock-in go to the other project, or only those from now on. */
export const clockSchema = z.object({ action: oneOf(CLOCK_ACTIONS), projectId: id.optional(), from: oneOf(["start", "now"]).optional(), note: text(500).optional() }).strip();
export type ClockInput = z.infer<typeof clockSchema>;
export const shiftSchema = z
  .object({ employeeId: z.string({ message: v("required") }).trim().regex(/^[0-9a-fA-F]{24}$/, v("required")), date: requiredDay, start: requiredTime, end: requiredTime, breakMinutes: z.preprocess((value) => (value === "" ? 0 : value), breakLength).default(0), projectId: id.optional(), note: text(500).optional() })
  .strip()
  .superRefine((value, context) => {
    // An end before the start is a night shift, over midnight.
    const span = (minutesOf(value.end) - minutesOf(value.start) + 24 * 60) % (24 * 60);
    if (span <= value.breakMinutes) context.addIssue({ code: "custom", path: ["end"], message: v("scheduleEnd") });
  });
export type ShiftInput = z.infer<typeof shiftSchema>;
export const timeRangeSchema = z
  .object({ from: requiredDay, to: requiredDay })
  .strip()
  .refine((value) => value.from <= value.to && daySpan(value.from, value.to) <= TIME_RANGE_MAX_DAYS, { message: v("range"), path: ["to"] });
export const approveShiftsSchema = z.object({ ids: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/, v("invalid"))).min(1, v("required")).max(500, v("tooMany")), typedHours: oneOf(["add", "replace", "keep"]).optional() }).strip();
export type ApproveShiftsInput = z.infer<typeof approveShiftsSchema>;

export const expenseClaimSchema = z
  .object({
    date: requiredDay,
    /** What is on the receipt, VAT included. */
    amount: euros,
    vatRate: z.coerce.number({ message: v("invalid") }).refine((value) => (EXPENSE_VAT_RATES as readonly number[]).includes(value), { message: v("invalid") }),
    categoryId: z.string({ message: v("required") }).trim().regex(/^[0-9a-fA-F]{24}$/, v("required")),
    description: required(500),
    projectId: id.optional(),
    receipt: z.object({ storageKey: required(500), fileName: required(255), mimeType: required(255) }, { message: v("receipt") }).strip(),
  })
  .strip();
export type ExpenseClaimInput = z.infer<typeof expenseClaimSchema>;
