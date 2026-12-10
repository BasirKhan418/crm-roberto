import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const ClientAttachmentSchema = new mongoose.Schema(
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

    clientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Client",
      required: true,
      index: true,
    },

    fileName: {
      type: String,
      required: [true, "File name is required"],
      trim: true,
    },

    fileUrl: {
      type: String,
      required: [true, "File URL is required"],
      trim: true,
    },

    fileType: {
      type: String,
      trim: true,
      default: null,
    },

    fileSize: {
      type: Number,
      default: null,
    },

    s3Key: {
      type: String,
      trim: true,
      default: null,
    },
    // M03 §4.1: the project this record is linked to (same company and same client; POST /api/projects/[id]/links).
    projectId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Project",
      default: null,
    },
    // Garage sector: the client's vehicle this file is about (registration document, damage photo…).
    vehicleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vehicle",
      default: null,
    },
    category: {
      type: String,
      enum: ["registration", "damage_photo", "photo", "inspection", "invoice", "other", null],
      default: null,
    },
  },
  { timestamps: true }
);

ClientAttachmentSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

ClientAttachmentSchema.index({ user: 1, clientId: 1, createdAt: -1 });
ClientAttachmentSchema.index({ companyId: 1, createdAt: -1 });
ClientAttachmentSchema.index({ companyId: 1, projectId: 1 });
ClientAttachmentSchema.index({ companyId: 1, vehicleId: 1 }, { partialFilterExpression: { vehicleId: { $type: "objectId" } } });

export default mongoose.models.ClientAttachment ||
  mongoose.model("ClientAttachment", ClientAttachmentSchema);
