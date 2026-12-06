/**
 * Email of a support request to FEEDBACK_NOTIFY_EMAILS, with the screenshots attached. Replying reaches the user.
 * Server-only.
 */
import { sendPlatformEmail } from "@/emails/platform/platformEmails";
import type { FeedbackType } from "@/lib/feedback/constants";
import { translate, type TranslationLocale } from "@/lib/i18n/messages";
import { getStorageDriver } from "@/lib/storage/driver";

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

async function readObject(key: string): Promise<Buffer> {
  const stream = await getStorageDriver().getObjectStream(key);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.length;
    if (size > MAX_ATTACHMENT_BYTES) {
      stream.destroy();
      throw new Error("Screenshot too large");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export async function sendFeedbackEmail(input: {
  to: string[];
  locale: TranslationLocale;
  userName: string;
  userEmail: string;
  companyName: string;
  feedbackType: FeedbackType;
  moduleName: string;
  message: string;
  submittedAt: Date;
  screenshots: Array<{ originalName: string; mimeType: string; storageKey: string }>;
}): Promise<void> {
  const t = (key: string, params?: Record<string, string | number>) => translate(input.locale, `feedback.${key}`, params);
  const attachments = [];
  for (const [index, screenshot] of input.screenshots.entries()) {
    try {
      attachments.push({ filename: screenshot.originalName || `screenshot-${index + 1}.jpg`, content: await readObject(screenshot.storageKey), contentType: screenshot.mimeType });
    } catch (error) {
      console.error("[feedback] screenshot not attached", { key: screenshot.storageKey, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const dateLocale = input.locale === "fr" ? "fr-FR" : "en-GB";
  const when = input.submittedAt.toLocaleString(dateLocale, { timeZone: "Europe/Luxembourg", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  await sendPlatformEmail({
    to: input.to,
    locale: input.locale,
    kind: "feedback",
    params: { type: t(`types.${input.feedbackType}`), name: input.userName },
    details: [
      { label: t("email.userName"), value: input.userName },
      { label: t("email.userEmail"), value: input.userEmail },
      { label: t("email.company"), value: input.companyName || "—" },
      { label: t("email.type"), value: t(`types.${input.feedbackType}`) },
      { label: t("email.module"), value: input.moduleName },
      { label: t("email.date"), value: when },
      { label: t("email.screenshots"), value: attachments.length ? String(attachments.length) : t("email.none") },
    ],
    message: input.message,
    replyTo: input.userEmail,
    attachments,
  });
}
