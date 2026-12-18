import mongoose, { type Model } from "mongoose";

import {
  MEDIA_PROCESSING_STATUSES,
  PROJECT_MEDIA_CATEGORIES,
  PROJECT_MEDIA_COMMENT_MAX,
  PROJECT_MEDIA_KINDS,
  PROJECT_MEDIA_PHASES,
  PROJECT_MEDIA_TITLE_MAX,
} from "@/lib/media/constants";

/**
 * M06 §4.2: project photos, videos, documents and comments. The ORIGINAL object is never modified or overwritten;
 * display.jpg (max 2048 px, EXIF stripped) and thumb.jpg (400 px) are separate keys made by the project-media worker
 * (M06-D4: companies/<cid>/media/<projectId>/<uuid>/{original.<ext>,display.jpg,thumb.jpg}). location is kept only
 * when CompanySettings.media.keepGps is true. Responses never contain storage keys.
 */
const ObjectId = mongoose.Schema.Types.ObjectId;

const ProjectMediaSchema = new mongoose.Schema(
  {
    companyId: { type: ObjectId, ref: "Company", required: true, index: true },
    projectId: { type: ObjectId, ref: "Project", required: true },
    workItemId: { type: ObjectId, ref: "WorkItem", default: null },
    kind: { type: String, enum: PROJECT_MEDIA_KINDS, required: true },
    phase: { type: String, enum: PROJECT_MEDIA_PHASES, default: "during" },
    category: { type: String, enum: PROJECT_MEDIA_CATEGORIES, default: "progress" },
    title: { type: String, default: null, maxlength: PROJECT_MEDIA_TITLE_MAX },
    comment: { type: String, default: null, maxlength: PROJECT_MEDIA_COMMENT_MAX },
    original: {
      storageKey: { type: String, default: null },
      originalName: { type: String, default: null },
      mimeType: { type: String, default: null },
      sizeBytes: { type: Number, default: null },
      checksum: { type: String, default: null },
      width: { type: Number, default: null },
      height: { type: Number, default: null },
    },
    thumbnail: {
      storageKey: { type: String, default: null },
      width: { type: Number, default: null },
      height: { type: Number, default: null },
    },
    display: {
      storageKey: { type: String, default: null },
    },
    processingStatus: { type: String, enum: MEDIA_PROCESSING_STATUSES, default: "pending" },
    processingError: { type: String, default: null },
    // Client report 18 Dec 2026 I13: when the web process last took over a stuck item (lib/media/recover.ts claim).
    recoveryAt: { type: Date, default: null },
    capturedAt: { type: Date, default: null },
    location: {
      lat: { type: Number, default: null },
      lng: { type: Number, default: null },
      accuracyM: { type: Number, default: null },
    },
    uploadedBy: { type: ObjectId, ref: "User", required: true },
    sharedExternally: { type: Boolean, default: false },
    linkedAmendmentId: { type: ObjectId, default: null },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

ProjectMediaSchema.index({ companyId: 1, projectId: 1, capturedAt: -1 });
ProjectMediaSchema.index({ companyId: 1, projectId: 1, phase: 1, category: 1 });
ProjectMediaSchema.index({ companyId: 1, workItemId: 1 });
// M06/B5: media list + timeline sort (capturedAt desc, _id desc tiebreak) served by the index, no SORT stage.
ProjectMediaSchema.index({ companyId: 1, projectId: 1, capturedAt: -1, _id: -1 }, { name: "project_media_captured" });
// A stored object backs exactly one media item (attached once, like M05-D40).
ProjectMediaSchema.index(
  { companyId: 1, "original.storageKey": 1 },
  { unique: true, partialFilterExpression: { "original.storageKey": { $type: "string" } }, name: "project_media_original_key" }
);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ProjectMedia: Model<any> = mongoose.models.ProjectMedia || mongoose.model("ProjectMedia", ProjectMediaSchema);
export default ProjectMedia;
