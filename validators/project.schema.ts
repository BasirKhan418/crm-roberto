/**
 * M03/B1: project validators (API + forms share them). Messages are i18n keys (projects.validation.*).
 */
import { z } from "zod";

import { PROJECT_STATUSES } from "@/lib/projects/status";
import { customFieldsInputSchema } from "@/validators/custom-field.schema";
import { vehicleLinkInputSchema } from "@/validators/vehicle.schema";
import { repairOrderInputSchema } from "@/validators/workshop.schema";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "projects.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const nullableText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());
const nullableDate = z.preprocess(
  (value) => (value === "" ? null : value),
  z.coerce.date({ message: "projects.validation.invalidDate" }).nullable().optional()
);
const nullableAmount = z.preprocess(
  (value) => (value === "" ? null : value),
  z.number({ message: "projects.validation.invalidNumber" }).min(0, "projects.validation.notNegative").max(1_000_000_000).nullable().optional()
);

const siteAddressSchema = z
  .object({
    street: nullableText(200),
    postalCode: nullableText(20),
    city: nullableText(120),
    country: z.preprocess(emptyToNull, z.string().trim().max(2).nullable().optional()),
    notes: nullableText(1000),
  })
  .strip();

const budgetSchema = z.object({ amountExclTax: nullableAmount, estimatedCostExclTax: nullableAmount, hours: nullableAmount }).strip();

const baseFields = {
  name: z.string({ message: "projects.validation.nameRequired" }).trim().min(1, "projects.validation.nameRequired").max(140, "projects.validation.nameTooLong"),
  description: nullableText(5000),
  siteAddress: siteAddressSchema.optional(),
  startDate: nullableDate,
  endDate: nullableDate,
  supervisorId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  // Test report v3 I22: who the chantier's invoices go to (null = the client) and the optional architecte.
  billToClientId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  architectClientId: z.preprocess(emptyToNull, objectId.nullable().optional()),
  teamUserIds: z.array(objectId).max(50, "projects.validation.teamTooLarge").optional(),
  budget: budgetSchema.optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  color: z.preprocess(emptyToNull, z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "projects.validation.invalidColor").nullable().optional()),
  customFields: customFieldsInputSchema,
  // Garage sector: the client's vehicle (repair order) and the mileage at reception.
  ...vehicleLinkInputSchema,
  // Garage sector: priority, diagnosis, arrival / expected completion / pickup and the workshop resource.
  repairOrder: repairOrderInputSchema.nullable().optional(),
};

function datesInOrder(value: { startDate?: Date | null; endDate?: Date | null }, context: z.RefinementCtx) {
  if (value.startDate && value.endDate && value.startDate.getTime() > value.endDate.getTime()) {
    context.addIssue({ code: "custom", path: ["endDate"], message: "projects.validation.endBeforeStart" });
  }
}

/** Create: status, number, companyId, createdBy… are never accepted (stripped). */
export const createProjectSchema = z
  .object({ ...baseFields, clientId: objectId })
  .strip()
  .superRefine(datesInOrder);

/** Update: every field optional; clientId only while nothing is linked (repository, 409 project.clientLocked). */
export const updateProjectSchema = z
  .object({
    ...Object.fromEntries(Object.entries(baseFields).map(([key, schema]) => [key, (schema as z.ZodTypeAny).optional()])),
    name: baseFields.name.optional(),
    clientId: objectId.optional(),
  })
  .strip()
  .superRefine((value, context) => datesInOrder(value as { startDate?: Date | null; endDate?: Date | null }, context));

export const projectStatusSchema = z.object({ to: z.enum(PROJECT_STATUSES, { message: "projects.validation.invalidStatus" }) }).strip();

export const PROJECT_LINK_TYPES = ["quote", "invoice", "expense", "client_attachment"] as const;
export type ProjectLinkType = (typeof PROJECT_LINK_TYPES)[number];
export const projectLinkSchema = z.object({ type: z.enum(PROJECT_LINK_TYPES, { message: "projects.validation.invalidLinkType" }), id: objectId }).strip();

/** Test report v3 I7: also by budget (with projectFinancials only) and by progress. */
export const PROJECT_SORT_FIELDS = ["updatedAt", "startDate", "endDate", "name", "number", "status", "budget", "progress"] as const;

/** List query. `status` accepts repeated params or a comma list. `cf.<key>` filters are parsed separately (M02). */
export const projectListQuerySchema = z
  .object({
    status: z.array(z.enum(PROJECT_STATUSES, { message: "projects.validation.invalidStatus" })).max(6).optional(),
    clientId: objectId.optional(),
    supervisorId: objectId.optional(),
    memberId: objectId.optional(),
    search: z.string().trim().max(100, "projects.validation.searchTooLong").optional(),
    dateFrom: z.coerce.date({ message: "projects.validation.invalidDate" }).optional(),
    dateTo: z.coerce.date({ message: "projects.validation.invalidDate" }).optional(),
    sortBy: z.enum(PROJECT_SORT_FIELDS).default("updatedAt"),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip();

/** URLSearchParams → plain object for projectListQuerySchema (repeated / comma-separated status). */
export function projectListQueryInput(params: URLSearchParams): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const [key, value] of params.entries()) {
    if (key === "status" || key.startsWith("cf.") || key === "workflowStep") continue;
    if (value !== "") input[key] = value;
  }
  const statuses = params.getAll("status").flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
  if (statuses.length > 0) input.status = statuses;
  return input;
}

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof createProjectSchema> extends infer T ? Partial<T> : never;
export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;
