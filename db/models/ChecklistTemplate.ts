import mongoose, { type Model } from "mongoose";

import { CHECKLIST_CATEGORIES, CHECKLIST_LABEL_MAX, CHECKLIST_TEMPLATE_NAME_MAX } from "@/lib/checklists/constants";

/**
 * M05 §4.3: a company's checklist template (items per category). The default "Site preparation" template is created
 * on first use per company (idempotent, M05/B3). Archived templates are kept (existing checklists copied their items).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const TemplateItemSchema = new mongoose.Schema(
  {
    itemId: { type: String, required: true },
    category: { type: String, enum: CHECKLIST_CATEGORIES, required: true },
    label: { type: String, required: true, maxlength: CHECKLIST_LABEL_MAX },
    required: { type: Boolean, default: true },
  },
  { _id: false }
);

const ChecklistTemplateSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    name: { type: String, required: true, maxlength: CHECKLIST_TEMPLATE_NAME_MAX, trim: true },
    items: { type: [TemplateItemSchema], default: [] },
    isDefault: { type: Boolean, default: false },
    archivedAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", default: null },
    updatedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

ChecklistTemplateSchema.index({ companyId: 1, archivedAt: 1 });
// One default template per company: concurrent "first use" seeding cannot create two.
ChecklistTemplateSchema.index({ companyId: 1, isDefault: 1 }, { unique: true, name: "checklist_template_one_default", partialFilterExpression: { isDefault: true } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ChecklistTemplate: Model<any> = mongoose.models.ChecklistTemplate || mongoose.model("ChecklistTemplate", ChecklistTemplateSchema);
export default ChecklistTemplate;
