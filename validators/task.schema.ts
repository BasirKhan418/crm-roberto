/**
 * M03/B2: task validators (API + forms share them). Messages are i18n keys (tasks.validation.*).
 */
import { z } from "zod";

import { TASK_CHECKLIST_LIMIT, TASK_PRIORITIES, TASK_RELATED_TYPES, TASK_STATUSES } from "@/lib/tasks/constants";
import { customFieldsInputSchema } from "@/validators/custom-field.schema";

const objectId = z.string().trim().regex(/^[0-9a-fA-F]{24}$/, "tasks.validation.invalidId");
const emptyToNull = (value: unknown) => (typeof value === "string" && value.trim() === "" ? null : value);
const nullableId = z.preprocess(emptyToNull, objectId.nullable().optional());
const nullableDate = z.preprocess(
  (value) => (value === "" ? null : value),
  z.coerce.date({ message: "tasks.validation.invalidDate" }).nullable().optional()
);

const checklistItemSchema = z
  .object({
    label: z.string().trim().min(1, "tasks.validation.checklistLabelRequired").max(200, "tasks.validation.checklistLabelTooLong"),
    done: z.boolean().optional().default(false),
  })
  .strip();

const baseFields = {
  title: z.string({ message: "tasks.validation.titleRequired" }).trim().min(1, "tasks.validation.titleRequired").max(200, "tasks.validation.titleTooLong"),
  description: z.preprocess(emptyToNull, z.string().trim().max(5000, "tasks.validation.descriptionTooLong").nullable().optional()),
  priority: z.enum(TASK_PRIORITIES, { message: "tasks.validation.invalidPriority" }).optional(),
  assigneeId: nullableId,
  projectId: nullableId,
  relatedType: z.preprocess(emptyToNull, z.enum(TASK_RELATED_TYPES, { message: "tasks.validation.invalidRelatedType" }).nullable().optional()),
  relatedId: nullableId,
  dueDate: nullableDate,
  startDate: nullableDate,
  checklist: z.array(checklistItemSchema).max(TASK_CHECKLIST_LIMIT, "tasks.validation.checklistTooLong").optional(),
  customFields: customFieldsInputSchema,
};

type DatedRelated = { startDate?: Date | null; dueDate?: Date | null; relatedType?: string | null; relatedId?: string | null };

function refineTask(value: DatedRelated, context: z.RefinementCtx) {
  if (value.startDate && value.dueDate && value.startDate.getTime() > value.dueDate.getTime()) {
    context.addIssue({ code: "custom", path: ["dueDate"], message: "tasks.validation.dueBeforeStart" });
  }
  // relatedType and relatedId go together; clearing one (null) clears both.
  const hasType = (value.relatedType ?? null) !== null;
  const hasId = (value.relatedId ?? null) !== null;
  if (hasType !== hasId && !(value.relatedType === null || value.relatedId === null)) {
    context.addIssue({ code: "custom", path: [hasType ? "relatedId" : "relatedType"], message: "tasks.validation.relatedIncomplete" });
  }
}

/** Create: status is always "todo"; companyId, createdBy, delegation, comments… are never accepted (stripped). */
export const createTaskSchema = z.object(baseFields).strip().superRefine(refineTask);

/** Update: every field optional. Status changes go through POST /status, assignment changes by others through /delegate. */
export const updateTaskSchema = z
  .object({
    ...Object.fromEntries(Object.entries(baseFields).map(([key, schema]) => [key, (schema as z.ZodTypeAny).optional()])),
    title: baseFields.title.optional(),
  })
  .strip()
  .superRefine((value, context) => refineTask(value as DatedRelated, context));

export const taskStatusSchema = z.object({ to: z.enum(TASK_STATUSES, { message: "tasks.validation.invalidStatus" }) }).strip();

export const delegateTaskSchema = z
  .object({
    toUserId: objectId,
    note: z.preprocess(emptyToNull, z.string().trim().max(500, "tasks.validation.noteTooLong").nullable().optional()),
  })
  .strip();

export const taskCommentSchema = z
  .object({
    body: z.string({ message: "tasks.validation.commentRequired" }).trim().min(1, "tasks.validation.commentRequired").max(4000, "tasks.validation.commentTooLong"),
  })
  .strip();

export const TASK_SORT_FIELDS = ["dueDate", "updatedAt", "createdAt", "title"] as const;

const csvEnumArray = <T extends readonly [string, ...string[]]>(values: T, message: string) => z.array(z.enum(values, { message })).max(values.length).optional();

/** List query. `status` / `priority` accept repeated params or a comma list; assigneeId accepts "me". */
export const taskListQuerySchema = z
  .object({
    assigneeId: z.union([z.literal("me"), z.literal("none"), objectId]).optional(),
    status: csvEnumArray(TASK_STATUSES, "tasks.validation.invalidStatus"),
    priority: csvEnumArray(TASK_PRIORITIES, "tasks.validation.invalidPriority"),
    projectId: objectId.optional(),
    relatedType: z.enum(TASK_RELATED_TYPES, { message: "tasks.validation.invalidRelatedType" }).optional(),
    relatedId: objectId.optional(),
    dueBefore: z.coerce.date({ message: "tasks.validation.invalidDate" }).optional(),
    dueAfter: z.coerce.date({ message: "tasks.validation.invalidDate" }).optional(),
    overdue: z.enum(["true", "false"]).transform((value) => value === "true").optional(),
    search: z.string().trim().max(100, "tasks.validation.searchTooLong").optional(),
    sortBy: z.enum(TASK_SORT_FIELDS).default("dueDate"),
    sortOrder: z.enum(["asc", "desc"]).default("asc"),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).default(20).transform((value) => Math.min(value, 100)),
  })
  .strip()
  .superRefine((value, context) => {
    if (Boolean(value.relatedType) !== Boolean(value.relatedId)) {
      context.addIssue({ code: "custom", path: [value.relatedType ? "relatedId" : "relatedType"], message: "tasks.validation.relatedIncomplete" });
    }
  });

/** URLSearchParams → plain object for taskListQuerySchema (repeated / comma-separated status and priority). */
export function taskListQueryInput(params: URLSearchParams): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const [key, value] of params.entries()) {
    if (key === "status" || key === "priority" || key.startsWith("cf.") || key === "workflowStep") continue;
    if (value !== "") input[key] = value;
  }
  for (const key of ["status", "priority"] as const) {
    const values = params.getAll(key).flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
    if (values.length > 0) input[key] = values;
  }
  return input;
}

/** Supervision period (default: the last 7 days up to now). Max 366 days. */
export const taskSupervisionQuerySchema = z
  .object({
    from: z.coerce.date({ message: "tasks.validation.invalidDate" }).optional(),
    to: z.coerce.date({ message: "tasks.validation.invalidDate" }).optional(),
  })
  .strip()
  .superRefine((value, context) => {
    if (value.from && value.to) {
      if (value.from.getTime() > value.to.getTime()) context.addIssue({ code: "custom", path: ["to"], message: "tasks.validation.periodInvalid" });
      else if (value.to.getTime() - value.from.getTime() > 366 * 24 * 60 * 60 * 1000) {
        context.addIssue({ code: "custom", path: ["to"], message: "tasks.validation.periodTooLong" });
      }
    }
  });

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = Partial<CreateTaskInput>;
export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
