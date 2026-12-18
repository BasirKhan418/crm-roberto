/**
 * Client report 18 Dec 2026 (I16): the ROBY-HUB logo of platform e-mails (account, registration, licence, tickets).
 * It is sent as an inline image (Content-ID "platform-logo"), never as a remote URL a mail app may block. The PNG
 * (public/logo.png scaled to 280 x 97) is kept here as text, so it is available in every runtime (web, workers,
 * serverless), whatever files are deployed next to the code.
 */
import type { InlineAttachment } from "@/lib/email-logo";

export const PLATFORM_LOGO_CID = "platform-logo";
const PLATFORM_LOGO_SIZE = { width: 280, height: 97 };

const PLATFORM_LOGO_PNG_BASE64 = [
  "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",
  "rkJggg==",
].join("");

/** The <img> of the platform logo, `width` CSS pixels wide (140 at most: the PNG is twice that, for sharp screens). */
export function platformLogoImg(width = 112, style = ""): string {
  const w = Math.min(140, Math.max(16, Math.round(width)));
  const h = Math.round((w * PLATFORM_LOGO_SIZE.height) / PLATFORM_LOGO_SIZE.width);
  return `<img src="cid:${PLATFORM_LOGO_CID}" alt="ROBY-HUB" width="${w}" height="${h}" style="display:block;border:0;width:${w}px;height:auto;max-width:100%;background:#ffffff;${style}">`;
}

export function platformLogoAttachment(): InlineAttachment {
  return { filename: "roby-hub.png", content: Buffer.from(PLATFORM_LOGO_PNG_BASE64, "base64"), contentType: "image/png", cid: PLATFORM_LOGO_CID, contentDisposition: "inline" };
}

/** The attachments to send with `html`: the platform logo when the HTML draws it. */
export function platformLogoAttachments(html: string): InlineAttachment[] {
  return html.includes(`cid:${PLATFORM_LOGO_CID}`) ? [platformLogoAttachment()] : [];
}
