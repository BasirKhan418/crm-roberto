import { NextRequest, NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Feedback from "@/db/models/Feedback";
import { feedbackModuleKey } from "@/lib/feedback/constants";
import { superAdminRecipients } from "@/db/repository/registration";
import { feedbackNotifyEmails } from "@/lib/feedback/notify-recipients";
import { sendFeedbackEmail } from "@/lib/feedback/notify";
import { feedbackCreateSchema } from "@/lib/feedback/schemas";
import { authorizeSelfRoute } from "@/lib/company-route-access";
import { createI18nKey, translate } from "@/lib/i18n/messages";
import { internalError } from "@/lib/projects/http";
import { isCompanyStorageKey } from "@/lib/storage/keys";
import { buildValidationError } from "@/utils/api/validation";

/**
 * POST /api/feedback (company-self) → 201 `{success, id, emailSent}`: stores a support request (bug, suggestion,
 * question, blocking issue) with up to 5 screenshots uploaded through /api/feedback/upload-presign, and emails it to
 * FEEDBACK_NOTIFY_EMAILS (default: the Super Admin notification addresses). Only screenshots of the caller's company are accepted. A failed email never loses the request.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeSelfRoute();
    if (!auth.success) return auth.response;
    const parsed = feedbackCreateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
    const data = parsed.data;
    if (data.screenshots.some((shot) => !isCompanyStorageKey({ companyId: auth.companyId, key: shot.storageKey, area: "feedback" }))) {
      return NextResponse.json({ success: false, message: createI18nKey("validation.invalidStorageKey") }, { status: 400 });
    }

    // The support team reads the module in French (the platform's working language).
    const moduleName = translate("fr", `feedback.modules.${feedbackModuleKey(data.modulePath)}`);
    await ConnectDb();
    const feedback = await Feedback.create({
      companyId: auth.companyObjectId,
      userId: auth.user.id,
      userName: auth.user.name,
      userEmail: auth.user.email,
      companyName: auth.company.name,
      feedbackType: data.feedbackType,
      moduleName,
      modulePath: data.modulePath,
      message: data.message,
      screenshots: data.screenshots,
    });

    // FEEDBACK_NOTIFY_EMAILS, else the platform's Super Admin notification addresses (accounts + Platform settings).
    const configured = feedbackNotifyEmails();
    const recipients = configured.length > 0 ? configured : await superAdminRecipients();
    let emailSent = false;
    if (recipients.length > 0) {
      try {
        await sendFeedbackEmail({
          to: recipients,
          locale: "fr",
          userName: auth.user.name,
          userEmail: auth.user.email,
          companyName: auth.company.name,
          feedbackType: data.feedbackType,
          moduleName,
          message: data.message,
          submittedAt: feedback.createdAt ?? new Date(),
          screenshots: data.screenshots,
        });
        emailSent = true;
        await Feedback.updateOne({ _id: feedback._id }, { $set: { emailSent: true } });
      } catch (error) {
        console.error("[feedback] notification email failed", { id: String(feedback._id), error: error instanceof Error ? error.message : String(error) });
      }
    } else {
      console.warn("[feedback] no recipient (FEEDBACK_NOTIFY_EMAILS empty, no Super Admin address): request stored only", { id: String(feedback._id) });
    }
    return NextResponse.json({ success: true, id: String(feedback._id), emailSent }, { status: 201 });
  } catch (error) {
    return internalError("POST /api/feedback", error);
  }
}
