/**
 * M02 §4.1 custom-field constants. Pure (no mongoose import) so client components can use them.
 */
/** Append-only. "vehicle": garages only (industry capability "vehicles"). */
export const CUSTOM_FIELD_ENTITIES = ["client", "supplier", "catalogue", "quote", "invoice", "project", "task", "vehicle"] as const;
export const CUSTOM_FIELD_TYPES = ["text", "number", "date", "list", "boolean", "amount_unit"] as const;
export const CUSTOM_FIELD_KEY_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
/** Entities whose documents have a PDF (M02 §4.1 showOnPdf: quote/invoice/project only). */
export const CUSTOM_FIELD_PDF_ENTITIES = ["quote", "invoice", "project"] as const;
export const MAX_ACTIVE_CUSTOM_FIELDS_PER_ENTITY = 50;
export const MAX_TEXT_VALUE_LENGTH = 2000;
export const MAX_TEXT_FILTER_LENGTH = 100;

export type CustomFieldEntity = (typeof CUSTOM_FIELD_ENTITIES)[number];
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

/** Role-matrix module that owns each entity's records (forms need definitions with only this module's view). */
export const CUSTOM_FIELD_ENTITY_MODULE = {
  client: "clients",
  supplier: "suppliers",
  catalogue: "catalogue",
  quote: "quotes",
  invoice: "invoices",
  project: "projects",
  task: "tasks",
  // A vehicle is part of the customer record (same permissions as the vehicles pages).
  vehicle: "clients",
} as const satisfies Record<CustomFieldEntity, string>;

export type LocalizedText = { en?: string | null; fr?: string | null };

export type CustomFieldOption = {
  value: string;
  label?: LocalizedText | null;
  archived?: boolean;
};

/** Plain shape of a definition as stored / returned by the API (lean document or JSON). */
export type CustomFieldDefinitionLike = {
  _id?: unknown;
  entity: CustomFieldEntity;
  key: string;
  label: { en: string; fr: string };
  type: CustomFieldType;
  options?: CustomFieldOption[];
  multiple?: boolean;
  unit?: string | null;
  allowedUnits?: string[];
  decimals?: number;
  required?: boolean;
  helpText?: LocalizedText | null;
  showInForm?: boolean;
  showInList?: boolean;
  filterable?: boolean;
  showOnPdf?: boolean;
  includeInExport?: boolean;
  order?: number;
  archivedAt?: Date | string | null;
};

export type AmountUnitValue = { value: number; unit: string };
export type CustomFieldValue = string | number | boolean | string[] | AmountUnitValue | null;
export type CustomFieldValues = Record<string, CustomFieldValue>;
