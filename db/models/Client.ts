import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const AddressDetailsSchema = new mongoose.Schema(
  {
    streetNumber: { type: String, trim: true, default: null },
    streetName: { type: String, trim: true, default: null },
    postalCode: { type: String, trim: true, default: null },
    city: { type: String, trim: true, default: null },
    country: { type: String, trim: true, default: null },
  },
  { _id: false }
);

const ClientSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // M10/B2: NOT required yet on Client only: tests/integration/migrations/backfill-company-id.test.ts:100 (frozen)
    // creates a pre-M01 client for a user without a company through the model. Every other legacy model requires it;
    // scripts/migrations/20261206-finalize-company-scope.ts refuses while any client lacks it. Pending the lead/user.
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      default: null,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    clientType: {
      type: String,
      enum: ["company", "individual"],
      default: "company",
      required: true,
      index: true,
    },

    fullName: {
      type: String,
      required: [true, "Client name is required"],
      trim: true,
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

    address: {
      type: String,
      trim: true,
      default: null,
    },

    addressDetails: {
      type: AddressDetailsSchema,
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

    rcsNumber: {
      type: String,
      trim: true,
      default: null,
    },

    businessAuthorizationNumber: {
      type: String,
      trim: true,
      default: null,
    },

    matriculeNumber: {
      type: String,
      trim: true,
      default: null,
    },

    title: {
      type: String,
      trim: true,
      default: null,
    },

    firstName: {
      type: String,
      trim: true,
      default: null,
    },

    lastName: {
      type: String,
      trim: true,
      default: null,
    },

    bankName: {
      type: String,
      trim: true,
      default: null,
    },

    iban: {
      type: String,
      trim: true,
      default: null,
    },

    responsibleEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: null,
    },

    billingEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: null,
    },

    billingAddress: {
      type: String,
      trim: true,
      default: null,
    },

    companyPhone: {
      type: String,
      trim: true,
      default: null,
    },

    privatePhone: {
      type: String,
      trim: true,
      default: null,
    },

    mobilePhone: {
      type: String,
      trim: true,
      default: null,
    },

    additionalDescription: {
      type: String,
      trim: true,
      default: null,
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

ClientSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

// M02 §4.4: records per workflow step.
ClientSchema.index({ companyId: 1, workflowStep: 1, updatedAt: -1 });

ClientSchema.index({
  fullName: "text",
  email: "text",
  phone: "text",
  companyName: "text",
  firstName: "text",
  lastName: "text",
});

ClientSchema.index({ user: 1, createdAt: -1 });
ClientSchema.index({ companyId: 1, createdAt: -1 });


ClientSchema.virtual("notes", {
  ref: "Note",
  localField: "_id",
  foreignField: "linkedId",
  match: { linkedType: "client" },
});

export default mongoose.models.Client ||
  mongoose.model("Client", ClientSchema);