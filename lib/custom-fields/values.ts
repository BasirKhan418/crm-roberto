/**
 * M02/B2: pure helpers for custom field values (no DB, safe on the client).
 *  - buildValueSchema: Zod schema for record.customFields from the company's definitions.
 *  - formatCustomValue: display string in a locale (lists, PDFs, exports).
 *  - buildCustomFieldFilter: query-string value → Mongo condition on "customFields.<key>".
 */
import dayjs from "dayjs";
import { z } from "zod";

import { roundToDecimals } from "@/lib/money";

import {
  MAX_TEXT_FILTER_LENGTH,
  MAX_TEXT_VALUE_LENGTH,
  type AmountUnitValue,
  type CustomFieldDefinitionLike,
  type CustomFieldValue,
  type CustomFieldValues,
} from "./constants";

export type CustomFieldLocale = "en" | "fr";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isArchived(def: CustomFieldDefinitionLike): boolean {
  return Boolean(def.archivedAt);
}

/** Option values a NEW value may use: active options, plus the record's current value(s) for archived ones. */
function allowedOptionValues(def: CustomFieldDefinitionLike, existing: CustomFieldValue | undefined): Set<string> {
  const allowed = new Set((def.options ?? []).filter((option) => !option.archived).map((option) => option.value));
  const current = Array.isArray(existing) ? existing : typeof existing === "string" ? [existing] : [];
  const known = new Set((def.options ?? []).map((option) => option.value));
  for (const value of current) {
    if (known.has(value)) allowed.add(value);
  }
  return allowed;
}

export function allowedUnitsOf(def: CustomFieldDefinitionLike): string[] {
  const units = [...(def.allowedUnits ?? [])];
  if (def.unit && !units.includes(def.unit)) units.unshift(def.unit);
  return units;
}

function numberSchema(decimals: number) {
  return z
    .number({ message: "customFields.invalidNumber" })
    .finite("customFields.invalidNumber")
    .transform((value) => roundToDecimals(value, decimals));
}

function valueSchemaFor(def: CustomFieldDefinitionLike, existing: CustomFieldValue | undefined): z.ZodTypeAny {
  const decimals = def.decimals ?? 2;
  switch (def.type) {
    case "text": {
      const base = z.string({ message: "customFields.invalidText" }).trim().max(MAX_TEXT_VALUE_LENGTH, "customFields.textTooLong");
      return def.required ? base.min(1, "customFields.required") : base.transform((value) => (value === "" ? null : value));
    }
    case "number":
      return numberSchema(decimals);
    case "date":
      return z.string({ message: "customFields.invalidDate" }).refine(isIsoDate, "customFields.invalidDate");
    case "boolean":
      return z.boolean({ message: "customFields.invalidBoolean" });
    case "list": {
      const allowed = allowedOptionValues(def, existing);
      const option = z.string({ message: "customFields.invalidOption" }).refine((value) => allowed.has(value), "customFields.invalidOption");
      if (def.multiple) {
        const list = z
          .array(option, { message: "customFields.invalidOption" })
          .refine((values) => new Set(values).size === values.length, "customFields.duplicateOption");
        return def.required ? list.min(1, "customFields.required") : list;
      }
      return option;
    }
    case "amount_unit": {
      const units = allowedUnitsOf(def);
      return z
        .object(
          {
            value: numberSchema(decimals),
            unit: z
              .string({ message: "customFields.invalidUnit" })
              .optional()
              .refine((unit) => unit === undefined || units.includes(unit), "customFields.invalidUnit"),
          },
          { message: "customFields.invalidAmount" }
        )
        .transform((value): AmountUnitValue => ({ value: value.value, unit: value.unit ?? def.unit ?? units[0] ?? "" }));
    }
    default:
      return z.never();
  }
}

/**
 * Zod object schema for `record.customFields`.
 * - Only ACTIVE definitions are validated; unknown keys (and archived definitions' keys) are stripped.
 * - `existing` (the record's current values) lets an archived list option stay on the record.
 * - Required fields must be present and non-null; optional fields accept null/undefined.
 */
export function buildValueSchema(definitions: CustomFieldDefinitionLike[], existing: CustomFieldValues = {}) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const def of definitions) {
    if (isArchived(def)) continue;
    const schema = valueSchemaFor(def, existing[def.key]);
    shape[def.key] = def.required
      ? z
          .unknown()
          .refine((value) => value !== null && value !== undefined, { message: "customFields.required", abort: true })
          .pipe(schema as z.ZodType<unknown, any>) // eslint-disable-line @typescript-eslint/no-explicit-any
      : schema.nullable().optional();
  }
  return z.object(shape);
}

// ── formatting ───────────────────────────────────────────────────────────────

const NUMBER_LOCALE: Record<CustomFieldLocale, string> = { en: "en-GB", fr: "fr-FR" };

function formatNumber(value: number, decimals: number, locale: CustomFieldLocale): string {
  return new Intl.NumberFormat(NUMBER_LOCALE[locale], { minimumFractionDigits: 0, maximumFractionDigits: decimals }).format(value);
}

export function optionLabel(def: CustomFieldDefinitionLike, value: string, locale: CustomFieldLocale): string {
  const option = (def.options ?? []).find((item) => item.value === value);
  return option?.label?.[locale]?.trim() || option?.label?.en?.trim() || value;
}

