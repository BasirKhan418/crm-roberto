import mongoose, { type InferSchemaType, type Model } from "mongoose";

import { FEEDBACK_TYPES } from "@/lib/feedback/constants";

/** Support request sent from the CRM's "Support" button (same system as ROBYGEST's feedback). */
const ScreenshotSchema = new mongoose.Schema(
  {
    originalName: { type: String, required: true, trim: true },
    mimeType: { type: String, required: true, trim: true },
    sizeBytes: { type: Number, required: true, min: 0 },
    storageKey: { type: String, required: true, trim: true },
  },
  { _id: false }
);

const FeedbackSchema = new mongoose.Schema(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true, trim: true },
    userEmail: { type: String, required: true, trim: true, lowercase: true },
    companyName: { type: String, default: "", trim: true },
    feedbackType: { type: String, required: true, enum: FEEDBACK_TYPES },
    moduleName: { type: String, required: true, trim: true },
    modulePath: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true, maxlength: 5000 },
    screenshots: { type: [ScreenshotSchema], default: [] },
    emailSent: { type: Boolean, default: false },
  },
  { timestamps: true }
);

FeedbackSchema.index({ createdAt: -1 });
FeedbackSchema.index({ companyId: 1, createdAt: -1 });

export type FeedbackDocument = InferSchemaType<typeof FeedbackSchema>;

const Feedback: Model<FeedbackDocument> = (mongoose.models.Feedback as Model<FeedbackDocument>) || mongoose.model<FeedbackDocument>("Feedback", FeedbackSchema);
export default Feedback;
