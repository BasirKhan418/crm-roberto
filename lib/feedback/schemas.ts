import { z } from "zod";

import { FEEDBACK_MAX_MESSAGE_LENGTH, FEEDBACK_MAX_SCREENSHOT_BYTES, FEEDBACK_MAX_SCREENSHOTS, FEEDBACK_TYPES } from "@/lib/feedback/constants";

export const feedbackUploadPresignSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.coerce.number().int().positive().max(FEEDBACK_MAX_SCREENSHOT_BYTES),
});

export const feedbackScreenshotSchema = z.object({
  originalName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.coerce.number().int().positive().max(FEEDBACK_MAX_SCREENSHOT_BYTES),
  storageKey: z.string().trim().min(3).max(400),
});

export const feedbackCreateSchema = z.object({
  feedbackType: z.enum(FEEDBACK_TYPES),
  message: z.string().trim().min(1).max(FEEDBACK_MAX_MESSAGE_LENGTH),
  modulePath: z.string().trim().min(1).max(300),
  screenshots: z.array(feedbackScreenshotSchema).max(FEEDBACK_MAX_SCREENSHOTS).default([]),
});
