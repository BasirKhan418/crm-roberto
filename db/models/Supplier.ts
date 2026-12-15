import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const SupplierSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // Required since M10/B2 (scripts/migrations/20261206-finalize-company-scope.ts verifies no record lacks it).
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true, // M10/B2: closes the M01 transition (every legacy record carries its company)
      default: null,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    // The contact this supplier is also known as (« Contacts & Entreprises »: one company, several roles). null = a
    // plain supplier. contactRoles: the supplier-side roles of that contact (supplier / subcontractor), kept in step by
    // db/repository/contact.ts; a linked supplier without any is no longer bought from and leaves the lists.
    clientId: { type: mongoose.Schema.Types.ObjectId, ref: "Client", default: null },
    contactRoles: { type: [String], default: undefined },

    fullName: {
      type: String,
      required: [true, "Supplier name is required"],
      trim: true,
    },

    contactName: {
      type: String,
      trim: true,
      default: null,
    },

    category: {
      type: String,
      enum: {
        values: ["materials", "logistics", "services", "technology", "other"],
        message: "Invalid supplier category",
      },
      default: "other",
      index: true,
    },

    email: {
      type: String,
      lowercase: true,
      trim: true,
      default: null,
    },

    phone: {
      type: String,
      trim: true,
      default: null,
    },

    streetNumber: {
      type: String,
      trim: true,
      default: null,
    },

    streetName: {
      type: String,
      trim: true,
      default: null,
    },

    address: {
      type: String,
      trim: true,
      default: null,
    },

    postalCode: {
      type: String,
      trim: true,
      default: null,
    },

    city: {
      type: String,
      trim: true,
      default: null,
    },

    country: {
      type: String,
      trim: true,
      default: null,
    },

    companyName: {
      type: String,
      trim: true,
      default: null,
    },

    vatNumber: {
      type: String,
      trim: true,
      default: null,
    },

    iban: {
      type: String,
      trim: true,
      default: null,
    },

    notes: {
      type: String,
      trim: true,
      default: null,
    },

    tags: {
      type: [String],
      enum: {
        values: ['important', 'pending', 'partner'],
        message: 'Invalid supplier tag',
      },
      default: [],
    },
    // M02 §4.2: per-company custom field values { [key]: value } (validated by lib/custom-fields/server.ts).
    customFields: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // M02 §4.4: internal workflow step, ADDITIONAL to any status field (never replaces it).
    workflowStep: {
      type: String,
      default: null,
    },
    workflowHistory: {
      type: [
        {
          _id: false,
          from: { type: String, default: null },
          to: { type: String, required: true },
          by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
          at: { type: Date, default: Date.now },
          comment: { type: String, default: null, maxlength: 1000 },
        },
      ],
      default: [],
    },
  },
  { timestamps: true }
);


SupplierSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

// M02 §4.4: records per workflow step.
SupplierSchema.index({ companyId: 1, workflowStep: 1, updatedAt: -1 });

SupplierSchema.index({
  fullName: "text",
  contactName: "text",
  email: "text",
  phone: "text",
  companyName: "text",
  city: "text",
  country: "text",
});

SupplierSchema.index({ user: 1, createdAt: -1 });
SupplierSchema.index({ user: 1, category: 1, createdAt: -1 });
SupplierSchema.index({ user: 1, tags: 1, createdAt: -1 });
SupplierSchema.index({ companyId: 1, createdAt: -1 });
SupplierSchema.index({ companyId: 1, clientId: 1 }, { partialFilterExpression: { clientId: { $type: "objectId" } } });


SupplierSchema.virtual("timelineNotes", {
  ref: "Note",
  localField: "_id",
  foreignField: "linkedId",
  match: { linkedType: "supplier" },
});

export default mongoose.models.Supplier ||
  mongoose.model("Supplier", SupplierSchema);