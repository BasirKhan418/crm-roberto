import mongoose from "mongoose";

const ExpenseCategorySchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    nameEn: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    nameFr: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    canonicalKey: {
      type: String,
      trim: true,
      lowercase: true,
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    isEnabled: {
      type: Boolean,
      default: true,
      index: true,
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

ExpenseCategorySchema.index({ companyId: 1, slug: 1 }, { unique: true });
ExpenseCategorySchema.index(
  { companyId: 1, canonicalKey: 1 },
  {
    unique: true,
    // M10/B1: `$ne: ""` is not allowed in a partial index ("Expression not supported in partial index: $not"), so the
    // index was never built. `$gt: ""` keeps the meaning (non-empty strings only) and is a supported operator.
    partialFilterExpression: {
      canonicalKey: { $type: "string", $gt: "" },
    },
  }
);
ExpenseCategorySchema.index({ companyId: 1, isEnabled: 1, sortOrder: 1, name: 1 });

export default
  mongoose.models.ExpenseCategory || mongoose.model("ExpenseCategory", ExpenseCategorySchema);
