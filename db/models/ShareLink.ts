import mongoose, { type Model } from "mongoose";

import { SHARE_RESOURCE_TYPES } from "@/lib/share/token";

/**
 * M03 §4.4: a secure, expiring public link to one file (a document version, or a quote/invoice PDF generated on
 * download). Only the SHA-256 hash of the token is stored. Links are never deleted (kept for audit).
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ShareLinkSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    resourceType: { type: String, enum: SHARE_RESOURCE_TYPES, required: true },
    resourceId: { type: ObjectId, required: true },
    documentVersionId: { type: ObjectId, default: null },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: ObjectId, ref: "User", default: null },
    maxDownloads: { type: Number, default: null, min: 1 },
    downloadCount: { type: Number, default: 0, min: 0 },
    lastAccessAt: { type: Date, default: null },
    createdBy: { type: ObjectId, ref: "User", required: true },
    recipientNote: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true, minimize: false }
);

ShareLinkSchema.index({ companyId: 1, resourceType: 1, resourceId: 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ShareLink: Model<any> = mongoose.models.ShareLink || mongoose.model("ShareLink", ShareLinkSchema);
export default ShareLink;
