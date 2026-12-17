import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";
import { CLIENT_ROLES } from "@/lib/clients/roles";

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

    clientType: {
      type: String,
      enum: ["company", "individual"],
      default: "company",
      required: true,
      index: true,
    },

    // Test report v3 I22: maître d'ouvrage, client facturé, architecte, entreprise générale (several allowed).
    roles: {
      type: [{ type: String, enum: CLIENT_ROLES }],
      default: [],
    },

    // Garage sector (automotive requirements §16): the fleet maintenance agreement of a company customer.
    fleetAgreement: {
      type: new mongoose.Schema(
        {
          reference: { type: String, default: null, trim: true, maxlength: 80 },
          startsAt: { type: Date, default: null },
          endsAt: { type: Date, default: null },
          labourDiscountPercent: { type: Number, default: null, min: 0, max: 100 },
          partsDiscountPercent: { type: Number, default: null, min: 0, max: 100 },
          includedServices: { type: String, default: null, trim: true, maxlength: 2000 },
          notes: { type: String, default: null, trim: true, maxlength: 2000 },
          updatedAt: { type: Date, default: null },
          updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        },
        { _id: false }
      ),
      default: null,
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

    // Client report 17 Dec 2026 (R24): job title (fonction / poste) and website of the contact.
    jobTitle: {
      type: String,
      trim: true,
      default: null,
    },

    website: {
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