import mongoose from "mongoose";

import { companyIdFromOwnerPlugin } from "./plugins/company-id-from-owner";

const InteractionSchema = new mongoose.Schema(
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

    type: {
      type: String,
      required: true,
      enum: ["call", "meeting", "email", "discussion"],
    },

    title: {
      type: String,
      required: [true, "Interaction title is required"],
      trim: true,
    },

    notes: {
      type: String,
      trim: true,
      default: null,
    },

    date: {
      type: Date,
      required: true,
    },

    followUpDate: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

InteractionSchema.plugin(companyIdFromOwnerPlugin, { ownerField: "user" });

InteractionSchema.index({ user: 1, clientId: 1, date: -1 });
InteractionSchema.index({ companyId: 1, createdAt: -1 });
// M03/B3: calendar feed (follow-up dates).
InteractionSchema.index({ companyId: 1, followUpDate: 1 });

export default mongoose.models.Interaction ||
  mongoose.model("Interaction", InteractionSchema);
