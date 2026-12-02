import mongoose, { type Model } from "mongoose";

import { EXTERNAL_PARTICIPANT_NAME_MAX, EXTERNAL_PARTICIPANT_ROLES } from "@/lib/media/constants";

/**
 * M06 §4.3: a customer / supplier / architect / subcontractor invited into a project's external threads by magic
 * link. tokenHash = sha256 of a 32-byte random token; the raw token exists only in the email/link. Public-token
 * routes resolve the company ONLY from this record (00-GROUND-RULES §3.9).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ExternalParticipantSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    role: { type: String, enum: EXTERNAL_PARTICIPANT_ROLES, required: true },
    name: { type: String, required: true, trim: true, maxlength: EXTERNAL_PARTICIPANT_NAME_MAX },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, default: null },
    clientId: { type: ObjectId, ref: "Client", default: null },
    supplierId: { type: ObjectId, ref: "Supplier", default: null },
    tokenHash: { type: String, required: true },
    tokenExpiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    lastSeenAt: { type: Date, default: null },
    /** Last digest email sent to this participant (max 1 per 15 min, M06 B6). */
    lastEmailedAt: { type: Date, default: null },
    permissions: {
      canPost: { type: Boolean, default: true },
      canUpload: { type: Boolean, default: true },
      canSeeSharedMedia: { type: Boolean, default: true },
    },
    invitedBy: { type: ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

ExternalParticipantSchema.index({ companyId: 1, projectId: 1 });
ExternalParticipantSchema.index({ tokenHash: 1 }, { unique: true });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ExternalParticipant: Model<any> = mongoose.models.ExternalParticipant || mongoose.model("ExternalParticipant", ExternalParticipantSchema);
export default ExternalParticipant;
