import mongoose, { type Model } from "mongoose";

import { MESSAGE_AUTHOR_TYPES, MESSAGE_BODY_MAX, MESSAGE_KINDS, TRANSCRIPT_STATUSES } from "@/lib/media/constants";

/**
 * M06 §4.3: a message of a project thread (pattern of TicketMessage, not reusing it). Attachments are private
 * (storage area "chat"); responses never contain storage keys.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const MessageAttachmentSchema = new mongoose.Schema(
  {
    storageKey: { type: String, required: true },
    originalName: { type: String, default: null },
    mimeType: { type: String, default: null },
    sizeBytes: { type: Number, default: null },
    durationSec: { type: Number, default: null },
    thumbnailKey: { type: String, default: null },
  },
  { _id: false }
);

const ReadMarkSchema = new mongoose.Schema(
  {
    userId: { type: ObjectId, ref: "User", default: null },
    externalParticipantId: { type: ObjectId, ref: "ExternalParticipant", default: null },
    at: { type: Date, default: () => new Date() },
  },
  { _id: false }
);

const ProjectMessageSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    threadId: { type: ObjectId, ref: "ProjectThread", required: true },
    author: {
      type: { type: String, enum: MESSAGE_AUTHOR_TYPES, required: true },
      userId: { type: ObjectId, ref: "User", default: null },
      externalParticipantId: { type: ObjectId, ref: "ExternalParticipant", default: null },
      displayName: { type: String, default: null },
    },
    kind: { type: String, enum: MESSAGE_KINDS, default: "text" },
    body: { type: String, default: "", maxlength: MESSAGE_BODY_MAX },
    attachments: { type: [MessageAttachmentSchema], default: [] },
    mediaIds: [{ type: ObjectId, ref: "ProjectMedia" }],
    transcript: {
      text: { type: String, default: null },
      status: { type: String, enum: TRANSCRIPT_STATUSES, default: "none" },
      language: { type: String, default: null },
    },
    readBy: { type: [ReadMarkSchema], default: [] },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

ProjectMessageSchema.index({ companyId: 1, threadId: 1, createdAt: 1 });
ProjectMessageSchema.index({ companyId: 1, projectId: 1, createdAt: -1 });
// M06/B5: project timeline (cursor (createdAt, _id) desc, served without a SORT stage).
ProjectMessageSchema.index({ companyId: 1, projectId: 1, createdAt: -1, _id: -1 }, { name: "project_message_timeline" });
// M06/B6: newest-first message pages with an _id tiebreak (?before=<messageId>), served without a blocking sort.
ProjectMessageSchema.index({ companyId: 1, threadId: 1, createdAt: -1, _id: -1 });
// M06/B6: a stored chat object backs exactly one message attachment (attached once, like M05-D40).
ProjectMessageSchema.index(
  { companyId: 1, "attachments.storageKey": 1 },
  { unique: true, partialFilterExpression: { "attachments.storageKey": { $type: "string" } }, name: "project_message_attachment_key" }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ProjectMessage: Model<any> = mongoose.models.ProjectMessage || mongoose.model("ProjectMessage", ProjectMessageSchema);
export default ProjectMessage;
