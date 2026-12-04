import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const NoteSchema = new mongoose.Schema(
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

    title: {
      type: String,
      required: [true, "Note title is required"],
      trim: true,
    },

    description: {
      type: String,
      required: [true, "Note description is required"],
      trim: true,
    },

    linkedType: {
      type: String,
      required: true,
      enum: ["client", "supplier"],
    },

    linkedId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      ref: function (this: { linkedType: "client" | "supplier" }) {
        return this.linkedType === "client" ? "Client" : "Supplier";
      },
    },

    followUpDate: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

NoteSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

NoteSchema.index({ user: 1, createdAt: -1 });

NoteSchema.index({ followUpDate: 1 });

NoteSchema.index({ title: "text", description: "text" });
NoteSchema.index({ companyId: 1, createdAt: -1 });

export default mongoose.models.Note ||
  mongoose.model("Note", NoteSchema);