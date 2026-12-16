import mongoose from "mongoose";

import { PORTAL_CLAIM_RECIPIENTS, PORTAL_KINDS } from "@/lib/garage/portal";

/**
 * Garage sector (automotive requirements §18): a magic-link access to the customer portal ("customer": one contact)
 * or to one insurance claim ("claim": the documents listed in documentIds only). Only the SHA-256 of the token is
 * stored; links are revoked, never deleted (kept for audit). See lib/garage/portal.ts.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const PortalAccessSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true },
    kind: { type: String, enum: PORTAL_KINDS, required: true },
    // customer: the customer; claim: the insurer / expert contact (null for another recipient).
    clientId: { type: ObjectId, ref: "Client", default: null },
    claimId: { type: ObjectId, ref: "InsuranceClaim", default: null },
    recipient: { type: String, enum: [...PORTAL_CLAIM_RECIPIENTS, null], default: null },
    documentIds: { type: [ObjectId], default: [] },
    email: { type: String, default: null, trim: true, lowercase: true, maxlength: 320 },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: ObjectId, ref: "User", default: null },
    lastAccessAt: { type: Date, default: null },
    accessCount: { type: Number, default: 0, min: 0 },
    emailedAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
  },
  { timestamps: true, minimize: false }
);

PortalAccessSchema.index({ tokenHash: 1 }, { unique: true, name: "portal_access_token" });
PortalAccessSchema.index({ companyId: 1, kind: 1, clientId: 1, createdAt: -1 });
PortalAccessSchema.index({ companyId: 1, claimId: 1, createdAt: -1 }, { partialFilterExpression: { claimId: { $type: "objectId" } } });

export type PortalAccessDocument = mongoose.InferSchemaType<typeof PortalAccessSchema> & { _id: mongoose.Types.ObjectId };

export default (mongoose.models.PortalAccess as mongoose.Model<PortalAccessDocument>) || mongoose.model<PortalAccessDocument>("PortalAccess", PortalAccessSchema);