/** Display string for a stored value ("" when empty). Never throws on malformed stored data. */
export function formatCustomValue(def: CustomFieldDefinitionLike, value: unknown, locale: CustomFieldLocale): string {
  if (value === null || value === undefined || value === "") return "";
  const decimals = def.decimals ?? 2;
  switch (def.type) {
    case "text":
      return String(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? formatNumber(value, decimals, locale) : "";
    case "date": {
      if (typeof value !== "string" || !isIsoDate(value)) return "";
      return locale === "fr" ? dayjs(value).format("DD/MM/YYYY") : dayjs(value).format("D MMM YYYY");
    }
    case "boolean":
      if (typeof value !== "boolean") return "";
      return locale === "fr" ? (value ? "Oui" : "Non") : value ? "Yes" : "No";
    case "list": {
      const values = Array.isArray(value) ? value : [value];
      return values
        .filter((item): item is string => typeof item === "string")
        .map((item) => optionLabel(def, item, locale))
        .join(", ");
    }
    case "amount_unit": {
      if (!value || typeof value !== "object") return "";
      const amount = (value as Partial<AmountUnitValue>).value;
      const unit = (value as Partial<AmountUnitValue>).unit ?? def.unit ?? "";
      if (typeof amount !== "number" || !Number.isFinite(amount)) return "";
      return `${formatNumber(amount, decimals, locale)}${unit ? ` ${unit}` : ""}`;
    }
    default:
      return "";
  }
}

// ── filtering ────────────────────────────────────────────────────────────────

/** Escapes every RegExp metacharacter so user text is matched literally. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Raw query values of one custom field: cf.<key>=…, cf.<key>.min=…, cf.<key>.max=… */
export type CustomFieldFilterInput = { eq?: unknown; min?: unknown; max?: unknown };

export type CustomFieldFilterResult =
  | { ok: true; condition: Record<string, unknown> }
  | { ok: false; message: string };

const filterText = z.string().trim().min(1).max(MAX_TEXT_FILTER_LENGTH);
const filterNumber = z
  .string()
  .trim()
  .regex(/^-?\d+(\.\d+)?$/)
  .transform(Number);
const filterDate = z.string().trim().refine(isIsoDate);
const filterBoolean = z.enum(["true", "false"]).transform((value) => value === "true");

function fail(): CustomFieldFilterResult {
  return { ok: false, message: "customFields.invalidFilter" };
}

function range<T>(schema: z.ZodType<T>, input: CustomFieldFilterInput): { ok: true; cond: Record<string, T> } | { ok: false } {
  const cond: Record<string, T> = {};
  if (input.eq !== undefined) {
    const parsed = schema.safeParse(input.eq);
    if (!parsed.success) return { ok: false };
    return { ok: true, cond: { $eq: parsed.data } as Record<string, T> };
  }
  if (input.min !== undefined) {
    const parsed = schema.safeParse(input.min);
    if (!parsed.success) return { ok: false };
    cond.$gte = parsed.data;
  }
  if (input.max !== undefined) {
    const parsed = schema.safeParse(input.max);
    if (!parsed.success) return { ok: false };
    cond.$lte = parsed.data;
  }
  return Object.keys(cond).length > 0 ? { ok: true, cond } : { ok: false };
}

/**
 * Builds the Mongo condition for one filterable definition. Values must be strings (query params);
 * anything else (e.g. an injected {"$gt":""} object) is rejected. Only callers that already checked
 * `def.filterable` for THIS company's definitions may pass a definition here.
 */
export function buildCustomFieldFilter(def: CustomFieldDefinitionLike, input: CustomFieldFilterInput): CustomFieldFilterResult {
  const path = `customFields.${def.key}`;
  const hasRange = input.min !== undefined || input.max !== undefined;
  switch (def.type) {
    case "text": {
      if (hasRange) return fail();
      const parsed = filterText.safeParse(input.eq);
      if (!parsed.success) return fail();
      return { ok: true, condition: { [path]: { $regex: escapeRegex(parsed.data), $options: "i" } } };
    }
    case "number": {
      const result = range(filterNumber, input);
      return result.ok ? { ok: true, condition: { [path]: result.cond } } : fail();
    }
    case "amount_unit": {
      const result = range(filterNumber, input);
      return result.ok ? { ok: true, condition: { [`${path}.value`]: result.cond } } : fail();
    }
    case "date": {
      const result = range(filterDate, input);
      return result.ok ? { ok: true, condition: { [path]: result.cond } } : fail();
    }
    case "list": {
      if (hasRange) return fail();
      const parsed = z.string().trim().min(1).max(500).safeParse(input.eq);
      if (!parsed.success) return fail();
      const known = new Set((def.options ?? []).map((option) => option.value));
      const values = parsed.data.split(",").map((value) => value.trim()).filter(Boolean);
      if (values.length === 0 || values.some((value) => !known.has(value))) return fail();
      return { ok: true, condition: { [path]: { $in: values } } };
    }
    case "boolean": {
      if (hasRange) return fail();
      const parsed = filterBoolean.safeParse(input.eq);
      return parsed.success ? { ok: true, condition: { [path]: parsed.data } } : fail();
    }
    default:
      return fail();
  }
}
