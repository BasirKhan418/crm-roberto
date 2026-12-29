/**
 * Human resources (client request 29 Dec 2026): validators of the HR and self-service routes. Messages are i18n keys
 * (hr.validation.*). companyId, the employee of a self route and every « notified » mark are never read from the body.
 */
import { z } from "zod";

import {
  ACCIDENT_SEVERITIES,
  ACCIDENT_STATUSES,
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
  VISIT_KINDS,
  VISIT_OUTCOMES,
  VISIT_STATUSES,
} from "@/lib/hr/constants";
import { ABSENCE_TYPES } from "@/lib/absences/constants";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { isDayString } from "@/lib/planning/constants";

const v = (key: string) => i18nKey(`hr.validation.${key}`);
const blankToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const text = (max: number) => z.preprocess(blankToNull, z.string({ message: v("invalid") }).trim().max(max, v("tooLong")).nullable());
const required = (max: number) => z.string({ message: v("required") }).trim().min(1, v("required")).max(max, v("tooLong"));
const requiredDay = z.string({ message: v("dateRequired") }).trim().refine(isDayString, { message: v("dateRequired") });
const day = z.preprocess(blankToNull, z.string().trim().refine(isDayString, { message: v("date") }).nullable());
const time = z.preprocess(blankToNull, z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, v("time")).nullable());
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
export const createEmployeeSchema = employeeFields.superRefine(checkDates);
export type CreateEmployeeInput = z.infer<typeof createEmployeeSchema>;
/** `leftAt`: the day the person left the company; null brings the file back. */
export const updateEmployeeSchema = employeeFields.partial().extend({ leftAt: day.optional() }).superRefine(checkDates);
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
export const ownAccidentSchema = z.object({ occurredOn: requiredDay, occurredTime: time.optional(), place: text(200).optional(), description: required(3000), injury: text(500).optional(), witnesses: text(500).optional() }).strip();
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
