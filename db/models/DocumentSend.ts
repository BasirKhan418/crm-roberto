import mongoose, { type Model } from "mongoose";

import { SEND_DOC_TYPES } from "@/lib/send/recipients";

/**
 * Client spec 21 Dec 2026 §1.3 (G3): one send of a document through the multi-recipient window — to whom
 * (1 main recipient « À » + any number of « Cc »), when, by whom, and per recipient whether the e-mail was opened
 * (1×1 image of /api/public/mail-open/[token], or the signing / PDF link). Reminders read the last send to go back
 * to the same people. Only the SHA-256 hash of each recipient token is stored.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const RecipientSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
    role: { type: String, enum: ["to", "cc"], required: true },
    tokenHash: { type: String, required: true },
    openedAt: { type: Date, default: null },
    lastOpenedAt: { type: Date, default: null },
    openCount: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const DocumentSendSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    docType: { type: String, enum: SEND_DOC_TYPES, required: true },
    docId: { type: ObjectId, required: true },
    /** The document number at send time (history readable after a renumbering / deletion). */
    docNumber: { type: String, default: null, maxlength: 80 },
    status: { type: String, enum: ["pending", "sent", "failed"], default: "pending" },
    sentAt: { type: Date, default: () => new Date() },
    sentBy: { type: ObjectId, ref: "User", default: null },
    subject: { type: String, default: null, maxlength: 500 },
    recipients: { type: [RecipientSchema], default: [] },
    attachments: { type: [{ name: { type: String, maxlength: 255 }, kind: { type: String, maxlength: 40 }, storageKey: { type: String, default: null }, mimeType: { type: String, default: null } }], default: [] },
    error: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true, minimize: false }
);

DocumentSendSchema.index({ companyId: 1, docType: 1, docId: 1, sentAt: -1 });
DocumentSendSchema.index({ "recipients.tokenHash": 1 });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DocumentSend: Model<any> = mongoose.models.DocumentSend || mongoose.model("DocumentSend", DocumentSendSchema);
export default DocumentSend;
