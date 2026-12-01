import mongoose, { type InferSchemaType, type Model } from "mongoose";

import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_KEY_PATTERN,
  CUSTOM_FIELD_TYPES,
} from "@/lib/custom-fields/constants";

/** M02 §4.1: per-company custom field definitions. Never hard-deleted (values stay on records). */
const LocalizedRequired = {
  en: { type: String, required: true, trim: true, maxlength: 80 },
  fr: { type: String, required: true, trim: true, maxlength: 80 },
};

const CustomFieldOptionSchema = new mongoose.Schema(
  {
    value: { type: String, required: true, trim: true },
    label: { en: { type: String, trim: true }, fr: { type: String, trim: true } },
    archived: { type: Boolean, default: false },
  },
  { _id: false }
);

const CustomFieldDefinitionSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    entity: { type: String, required: true, enum: CUSTOM_FIELD_ENTITIES },
    key: { type: String, required: true, match: CUSTOM_FIELD_KEY_PATTERN },
    label: LocalizedRequired,
    type: { type: String, required: true, enum: CUSTOM_FIELD_TYPES },
    options: { type: [CustomFieldOptionSchema], default: [] },
    multiple: { type: Boolean, default: false },
    unit: { type: String, default: null, maxlength: 16 },
    allowedUnits: { type: [{ type: String, maxlength: 16 }], default: [] },
    decimals: { type: Number, default: 2, min: 0, max: 3 },
    required: { type: Boolean, default: false },
    helpText: { en: { type: String, default: null }, fr: { type: String, default: null } },
    showInForm: { type: Boolean, default: true },
    showInList: { type: Boolean, default: false },
    filterable: { type: Boolean, default: false },
    showOnPdf: { type: Boolean, default: false },
    includeInExport: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
    archivedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

CustomFieldDefinitionSchema.index({ companyId: 1, entity: 1, key: 1 }, { unique: true, name: "custom_field_company_entity_key" });
CustomFieldDefinitionSchema.index({ companyId: 1, entity: 1, archivedAt: 1, order: 1 }, { name: "custom_field_company_entity_active_order" });

export type CustomFieldDefinitionDocument = InferSchemaType<typeof CustomFieldDefinitionSchema>;

const CustomFieldDefinition =
  (mongoose.models.CustomFieldDefinition as Model<CustomFieldDefinitionDocument>) ||
  mongoose.model<CustomFieldDefinitionDocument>("CustomFieldDefinition", CustomFieldDefinitionSchema);

export default CustomFieldDefinition;
