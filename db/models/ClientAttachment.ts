import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const ClientAttachmentSchema = new mongoose.Schema(
  {
    // M01: the company this record belongs to (owner field below stays "created by").
    // Not required during the transition; M10 makes it required after production verification.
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
  },
  { timestamps: true }
);

ClientAttachmentSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

ClientAttachmentSchema.index({ user: 1, clientId: 1, createdAt: -1 });
ClientAttachmentSchema.index({ companyId: 1, createdAt: -1 });

export default mongoose.models.ClientAttachment ||
  mongoose.model("ClientAttachment", ClientAttachmentSchema);
