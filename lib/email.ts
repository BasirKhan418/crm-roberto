import ConnectEmailClient from "@/emails/connectEmailClient";
import { emailLogoImg, withInlineLogo } from "@/lib/email-logo";
import { emailButton, emailButtonCss } from "@/emails/shared/button";
import { platformLogoAttachments, platformLogoImg } from "@/emails/shared/platform-logo";
import { getQuoteEmailTemplate } from "@/emails/quoteEmailTemplate";
import { formatInvoiceDisplayNumber, getDocumentEmailLanguage, translate, type TranslationLocale } from '@/lib/i18n/messages';
import { amendmentText, completionText } from '@/lib/garage/additional-work';
import { getPaymentMethodLabel, getPaymentTypeLabel, type StoredPaymentType } from '@/lib/payments';

interface BaseSendParams {
  to: string;
  clientName: string;
  companyName: string;
  pdfBuffer?: Buffer;
  /** Client report 17 Dec 2026 (I16): the company logo, sent as an inline image (never a remote URL). */
  logoUrl?: string | null;
  /** Client report 18 Dec 2026 (I16): without `logoUrl`, the logo of this company's profile is used. */
  companyId?: unknown;
}

interface SendSignLinkParams extends BaseSendParams {
  quoteNumber: string;
  signUrl: string;
  quoteDate: Date | string;
  totalIncludingTax: number;
  validityDays: number;
  locale?: "en" | "fr";
  company?: {
    companyName?: string;
    ownerName?: string;
    address?: string;
    phone?: string;
    email?: string;
    vatNumber?: string;
    logoUrl?: string | null;
  } | null;
  clientCompanyName?: string | null;
}

interface SendInvoiceParams extends BaseSendParams {
  /** M07/B5 (optional, backward compatible): several recipients (+ cc). When given, `to` is ignored. */
  recipients?: { to: string[]; cc?: string[] } | null;
  invoiceNumber: string;
  /** Client spec 21 Dec 2026 §4.2: the PDF's file name when it is not « <number>.pdf » (« Decompte-1-FAC-… .pdf »). */
  attachmentName?: string | null;
  paymentUrl?: string | null;
  amount: string;
  /** Client report 27 Dec 2026: shown under the amount due. Absent when nothing is due (paid copy, credit note). */
  dueDate?: Date | string | null;
  includeOnlinePayment?: boolean;
  locale?: TranslationLocale;
  subject?: string;
  messageBody?: string;
  /**
   * Client spec 21 Dec 2026 §1.3 (G3): per recipient, the "opened" image URL. When given, every recipient gets their
   * own e-mail (so the history knows who opened it); copies carry a line naming the main recipient.
   */
  pixelUrls?: Record<string, string>;
}

interface SendQuoteEmailParams extends BaseSendParams {
  quoteNumber: string;
  quoteDate: Date | string;
  totalIncludingTax: number;
  validityDays: number;
  signUrl?: string | null;
  subject?: string;
  messageBody?: string;
  locale?: "en" | "fr";
  company?: {
    companyName?: string;
    ownerName?: string;
    address?: string;
    phone?: string;
    email?: string;
    vatNumber?: string;
    logoUrl?: string | null;
  } | null;
  clientCompanyName?: string | null;
  /** v3 I25: the quote's subject (e-mail subject and summary). */
  quoteSubject?: string | null;
  /** Garage report 18 Dec 2026 (RG6): the vehicle of the quote ("AB-123-CD · Peugeot 308"). */
  quoteVehicle?: string | null;
  /** v3 I25: replies go to the company (the sender address is the platform's). */
  replyTo?: string | null;
  /**
   * Client spec 21 Dec 2026 §1.3 (G3): copies. Each Cc gets its own e-mail with the PDF and NO signing link (only the
   * main recipient « À » can sign), with a line naming the main recipient.
   */
  cc?: string[];
  /** Client spec 21 Dec 2026 §1.3 (G3): per recipient, the "opened" image URL (DocumentSend). */
  pixelUrls?: Record<string, string>;
}

interface SendPaymentReceiptParams extends BaseSendParams {
  invoiceNumber: string;
  amount: string;
  paymentMethod: string;
  paymentType: StoredPaymentType;
  paidAt: Date | string;
  invoiceTotal: string;
  totalPaid: string;
  remainingAmount: string;
  isFullyPaid: boolean;
  locale?: TranslationLocale;
}

export interface SendReminderParams extends BaseSendParams {
  invoiceNumber: string;
  subject: string;
  htmlBody: string;
  locale?: TranslationLocale;
  /** Client spec 21 Dec 2026 §1.3 (G3): reminders go back to the same copies as the invoice (one e-mail each). */
  cc?: string[];
  /** Client spec 21 Dec 2026 §1.3 (G3): per recipient, the "opened" image URL. */
  pixelUrls?: Record<string, string>;
}

export interface SendFormalNoticeParams extends Omit<SendReminderParams, 'pdfBuffer'> {
  pdfBuffer: Buffer;
  legalNoticePdfBuffer: Buffer;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/** French typography puts a (narrow no-break) space before ":" ("Quand :"); English does not ("When:"). */
function detailColon(locale: TranslationLocale): string {
  return locale === 'fr' ? '\u202f:' : ':';
}

function capitalizeFirst(value: string, locale: TranslationLocale): string {
  return value ? value.charAt(0).toLocaleUpperCase(locale) + value.slice(1) : value;
}

/**
 * R-04: the message already opens with a greeting ("Bonjour ZENITH,", "Dear Mr Smith,", "Madame, Monsieur,"): the
 * prefilled send message, a company template or a typed one. The layout then adds no greeting of its own.
 */
const GREETING_START = /^(bonjour|bonsoir|salut|cher|ch[eè]re|chers|madame|monsieur|mesdames|messieurs|hello|hi|hey|dear|good (morning|afternoon|evening)|greetings)\b/i;

export function messageStartsWithGreeting(messageBody: string | null | undefined): boolean {
  const firstLine = (messageBody ?? '').trim().split('\n')[0]?.trim() ?? '';
  return firstLine.length > 0 && firstLine.length <= 80 && GREETING_START.test(firstLine);
}

/**
 * Client report 18 Dec 2026 (I14): the payment link of a reminder (and any URL of a message) is a real link, not
 * plain text that some mail apps leave unclickable. Works on text that is already HTML-escaped; trailing
 * punctuation stays outside the link.
 */
export function linkifyEscapedText(escaped: string): string {
  return escaped.replace(/https?:\/\/[^\s<>"']+/g, (match) => {
    const url = match.replace(/[.,;:!?)]+$/, '');
    const rest = match.slice(url.length);
    return `<a href="${url}" style="color:#1a2e44;font-weight:600;text-decoration:underline;word-break:break-all;">${url}</a>${rest}`;
  });
}

function buildDocumentEmailTemplate({
  subject,
  companyName,
  clientName,
  documentLabel,
  documentNumber,
  details,
  messageBody,
  locale,
  ctaLabel,
  ctaUrl,
  ctaNote,
  links,
  showPdfAttached = true,
  pdfNote = null,
  includeGreeting = true,
  logoUrl = null,
  showLogo,
  platformLogo = false,
}: {
  subject: string;
  companyName: string;
  clientName: string;
  /** Client report 17 Dec 2026 (I16): when set, the header shows the logo (inline attachment, see lib/email-logo). */
  logoUrl?: string | null;
  /**
   * Client report 18 Dec 2026 (I16): the header has the logo block even when the URL is not known here (the sender
   * resolves it from the company and removes the block when there is no logo). Default: only when `logoUrl` is set.
   */
  showLogo?: boolean;
  /** A message of ROBY-HUB itself (licence notices): the platform logo instead of a company's. */
  platformLogo?: boolean;
  documentLabel: string;
  documentNumber: string;
  details: Array<{ label: string; value: string }>;
  messageBody: string;
  locale: TranslationLocale;
  ctaLabel?: string;
  ctaUrl?: string;
  ctaNote?: string;
  /** A list of links under the message (e.g. several shared documents). */
  links?: Array<{ label: string; url: string; note?: string | null }>;
  showPdfAttached?: boolean;
  /** Text of the « PDF attached » line when it is not a document for the reader's archives (e.g. a site sheet). */
  pdfNote?: string | null;
  includeGreeting?: boolean;
}): string {
  const safeSubject = escapeHtml(subject);
  const safeCompanyName = escapeHtml(companyName || "CRM");
  const safeGreeting = escapeHtml(translate(locale, 'email.greeting', { name: clientName || 'Client' }));
  const safeDocumentLabel = escapeHtml(documentLabel);
  const safeDocumentNumber = escapeHtml(documentNumber);
  const safeMessageBody = linkifyEscapedText(escapeHtml(messageBody)).replace(/\n/g, "<br>");
  const safePdfAttachedLabel = showPdfAttached ? escapeHtml(pdfNote || translate(locale, 'email.pdfAttached')) : '';

  const rows = details
    .map(
      (item) =>
        `<tr><td style="padding:2px 0;color:#6b7280;font-size:12px;">${escapeHtml(item.label)}${detailColon(locale)}</td><td style="padding:2px 0;color:#1a2e44;font-size:12px;font-weight:600;text-align:right;">${escapeHtml(item.value)}</td></tr>`
    )
    .join("\n");

  const ctaBlock =
    ctaLabel && ctaUrl
      ? // Client report 16 Dec 2026: some mail apps paint links in their own dark blue, which made the label unreadable
        // on the black button. Client report 18 Dec 2026 (I17): one shared button for every e-mail (emails/shared/button).
        `${emailButton({ href: ctaUrl, label: ctaLabel, background: "#1a2e44", radius: 6, paddingY: 12, paddingX: 20, margin: "24px 0 12px" })}
         ${ctaNote ? `<p style="margin:0;font-size:12px;color:#6b7280;">${escapeHtml(ctaNote)}</p>` : ""}`
      : "";

  const linksBlock = links?.length
    ? `<ul style="margin:20px 0 0;padding:0;list-style:none;">${links
        .map(
          (link) =>
            `<li style="margin:0 0 10px;padding:10px 12px;background:#f6f7f9;border:1px solid #e2e5e9;"><a href="${escapeHtml(link.url)}" style="color:#1a2e44;font-weight:600;text-decoration:underline;">${escapeHtml(link.label)}</a>${link.note ? `<div style="font-size:12px;color:#6b7280;margin-top:2px;">${escapeHtml(link.note)}</div>` : ""}</li>`
        )
        .join("")}</ul>`
    : "";

  return `<!DOCTYPE html>
<html lang="${escapeHtml(getDocumentEmailLanguage(locale))}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <title>${safeSubject}</title>
  <style>
    body { margin:0; padding:0; background:#ebedf0; font-family:Segoe UI, Roboto, Arial, sans-serif; }
    table { border-spacing:0; border-collapse:collapse; }
    img { border:0; }
    /* Client report 17 Dec 2026 (I17): a visited / hovered button link stays white on the dark button. */
    ${emailButtonCss()}
    @media screen and (max-width: 600px) {
      .main { width:100% !important; }
      .cell { padding:20px 16px !important; }
    }
  </style>
</head>
<body>
  <center style="width:100%;table-layout:fixed;background:#ebedf0;padding:24px 0;">
    <table class="main" width="600" style="max-width:600px;background:#fff;border:1px solid #d0d4d9;">
      <tr>
        <td style="height:4px;background:#1a2e44;font-size:0;line-height:0;">&nbsp;</td>
      </tr>
      <tr>
        <td class="cell" style="padding:24px 28px;border-bottom:1px solid #e2e5e9;">
          ${platformLogo ? platformLogoImg(112, 'margin:0 0 8px;') : (showLogo ?? Boolean(logoUrl)) ? emailLogoImg(safeCompanyName, 'display:block;border:0;margin:0 0 8px;') : ''}
          <div style="font-size:20px;font-weight:700;color:#1a2e44;">${safeCompanyName}</div>
        </td>
      </tr>
      <tr>
        <td class="cell" style="padding:20px 28px;background:#f6f7f9;border-bottom:1px solid #e2e5e9;">
          <div style="font-size:17px;font-weight:700;color:#1a2e44;">${safeDocumentLabel} ${safeDocumentNumber}</div>
          <table width="100%" style="margin-top:10px;">
            ${rows}
          </table>
        </td>
      </tr>
      <tr>
        <td class="cell" style="padding:28px;">
          ${includeGreeting && !messageStartsWithGreeting(messageBody) ? `<p style="margin:0 0 18px;font-size:15px;font-weight:600;color:#1a2e44;">${safeGreeting}</p>` : ''}
          <div style="font-size:14px;line-height:1.75;color:#374151;">${safeMessageBody}</div>
          ${linksBlock}
          ${ctaBlock}
        </td>
      </tr>
      ${showPdfAttached ? `<tr>
        <td style="padding:0 28px 24px;">
          <table width="100%" style="background:#f6f7f9;border:1px solid #e2e5e9;">
            <tr>
              <td style="padding:12px 14px;font-size:13px;color:#374151;">${safePdfAttachedLabel}</td>
            </tr>
          </table>
        </td>
      </tr>` : ''}
      <tr>
        <td style="background:#1a2e44;padding:16px 28px;color:#94a3b8;font-size:12px;">
          &copy; ${new Date().getFullYear()} ${safeCompanyName}
        </td>
      </tr>
    </table>
  </center>
</body>
</html>`;
}

function formatDateTime(value: Date | string, locale: TranslationLocale): string {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
    .format(new Date(value))
    .replace(/[\u00a0\u202f]/g, ' ');
}

/** v3 I25: a single valid address for Reply-To, or null. */
export function replyAddress(value: string | null | undefined): string | null {
  const address = value?.trim();
  return address && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(address) ? address : null;
}

/** v3 I25: the company's name as the sender's display name (quotes and line breaks removed). */
export function senderDisplayName(companyName: string | null | undefined): string {
  return (companyName ?? "").replace(/["\r\n\\]/g, "").trim() || "CRM";
}

/** Client spec 21 Dec 2026 §1.3 (G3): a 1×1 "opened" image at the end of the e-mail (send history). */
export function withTrackingPixel(html: string, url: string | null | undefined): string {
  if (!url) return html;
  const tag = `<img src="${escapeHtml(url)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0" />`;
  return html.includes("</body>") ? html.replace("</body>", `${tag}</body>`) : `${html}${tag}`;
}

async function sendDocumentEmail({
  to,
  subject,
  html,
  text,
  companyName,
  attachmentFilename,
  pdfBuffer,
  cc,
  replyTo,
  logoUrl = null,
  companyId = null,
  trackingPixelUrl = null,
  extraAttachments = [],
}: {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  /** Client report 17 Dec 2026 (I16): the logo the HTML shows (inline attachment; removed when it cannot load). */
  logoUrl?: string | null;
  /** Client report 18 Dec 2026 (I16): the company whose profile logo is used when `logoUrl` is not given. */
  companyId?: unknown;
  companyName: string;
  attachmentFilename: string;
  pdfBuffer?: Buffer;
  /** M07/B5: optional copies (multi-recipient invoice sending). */
  cc?: string[];
  /** v3 I25: the company's own address, so the client's answer reaches the company. */
  replyTo?: string | null;
  /** Client spec 21 Dec 2026 §1.3 (G3): the recipient's "opened" image (send history). */
  trackingPixelUrl?: string | null;
  /** Client spec 21 Dec 2026 §2.4: more files (priced bordereau, cover letter, datasheets, company documents). */
  extraAttachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}) {
  const emailTransporter = await ConnectEmailClient();
  if (!emailTransporter) {
    throw new Error("Failed to connect to email service");
  }

  const reply = replyAddress(replyTo);
  const withLogo = await withInlineLogo(withTrackingPixel(html, trackingPixelUrl), logoUrl, companyId);
  await emailTransporter.sendMail({
    from: `"${senderDisplayName(companyName)}" <${process.env.EMAIL_USER_V2 || process.env.EMAIL_USER}>`,
    to,
    ...(reply ? { replyTo: reply } : {}),
    ...(cc && cc.length > 0 ? { cc } : {}),
    subject,
    html: withLogo.html,
    text,
    attachments: [
      ...(pdfBuffer
        ? [
            {
              filename: attachmentFilename,
              content: pdfBuffer,
              contentType: "application/pdf",
            },
          ]
        : []),
      ...extraAttachments,
      ...withLogo.attachments,
    ],
  });
}

/**
 * Client spec 21 Dec 2026 §1.3 (G3): a document e-mail to a main recipient and copies, one e-mail per address (each
 * with its own "opened" image for the send history), all with the same files. Used by the documents of the spec that
 * have no signing link: tender answer (§2.4), client progress report (§3.3), site sheet (§3.5), price request
 * (§5.3), release of the retention (§4.1), progress statement (§4.2), purchase order (§5.4).
 */
export async function sendDocumentToRecipients(params: {
  to: string;
  cc?: string[];
  pixelUrls?: Record<string, string>;
  subject: string;
  companyName: string;
  clientName: string;
  documentLabel: string;
  documentNumber: string;
  details?: Array<{ label: string; value: string }>;
  messageBody: string;
  locale?: TranslationLocale;
  logoUrl?: string | null;
  companyId?: unknown;
  replyTo?: string | null;
  pdfNote?: string | null;
  attachments: Array<{ filename: string; content: Buffer; contentType: string }>;
}) {
  const locale = params.locale ?? 'fr';
  const recipients = [params.to, ...(params.cc ?? []).filter((email) => email !== params.to)];
  for (const recipient of recipients) {
    // A copy says who the main recipient is (same line as the quote copies, lib/email.ts sendQuoteEmail).
    const messageBody = recipient === params.to ? params.messageBody : `${translate(locale, 'sendDialog.copyNotice', { to: params.to })}\n\n${params.messageBody}`;
    const html = buildDocumentEmailTemplate({
      logoUrl: params.logoUrl ?? null,
      subject: params.subject,
      companyName: params.companyName,
      clientName: params.clientName,
      documentLabel: params.documentLabel,
      documentNumber: params.documentNumber,
      details: params.details ?? [],
      messageBody,
      locale,
      showPdfAttached: params.attachments.length > 0,
      pdfNote: params.pdfNote ?? null,
    });
    // Same order as the HTML: the details, then the message (« les articles ci-dessus »).
    const text = [...(params.details ?? []).map((detail) => `${detail.label}${detailColon(locale)} ${detail.value}`), ...(params.details?.length ? [''] : []), messageBody].join('\n');
    await sendDocumentEmail({
      to: recipient,
      subject: params.subject,
      html,
      text,
      companyName: params.companyName,
      attachmentFilename: '',
      extraAttachments: params.attachments,
      logoUrl: params.logoUrl ?? null,
      companyId: params.companyId ?? null,
      replyTo: params.replyTo ?? null,
      trackingPixelUrl: params.pixelUrls?.[recipient] ?? null,
    });
  }
}

/**
 * Client report 18 Dec 2026 (I16): sends a layout e-mail that has no document attached (reminders to staff, links,
 * invitations…) with the company's logo inline. The logo block of the HTML is removed when there is no logo, so the
 * company name stays as text and no e-mail ever shows a broken image.
 */
async function sendLayoutEmail({
  companyName,
  to,
  subject,
  html,
  text,
  logoUrl = null,
  companyId = null,
  attachments = [],
}: {
  companyName: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  logoUrl?: string | null;
  companyId?: unknown;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}) {
  const emailTransporter = await ConnectEmailClient();
  if (!emailTransporter) {
    throw new Error('Failed to connect to email service');
  }
  const withLogo = await withInlineLogo(html, logoUrl, companyId);
  const all = [...attachments, ...withLogo.attachments];
  await emailTransporter.sendMail({
    from: `"${companyName || 'CRM'}" <${process.env.EMAIL_USER_V2 || process.env.EMAIL_USER}>`,
    to,
    subject,
    html: withLogo.html,
    text,
    ...(all.length ? { attachments: all } : {}),
  });
}

function plainTextFromHtmlBody(htmlBody: string): string {
  return htmlBody
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .trim();
}

export function buildReminderEmailHtml({
  params,
  locale,
  showPdfAttached,
  formalNotice = false,
}: {
  params: SendReminderParams;
  locale: TranslationLocale;
  showPdfAttached?: boolean;
  formalNotice?: boolean;
}): string {
  return buildDocumentEmailTemplate({
    subject: params.subject,
    companyName: params.companyName,
    clientName: params.clientName,
    // Client report 17 Dec 2026 (I14): a reminder is titled "Rappel – Facture …" (formal notice: "Rappel – Mise en demeure – Facture").
    documentLabel: translate(locale, formalNotice ? 'email.reminder.formalNoticeLabel' : 'email.reminder.documentLabel'),
    documentNumber: formatInvoiceDisplayNumber(locale, params.invoiceNumber),
    details: [],
    logoUrl: params.logoUrl ?? null,
    messageBody: params.htmlBody,
    locale,
    showPdfAttached,
    includeGreeting: false,
  });
}

export async function sendSignLink({
  to,
  clientName,
  quoteNumber,
  signUrl,
  companyName,
  quoteDate,
  totalIncludingTax,
  validityDays,
  locale = "en",
  company = null,
  pdfBuffer,
  logoUrl = null,
  companyId = null,
}: SendSignLinkParams) {
  const subject =
    translate(locale, 'email.sendSignLink.subject', { quoteNumber });

  const formattedDate = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(quoteDate));

  const formattedTotal = new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US", {
    style: "currency",
    currency: "EUR",
  }).format(totalIncludingTax / 100).replace(/\u202f/g, "\u00a0"); // Outlook fonts lack U+202F

  const messageBody = translate(locale, 'email.sendSignLink.messageBody', { signUrl });

  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl: logoUrl ?? company?.logoUrl ?? null,
    subject,
    companyName: company?.companyName || companyName || "CRM",
    clientName,
    documentLabel: translate(locale, 'email.sendSignLink.documentLabel'),
    documentNumber: quoteNumber,
    details: [
      { label: 'Date', value: formattedDate },
      { label: translate(locale, 'email.sendSignLink.amountLabel'), value: formattedTotal },
      {
        label: translate(locale, 'email.sendSignLink.validityLabel'),
        value: translate(locale, 'email.sendSignLink.validityValue', { count: validityDays }),
      },
    ],
    messageBody,
    locale,
    ctaLabel: translate(locale, 'email.sendSignLink.ctaLabel'),
    ctaUrl: signUrl,
    ctaNote: translate(locale, 'email.sendSignLink.ctaNote'),
  });

  const text = messageBody;

  return sendDocumentEmail({
    logoUrl: logoUrl ?? company?.logoUrl ?? null,
    companyId,
    to,
    subject,
    html,
    text,
    companyName,
    attachmentFilename: `${quoteNumber}.pdf`,
    pdfBuffer,
  });
}

async function sendQuoteEmailOne({
  to,
  clientName,
  quoteNumber,
  quoteDate,
  totalIncludingTax,
  validityDays,
  signUrl = null,
  subject,
  messageBody,
  locale = "en",
  companyName,
  company = null,
  clientCompanyName = null,
  pdfBuffer,
  quoteSubject = null,
  quoteVehicle = null,
  replyTo = null,
  trackingPixelUrl = null,
}: Omit<SendQuoteEmailParams, "cc" | "pixelUrls"> & { trackingPixelUrl?: string | null }) {
  const topic = quoteSubject?.trim() || null;
  const resolvedSubject = subject?.trim()
    ? subject.trim()
    : topic
      ? translate(locale, 'email.sendQuote.subjectWithTopic', { quoteNumber, subject: topic })
      : translate(locale, 'email.sendQuote.subject', { quoteNumber });

  const resolvedMessageBody = messageBody?.trim()
    ? messageBody.trim()
    : translate(locale, 'email.sendQuote.defaultBody', { quoteNumber });

  const formattedDate = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(quoteDate));

  const formattedTotal = new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US", {
    style: "currency",
    currency: "EUR",
  }).format(totalIncludingTax / 100).replace(/\u202f/g, "\u00a0"); // Outlook fonts lack U+202F

  const html = getQuoteEmailTemplate({
    messageBody: resolvedMessageBody,
    subject: resolvedSubject,
    company: {
      companyName: company?.companyName || companyName || "CRM",
      ownerName: company?.ownerName || "",
      address: company?.address || "",
      phone: company?.phone || "",
      email: company?.email || "",
      vatNumber: company?.vatNumber || "",
      logoUrl: company?.logoUrl ?? null,
    },
    client: {
      fullName: clientName,
      companyName: clientCompanyName,
      email: to,
    },
    quote: {
      quoteNumber,
      date: formattedDate,
      totalIncludingTax: formattedTotal,
      validityDays,
      subject: topic,
      vehicle: quoteVehicle?.trim() || null,
    },
    locale,
    signLinkUrl: signUrl,
    canReply: Boolean(replyAddress(replyTo ?? company?.email)),
  });

  const text = [
    resolvedMessageBody,
    '',
    translate(locale, 'email.sendQuote.reference', { quoteNumber }),
    quoteVehicle?.trim() ? `${locale === 'fr' ? 'Véhicule :' : 'Vehicle:'} ${quoteVehicle.trim()}` : '',
    `${locale === 'fr' ? 'Date :' : 'Date:'} ${formattedDate}`,
    translate(locale, 'email.sendQuote.totalInclTax', { amount: formattedTotal }),
    translate(locale, 'email.sendQuote.validity', { count: validityDays }),
    signUrl ? '' : '',
    signUrl ? translate(locale, 'email.sendQuote.signingLink', { signUrl }) : '',
    signUrl ? translate(locale, 'email.sendQuote.signingExpiry') : '',
  ].filter(Boolean).join('\n');

  return sendDocumentEmail({
    to,
    subject: resolvedSubject,
    html,
    text,
    companyName,
    attachmentFilename: `${quoteNumber}.pdf`,
    pdfBuffer,
    replyTo: replyTo ?? company?.email ?? null,
    logoUrl: company?.logoUrl ?? null,
    trackingPixelUrl,
  });
}

/**
 * Sends a quote: the main recipient gets the signing link; each Cc (client spec 21 Dec 2026 §1.3) gets its own copy
 * with the PDF, no signing link, and a line naming the main recipient.
 */
export async function sendQuoteEmail(params: SendQuoteEmailParams) {
  const { cc = [], pixelUrls = {}, ...base } = params;
  await sendQuoteEmailOne({ ...base, trackingPixelUrl: pixelUrls[base.to] ?? null });
  const locale = base.locale ?? "en";
  for (const email of cc) {
    const notice = translate(locale, "sendDialog.copyNotice", { to: base.to });
    const body = base.messageBody?.trim() ? `${notice}\n\n${base.messageBody.trim()}` : `${notice}\n\n${translate(locale, "email.sendQuote.defaultBody", { quoteNumber: base.quoteNumber })}`;
    await sendQuoteEmailOne({ ...base, to: email, signUrl: null, messageBody: body, trackingPixelUrl: pixelUrls[email] ?? null });
  }
}

/**
 * v3 I26: the signed copy of a quote (PDF with the signature), sent to the client and to the company once the
 * client has signed. One e-mail per recipient (each in the recipient's language is not known: the signing locale).
 */
export async function sendSignedQuoteCopy(params: {
  /** Client report 17 Dec 2026 (I16). */
  logoUrl?: string | null;
  to: string;
  clientName: string;
  companyName: string;
  quoteNumber: string;
  signedAt: Date;
  signerName: string;
  locale: "en" | "fr";
  pdfBuffer: Buffer;
  replyTo?: string | null;
}) {
  const locale = params.locale;
  const subject = translate(locale, 'email.signedQuoteCopy.subject', { quoteNumber: params.quoteNumber });
  const date = new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { day: "2-digit", month: "2-digit", year: "numeric" }).format(params.signedAt);
  const messageBody = translate(locale, 'email.signedQuoteCopy.body', { quoteNumber: params.quoteNumber, date, signer: params.signerName });
  const html = buildDocumentEmailTemplate({
    logoUrl: params.logoUrl ?? null,
    subject,
    companyName: params.companyName || "CRM",
    clientName: params.clientName,
    documentLabel: translate(locale, 'email.signedQuoteCopy.documentLabel'),
    documentNumber: params.quoteNumber,
    details: [
      { label: translate(locale, 'email.signedQuoteCopy.signedOn'), value: date },
      { label: translate(locale, 'email.signedQuoteCopy.signedBy'), value: params.signerName },
    ],
    messageBody,
    locale,
  });
  return sendDocumentEmail({
    logoUrl: params.logoUrl ?? null,
    to: params.to,
    subject,
    html,
    text: messageBody,
    companyName: params.companyName,
    attachmentFilename: `${params.quoteNumber}.pdf`,
    pdfBuffer: params.pdfBuffer,
    replyTo: params.replyTo ?? null,
  });
}

/**
 * M06/B4: sends a purchase order to the supplier (one email, every recipient in "to") with the PDF attached. Texts come
 * from purchaseOrders.email.* in the company's language (its owner's locale, M05-D13); an optional message from the
 * sender replaces the default body.
 */
export async function sendPurchaseOrder({
  to,
  supplierName,
  companyName,
  purchaseOrderNumber,
  orderDate,
  expectedDeliveryDate = null,
  deliveryAddress = null,
  messageBody = null,
  locale = 'fr',
  pdfBuffer,
  logoUrl = null,
  companyId = null,
}: {
  to: string[];
  supplierName: string;
  companyName: string;
  purchaseOrderNumber: string;
  orderDate: Date | string;
  expectedDeliveryDate?: Date | string | null;
  deliveryAddress?: string | null;
  messageBody?: string | null;
  locale?: TranslationLocale;
  pdfBuffer: Buffer;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const formatDay = (value: Date | string) =>
    new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'Europe/Luxembourg', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value));
  const subject = translate(locale, 'purchaseOrders.email.subject', { number: purchaseOrderNumber, company: companyName || 'ROBY-HUB' });
  const body = messageBody?.trim() ? messageBody.trim() : translate(locale, 'purchaseOrders.email.body', { number: purchaseOrderNumber });
  const details = [{ label: translate(locale, 'purchaseOrders.email.dateLabel'), value: formatDay(orderDate) }];
  if (expectedDeliveryDate) details.push({ label: translate(locale, 'purchaseOrders.email.expectedLabel'), value: formatDay(expectedDeliveryDate) });
  if (deliveryAddress) details.push({ label: translate(locale, 'purchaseOrders.email.deliveryAddressLabel'), value: deliveryAddress });
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: supplierName,
    documentLabel: translate(locale, 'purchaseOrders.email.documentLabel'),
    documentNumber: purchaseOrderNumber,
    details,
    messageBody: body,
    locale,
  });
  const text = [body, '', ...details.map((detail) => `${detail.label}: ${detail.value}`)].join('\n');
  return sendDocumentEmail({
    logoUrl,
    companyId,
    to: to.join(', '),
    subject,
    html,
    text,
    companyName,
    attachmentFilename: `${purchaseOrderNumber}.pdf`,
    pdfBuffer,
  });
}

export async function sendInvoice({
  to,
  recipients = null,
  clientName,
  invoiceNumber,
  paymentUrl,
  amount,
  companyName,
  pdfBuffer,
  includeOnlinePayment = false,
  locale = 'en',
  subject,
  messageBody,
  logoUrl = null,
  pixelUrls,
  attachmentName = null,
  dueDate = null,
}: SendInvoiceParams) {
  const displayInvoiceNumber = formatInvoiceDisplayNumber(locale, invoiceNumber);
  const pdfFileName = attachmentName?.trim() || `${displayInvoiceNumber}.pdf`;
  const resolvedSubject = subject?.trim()
    ? subject.trim()
    : translate(locale, 'email.sendInvoice.subject', { invoiceNumber: displayInvoiceNumber, amount });
  const resolvedMessageBody = messageBody?.trim()
    ? messageBody.trim()
    : translate(
        locale,
        includeOnlinePayment ? 'email.sendInvoice.messageBody' : 'email.sendInvoice.messageBodyNoPayment'
      );

  const dueDateText = dueDate ? new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB').format(new Date(dueDate)) : null;
  const invoiceDetails = [
    { label: translate(locale, 'email.sendInvoice.amountDue'), value: amount },
    ...(dueDateText ? [{ label: translate(locale, 'email.sendInvoice.dueDate'), value: dueDateText }] : []),
    ...(includeOnlinePayment
      ? [{ label: translate(locale, 'email.sendInvoice.payment'), value: translate(locale, 'email.sendInvoice.onlineCheckout') }]
      : []),
  ];

  const textLines = [
    resolvedMessageBody,
    '',
    translate(locale, 'email.sendInvoice.documentLabel') + ` ${displayInvoiceNumber}`,
    `${translate(locale, 'email.sendInvoice.amountDue')}: ${amount}`,
    ...(dueDateText ? [`${translate(locale, 'email.sendInvoice.dueDate')}: ${dueDateText}`] : []),
  ];

  if (includeOnlinePayment && paymentUrl) {
    textLines.push(`${translate(locale, 'email.sendInvoice.ctaLabel')}: ${paymentUrl}`);
  }

  const html = buildDocumentEmailTemplate({
    subject: resolvedSubject,
    companyName,
    clientName,
    documentLabel: translate(locale, 'email.sendInvoice.documentLabel'),
    documentNumber: displayInvoiceNumber,
    details: invoiceDetails,
    messageBody: resolvedMessageBody,
    locale,
    ctaLabel: includeOnlinePayment && paymentUrl ? translate(locale, 'email.sendInvoice.ctaLabel') : undefined,
    ctaUrl: includeOnlinePayment ? paymentUrl ?? undefined : undefined,
    logoUrl,
  });

  const text = textLines.join('\n');

  if (pixelUrls) {
    // Client spec 21 Dec 2026 §1.3 (G3): one e-mail per recipient (opened or not, per recipient).
    const main = recipients && recipients.to.length > 0 ? recipients.to[0] : to;
    const copies = recipients ? [...recipients.to.slice(1), ...(recipients.cc ?? [])] : [];
    await sendDocumentEmail({ to: main, subject: resolvedSubject, html, text, companyName, attachmentFilename: pdfFileName, pdfBuffer, logoUrl, trackingPixelUrl: pixelUrls[main] ?? null });
    for (const copy of copies) {
      const notice = translate(locale, 'sendDialog.copyNotice', { to: main });
      const copyHtml = buildDocumentEmailTemplate({
        subject: resolvedSubject,
        companyName,
        clientName,
        documentLabel: translate(locale, 'email.sendInvoice.documentLabel'),
        documentNumber: displayInvoiceNumber,
        details: invoiceDetails,
        messageBody: `${notice}\n\n${resolvedMessageBody}`,
        locale,
        ctaLabel: includeOnlinePayment && paymentUrl ? translate(locale, 'email.sendInvoice.ctaLabel') : undefined,
        ctaUrl: includeOnlinePayment ? paymentUrl ?? undefined : undefined,
        logoUrl,
      });
      await sendDocumentEmail({ to: copy, subject: resolvedSubject, html: copyHtml, text: `${notice}\n\n${text}`, companyName, attachmentFilename: pdfFileName, pdfBuffer, logoUrl, trackingPixelUrl: pixelUrls[copy] ?? null });
    }
    return;
  }

  return sendDocumentEmail({
    to: recipients && recipients.to.length > 0 ? recipients.to : to,
    ...(recipients?.cc && recipients.cc.length > 0 ? { cc: recipients.cc } : {}),
    subject: resolvedSubject,
    html,
    text,
    companyName,
    attachmentFilename: pdfFileName,
    pdfBuffer,
    logoUrl,
  });
}

export async function sendInvoiceReminder(params: SendReminderParams): Promise<void> {
  const locale = params.locale ?? 'en';
  const built = buildReminderEmailHtml({ params, locale, showPdfAttached: Boolean(params.pdfBuffer) });
  const { html: baseHtml, attachments: logoAttachments } = await withInlineLogo(built, params.logoUrl);
  const text = plainTextFromHtmlBody(params.htmlBody);

  const emailTransporter = await ConnectEmailClient();
  if (!emailTransporter) {
    throw new Error('Failed to connect to email service');
  }

  for (const recipient of [params.to, ...(params.cc ?? []).filter((email) => email !== params.to)]) {
    const html = withTrackingPixel(baseHtml, params.pixelUrls?.[recipient] ?? null);
    await emailTransporter.sendMail({
      from: `"${params.companyName || 'CRM'}" <${process.env.EMAIL_USER_V2 || process.env.EMAIL_USER}>`,
      to: recipient,
      subject: params.subject,
      html,
      text,
      attachments: [
        ...(params.pdfBuffer
          ? [
              {
                filename: `${formatInvoiceDisplayNumber(locale, params.invoiceNumber)}.pdf`,
                content: params.pdfBuffer,
                contentType: 'application/pdf',
              },
            ]
          : []),
        ...logoAttachments,
      ],
    });
  }
}

export async function sendFormalNotice(params: SendFormalNoticeParams): Promise<void> {
  const locale = params.locale ?? 'en';
  const built = buildReminderEmailHtml({ params, locale, showPdfAttached: true, formalNotice: true });
  const { html: baseHtml, attachments: logoAttachments } = await withInlineLogo(built, params.logoUrl);
  const text = plainTextFromHtmlBody(params.htmlBody);
  const legalNoticeFilenamePrefix = locale === 'fr' ? 'mise-en-demeure' : 'formal-notice';

  const emailTransporter = await ConnectEmailClient();
  if (!emailTransporter) {
    throw new Error('Failed to connect to email service');
  }

  for (const recipient of [params.to, ...(params.cc ?? []).filter((email) => email !== params.to)]) {
    const html = withTrackingPixel(baseHtml, params.pixelUrls?.[recipient] ?? null);
    await emailTransporter.sendMail({
      from: `"${params.companyName || 'CRM'}" <${process.env.EMAIL_USER_V2 || process.env.EMAIL_USER}>`,
      to: recipient,
      subject: params.subject,
      html,
      text,
      attachments: [
        {
          filename: `${formatInvoiceDisplayNumber(locale, params.invoiceNumber)}.pdf`,
          content: params.pdfBuffer,
          contentType: 'application/pdf',
        },
        {
          filename: `${legalNoticeFilenamePrefix}-${formatInvoiceDisplayNumber(locale, params.invoiceNumber)}.pdf`,
          content: params.legalNoticePdfBuffer,
          contentType: 'application/pdf',
        },
        ...logoAttachments,
      ],
    });
  }
}

export async function sendQuoteRejectionNotification({
  to,
  adminName,
  companyName,
  quoteNumber,
  clientName,
  rejectionComment,
  quoteDetailUrl,
  locale = 'en',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  adminName: string;
  companyName: string;
  quoteNumber: string;
  clientName: string;
  rejectionComment: string | null;
  quoteDetailUrl: string;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'email.rejection.subject', { quoteNumber, clientName });

  const commentLine = rejectionComment
    ? translate(locale, 'email.rejection.commentLine', { comment: rejectionComment })
    : translate(locale, 'email.rejection.noComment');

  const messageBody = translate(locale, 'email.rejection.messageBody', {
    clientName,
    quoteNumber,
    commentLine,
  });

  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: adminName,
    documentLabel: translate(locale, 'email.rejection.documentLabel'),
    documentNumber: quoteNumber,
    details: [
      { label: translate(locale, 'email.rejection.clientLabel'), value: clientName },
      { label: translate(locale, 'email.rejection.actionLabel'), value: translate(locale, 'email.rejection.actionRejected') },
      ...(rejectionComment ? [{ label: translate(locale, 'email.rejection.commentLabel'), value: rejectionComment }] : []),
    ],
    messageBody,
    locale,
    ctaLabel: translate(locale, 'email.rejection.ctaLabel'),
    ctaUrl: quoteDetailUrl,
  });

  const text = messageBody;

  return sendDocumentEmail({
    logoUrl,
    companyId,
    to,
    subject,
    html,
    text,
    companyName,
    attachmentFilename: `${quoteNumber}.pdf`,
  });
}

export async function sendRejectionReplyToClient({
  to,
  clientName,
  companyName,
  quoteNumber,
  messageBody,
  quoteAdminUrl,
  locale = 'en',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  clientName: string;
  companyName: string;
  quoteNumber: string;
  messageBody: string;
  quoteAdminUrl?: string;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'email.rejectionReply.subject', { quoteNumber });

  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName,
    documentLabel: translate(locale, 'email.rejectionReply.documentLabel'),
    documentNumber: quoteNumber,
    details: [],
    messageBody,
    ...(quoteAdminUrl ? {
      ctaLabel: translate(locale, 'email.rejectionReply.ctaLabel'),
      ctaUrl: quoteAdminUrl,
      ctaNote: translate(locale, 'email.rejectionReply.ctaNote'),
    } : {}),
    locale,
  });

  const text = messageBody;

  return sendDocumentEmail({
    logoUrl,
    companyId,
    to,
    subject,
    html,
    text,
    companyName,
    attachmentFilename: `${quoteNumber}.pdf`,
  });
}

export async function sendClientReplyNotificationToAdmin({
  to,
  adminName,
  companyName,
  clientName,
  quoteNumber,
  messageBody,
  quoteDetailUrl,
  locale = 'en',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  adminName: string;
  companyName: string;
  clientName: string;
  quoteNumber: string;
  messageBody: string;
  quoteDetailUrl?: string;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'email.clientReply.subject', { quoteNumber });

  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: adminName,
    documentLabel: translate(locale, 'email.clientReply.documentLabel'),
    documentNumber: quoteNumber,
    details: [{ label: translate(locale, 'email.clientReply.clientLabel'), value: clientName }],
    messageBody,
    ...(quoteDetailUrl ? {
      ctaLabel: translate(locale, 'email.clientReply.ctaLabel'),
      ctaUrl: quoteDetailUrl,
    } : {}),
    locale,
  });

  const text = messageBody;

  return sendDocumentEmail({
    logoUrl,
    companyId,
    to,
    subject,
    html,
    text,
    companyName,
    attachmentFilename: `${quoteNumber}.pdf`,
  });
}

export async function sendPaymentReceipt({
  to,
  clientName,
  invoiceNumber,
  amount,
  paymentMethod,
  paymentType,
  paidAt,
  companyName,
  pdfBuffer,
  invoiceTotal,
  totalPaid,
  remainingAmount,
  isFullyPaid,
  locale = 'en',
  logoUrl = null,
}: SendPaymentReceiptParams) {
  const displayInvoiceNumber = formatInvoiceDisplayNumber(locale, invoiceNumber);
  const localizedPaymentMethod = getPaymentMethodLabel(paymentMethod, locale);
  const localizedPaymentType = getPaymentTypeLabel(paymentType, locale);
  const subject = translate(locale, 'email.paymentReceipt.subject', { invoiceNumber: displayInvoiceNumber });
  const formattedPaidAt = formatDateTime(paidAt, locale);
  const messageBody = translate(
    locale,
    isFullyPaid ? 'email.paymentReceipt.messageBodyFull' : 'email.paymentReceipt.messageBodyPartial'
  );

  const html = buildDocumentEmailTemplate({
    logoUrl,
    subject,
    companyName,
    clientName,
    documentLabel: translate(locale, 'email.paymentReceipt.documentLabel'),
    documentNumber: displayInvoiceNumber,
    details: [
      { label: translate(locale, 'email.paymentReceipt.amountPaid'), value: amount },
      { label: translate(locale, 'email.paymentReceipt.paymentType'), value: localizedPaymentType },
      { label: translate(locale, 'email.paymentReceipt.method'), value: localizedPaymentMethod },
      { label: translate(locale, 'email.paymentReceipt.paidAt'), value: formattedPaidAt },
      { label: translate(locale, 'email.paymentReceipt.invoiceTotal'), value: invoiceTotal },
      { label: translate(locale, 'email.paymentReceipt.totalPaid'), value: totalPaid },
      { label: translate(locale, 'email.paymentReceipt.remainingAmount'), value: remainingAmount },
    ],
    messageBody,
    locale,
  });

  const text = translate(locale, 'email.paymentReceipt.textBody', {
    name: clientName,
    invoiceNumber: displayInvoiceNumber,
    amount,
    paymentType: localizedPaymentType,
    paymentMethod: localizedPaymentMethod,
    paidAt: formattedPaidAt,
    invoiceTotal,
    totalPaid,
    remainingAmount,
  });

  return sendDocumentEmail({
    logoUrl,
    to,
    subject,
    html,
    text,
    companyName,
    attachmentFilename: `${displayInvoiceNumber}-receipt.pdf`,
    pdfBuffer,
  });
}

/**
 * M03/B3: calendar appointment reminder (existing document email layout, no attachment). EN/FR by the
 * recipient's locale; texts in calendar.email.* (lib/i18n/m03-messages.ts).
 */
export async function sendCalendarReminder({
  to,
  recipientName,
  companyName,
  title,
  when,
  startsIn,
  location,
  url,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  recipientName: string;
  companyName: string;
  title: string;
  when: string;
  /** QA A-11: time left at the actual send time ("in 5 minutes" + "starts in 5 minutes"), lib/calendar/time-until.ts. */
  startsIn?: { short: string; phrase: string } | null;
  location?: string | null;
  url: string;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = startsIn
    ? translate(locale, 'calendar.email.subjectTimed', { title, startsIn: startsIn.short })
    : translate(locale, 'calendar.email.subject', { title });
  const details = [
    ...(startsIn ? [{ label: translate(locale, 'calendar.email.startsLabel'), value: capitalizeFirst(startsIn.short, locale) }] : []),
    { label: translate(locale, 'calendar.email.whenLabel'), value: capitalizeFirst(when, locale) },
  ];
  if (location) details.push({ label: translate(locale, 'calendar.email.locationLabel'), value: location });
  const messageBody = startsIn
    ? translate(locale, 'calendar.email.bodyTimed', { title, when, phrase: startsIn.phrase })
    : translate(locale, 'calendar.email.body', { title, when });
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: recipientName,
    documentLabel: translate(locale, 'calendar.email.documentLabel'),
    documentNumber: title,
    details,
    messageBody,
    ctaLabel: translate(locale, 'calendar.email.ctaLabel'),
    ctaUrl: url,
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: `${messageBody}\n${url}`, logoUrl, companyId });
}

/**
 * Garage sector: maintenance reminder to the vehicle owner (servicing, inspection, tyres), document layout without
 * attachment. Texts in vehicles.reminders.email.* (lib/i18n/vehicle-messages.ts); `kind`, `vehicle` and dates are
 * already in the recipient's language.
 */
export async function sendVehicleReminderEmail({
  to,
  clientName,
  companyName,
  plate,
  vehicle,
  kind,
  dueDate,
  dueMileage,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  clientName: string;
  companyName: string;
  plate: string;
  vehicle: string;
  kind: string;
  dueDate: string;
  dueMileage?: string | null;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'vehicles.reminders.email.subject', { kind, plate });
  const messageBody = translate(locale, 'vehicles.reminders.email.body', {
    plate,
    vehicle: vehicle || plate,
    kind: kind.toLowerCase(),
    date: dueDate,
    mileage: dueMileage ? translate(locale, 'vehicles.reminders.email.mileage', { km: dueMileage }) : '',
  });
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName,
    documentLabel: translate(locale, 'vehicles.reminders.email.documentLabel'),
    documentNumber: plate,
    details: [
      { label: translate(locale, 'vehicles.reminders.email.vehicleLabel'), value: vehicle || plate },
      { label: translate(locale, 'vehicles.reminders.email.dueLabel'), value: dueMileage ? `${dueDate} · ${dueMileage}` : dueDate },
    ],
    messageBody,
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: messageBody, logoUrl, companyId });
}

/**
 * Garage sector (automotive requirements §5): confirmation of a workshop appointment to the customer, document email
 * layout without attachment. Texts in garage.appointments.email.* (lib/i18n/garage-messages.ts).
 */
export async function sendAppointmentConfirmationEmail({
  to,
  clientName,
  companyName,
  when,
  vehicle,
  intervention,
  location,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  clientName: string;
  companyName: string;
  when: string;
  vehicle?: string | null;
  intervention?: string | null;
  location?: string | null;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'garage.appointments.email.subject', { company: companyName || 'CRM', when });
  const messageBody = translate(locale, 'garage.appointments.email.body', { when, vehicle: vehicle || '—' });
  const details = [
    { label: translate(locale, 'garage.appointments.email.whenLabel'), value: when },
    ...(vehicle ? [{ label: translate(locale, 'garage.appointments.email.vehicleLabel'), value: vehicle }] : []),
    ...(intervention ? [{ label: translate(locale, 'garage.appointments.email.interventionLabel'), value: intervention }] : []),
    ...(location ? [{ label: translate(locale, 'garage.appointments.email.locationLabel'), value: location }] : []),
  ];
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName,
    documentLabel: translate(locale, 'garage.appointments.email.documentLabel'),
    documentNumber: when,
    details,
    messageBody,
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: messageBody, logoUrl, companyId });
}

/**
 * Garage sector (automotive requirements §9): documents of an insurance claim sent to the insurer or the expert.
 * Each document is a secure expiring link (share links); small files may also be attached. Texts in
 * garage.claims.send.email.* (lib/i18n/garage-messages.ts).
 */
/** Garage portal (automotive requirements §18): the customer or insurer / expert portal link. */
export async function sendPortalAccessEmail({
  to,
  kind,
  companyName,
  senderName,
  recipientName,
  claimNumber,
  vehicle,
  url,
  expiresAt,
  message,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  kind: 'customer' | 'claim';
  companyName: string;
  senderName: string;
  recipientName?: string | null;
  claimNumber?: string | null;
  vehicle?: string | null;
  url: string;
  expiresAt: string;
  message?: string | null;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, `garage.portal.email.${kind}Subject`, { company: companyName || 'CRM', claim: claimNumber || '' });
  const intro = translate(locale, `garage.portal.email.${kind}Body`, { sender: senderName, company: companyName || 'CRM', expiresAt });
  const messageBody = message ? `${intro}\n\n${message}` : intro;
  const details = [
    ...(claimNumber ? [{ label: translate(locale, 'garage.claims.send.email.claimLabel'), value: claimNumber }] : []),
    ...(vehicle ? [{ label: translate(locale, 'garage.claims.send.email.vehicleLabel'), value: vehicle }] : []),
    { label: translate(locale, 'share.email.expiresLabel'), value: expiresAt },
  ];
  const links = [{ label: translate(locale, 'garage.portal.email.open'), url }];
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: recipientName || to,
    documentLabel: translate(locale, 'garage.portal.email.documentLabel'),
    documentNumber: claimNumber || companyName || '',
    details,
    messageBody,
    links,
    showPdfAttached: false,
    includeGreeting: Boolean(recipientName),
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: `${messageBody}\n\n${links[0].label}: ${url}`, logoUrl, companyId });
}

export async function sendClaimDocumentsEmail({
  to,
  companyName,
  senderName,
  claimNumber,
  claimReference,
  vehicle,
  expiresAt,
  message,
  links,
  attachments,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  companyName: string;
  senderName: string;
  claimNumber: string;
  claimReference?: string | null;
  vehicle?: string | null;
  expiresAt: string;
  message?: string | null;
  links: Array<{ label: string; url: string; note?: string | null }>;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const reference = claimReference || claimNumber;
  const subject = translate(locale, 'garage.claims.send.email.subject', { company: companyName || 'CRM', reference, vehicle: vehicle || '' }).replace(/\s+[–-]\s*$/, '');
  const intro = translate(locale, 'garage.claims.send.email.body', { sender: senderName, count: links.length, expiresAt });
  const messageBody = message ? `${intro}\n\n${message}` : intro;
  const details = [
    { label: translate(locale, 'garage.claims.send.email.claimLabel'), value: claimNumber },
    ...(claimReference ? [{ label: translate(locale, 'garage.claims.send.email.referenceLabel'), value: claimReference }] : []),
    ...(vehicle ? [{ label: translate(locale, 'garage.claims.send.email.vehicleLabel'), value: vehicle }] : []),
    { label: translate(locale, 'share.email.expiresLabel'), value: expiresAt },
  ];
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: to,
    documentLabel: translate(locale, 'garage.claims.send.email.documentLabel'),
    documentNumber: reference,
    details,
    messageBody,
    links,
    showPdfAttached: false,
    includeGreeting: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: `${messageBody}\n\n${links.map((link) => `${link.label}: ${link.url}`).join('\n')}`, logoUrl, companyId, attachments });
}

/**
 * M05/B5: construction reminder (site start / departure, incomplete checklist), document email layout without
 * attachment. EN/FR by the recipient's locale; texts in siteReminders.email.* (lib/i18n/m05-messages.ts). The title
 * and body are the reminder's own texts (already in the recipient's language).
 */
export async function sendConstructionReminder({
  to,
  recipientName,
  companyName,
  title,
  body,
  url,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  recipientName: string;
  companyName: string;
  title: string;
  body: string;
  url: string;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'siteReminders.email.subject', { title });
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: recipientName,
    documentLabel: translate(locale, 'siteReminders.email.documentLabel'),
    documentNumber: title,
    details: [{ label: translate(locale, 'siteReminders.email.detailsLabel'), value: body }],
    messageBody: translate(locale, 'siteReminders.email.body', { title, body }),
    ctaLabel: translate(locale, 'siteReminders.email.ctaLabel'),
    ctaUrl: url,
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: `${title}\n${body}\n${url}`, logoUrl, companyId });
}

/** Client report 24 Dec 2026 P2-13: extra work reported on a site, to the person in charge, with a link to the report. */
export async function sendExtraWorkReportedEmail(params: {
  to: string;
  recipientName: string;
  companyName: string;
  reporter: string;
  title: string;
  project: string;
  url: string;
  locale?: TranslationLocale;
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const locale = params.locale ?? 'fr';
  const t = (key: string, vars?: Record<string, string>) => translate(locale, `amendments.reportEmail.${key}`, vars);
  const subject = t('subject', { title: params.title, project: params.project });
  const body = t('body', { name: params.reporter, title: params.title, project: params.project });
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl: params.logoUrl ?? null,
    subject,
    companyName: params.companyName,
    clientName: params.recipientName,
    documentLabel: t('documentLabel'),
    documentNumber: params.title,
    details: [
      { label: t('projectLabel'), value: params.project },
      { label: t('reporterLabel'), value: params.reporter },
    ],
    messageBody: body,
    ctaLabel: t('cta'),
    ctaUrl: params.url,
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName: params.companyName, to: params.to, subject, html, text: `${body}\n${params.url}`, logoUrl: params.logoUrl ?? null, companyId: params.companyId });
}

/**
 * M05/B2: tells an employee their absence request was approved, refused or cancelled (document email layout, no
 * attachment). EN/FR by the recipient's locale; texts in absences.email.* (lib/i18n/m05-messages.ts).
 */
export async function sendAbsenceReviewEmail({
  to,
  recipientName,
  companyName,
  typeLabel,
  period,
  statusLabel,
  note,
  url,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  recipientName: string;
  companyName: string;
  typeLabel: string;
  period: string;
  statusLabel: string;
  note?: string | null;
  url: string;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'absences.email.subject', { status: statusLabel, type: typeLabel });
  const details = [
    { label: translate(locale, 'absences.email.periodLabel'), value: period },
    { label: translate(locale, 'absences.email.statusLabel'), value: statusLabel },
  ];
  if (note) details.push({ label: translate(locale, 'absences.email.noteLabel'), value: note });
  const messageBody = translate(locale, 'absences.email.body', { type: typeLabel, period, status: statusLabel });
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: recipientName,
    documentLabel: translate(locale, 'absences.email.documentLabel'),
    documentNumber: typeLabel,
    details,
    messageBody,
    ctaLabel: translate(locale, 'absences.email.ctaLabel'),
    ctaUrl: url,
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: `${messageBody}\n${url}`, logoUrl, companyId });
}

/**
 * M03/B5: sends a secure share link (document version, quote or invoice PDF). One email per recipient so
 * recipients never see each other's address. Same layout as the document emails, without a PDF attached.
 */
export async function sendShareLink({
  to,
  senderName,
  companyName,
  fileName,
  expiresAt,
  message,
  url,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  senderName: string;
  companyName: string;
  fileName: string;
  expiresAt: string;
  message?: string | null;
  url: string;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'share.email.subject', { company: companyName || 'ROBY-HUB', fileName });
  const intro = translate(locale, 'share.email.body', { sender: senderName, fileName, expiresAt });
  const messageBody = message ? `${intro}\n\n${message}` : intro;
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: to,
    documentLabel: translate(locale, 'share.email.documentLabel'),
    documentNumber: fileName,
    details: [{ label: translate(locale, 'share.email.expiresLabel'), value: expiresAt }],
    messageBody,
    ctaLabel: translate(locale, 'share.email.ctaLabel'),
    ctaUrl: url,
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: `${messageBody}\n${url}`, logoUrl, companyId });
}

// ── M06/B6: project chat emails ───────────────────────────────────

/**
 * M06/B6: invitation of an external participant (customer, supplier, architect, subcontractor) to a project's
 * conversations. The magic link carries the raw token: it is only ever written here (and returned once to the
 * inviting manager). EN/FR by the company owner's locale; texts in external.email.invite.* (lib/i18n/m06-messages.ts).
 */
export async function sendExternalInviteEmail({
  to,
  participantName,
  companyName,
  projectName,
  inviterName,
  url,
  expiresAt,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  participantName: string;
  companyName: string;
  projectName: string;
  inviterName: string;
  url: string;
  expiresAt: Date;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const expires = formatDateTime(expiresAt, locale);
  const subject = translate(locale, 'external.email.invite.subject', { company: companyName || 'ROBY-HUB', project: projectName });
  const messageBody = translate(locale, 'external.email.invite.body', { inviter: inviterName, company: companyName || 'ROBY-HUB', project: projectName });
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: participantName,
    documentLabel: translate(locale, 'external.email.invite.documentLabel'),
    documentNumber: projectName,
    details: [{ label: translate(locale, 'external.email.invite.expiresLabel'), value: expires }],
    messageBody,
    ctaLabel: translate(locale, 'external.email.invite.ctaLabel'),
    ctaUrl: url,
    ctaNote: translate(locale, 'external.email.invite.ctaNote'),
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: `${messageBody}\n${url}`, logoUrl, companyId });
}

/**
 * M06/B6: digest of new messages from the company in a participant's project conversations (at most one per
 * participant per 15 minutes, lib/chat/digest.ts). Authors appear by display name only (never internal emails or
 * phones). There is no link: only the SHA-256 of the magic link is stored, so the participant opens the link from
 * their invitation. EN/FR by the company owner's locale; texts in external.email.digest.*.
 */
export async function sendExternalDigestEmail({
  to,
  participantName,
  companyName,
  projectName,
  messages,
  moreCount = 0,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  participantName: string;
  companyName: string;
  projectName: string;
  messages: Array<{ author: string; thread: string; excerpt: string; at: Date }>;
  moreCount?: number;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'external.email.digest.subject', { company: companyName || 'ROBY-HUB', project: projectName });
  const lines = messages.map((message) => `${formatDateTime(message.at, locale)} · ${message.thread} · ${message.author}: ${message.excerpt}`);
  if (moreCount > 0) lines.push(translate(locale, 'external.email.digest.more', { count: moreCount }));
  const intro = translate(locale, 'external.email.digest.body', { company: companyName || 'ROBY-HUB', project: projectName });
  const messageBody = `${intro}\n\n${lines.join('\n')}\n\n${translate(locale, 'external.email.digest.useInviteLink')}`;
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: participantName,
    documentLabel: translate(locale, 'external.email.digest.documentLabel'),
    documentNumber: projectName,
    details: [{ label: translate(locale, 'external.email.digest.countLabel'), value: String(messages.length + moreCount) }],
    messageBody,
    showPdfAttached: false,
    locale,
  });
  await sendLayoutEmail({ companyName, to, subject, html, text: messageBody, logoUrl, companyId });
}

// M07/B5
/**
 * M07/B5: "an invoice is ready to issue" email to a manager (invoice-schedule pass, lib/cron/invoice-schedule-pass.ts).
 * ROBY never issues the invoice itself: the email links to the project's billing tab with the step preselected.
 * EN/FR by the recipient's locale; texts in billing.email.*.
 */
export async function sendInvoiceProposalEmail({
  to,
  recipientName,
  companyName,
  projectLabel,
  stepLabel,
  plannedDate,
  link,
  locale = 'fr',
  logoUrl = null,
  companyId = null,
}: {
  to: string;
  recipientName: string;
  companyName: string;
  projectLabel: string;
  stepLabel: string;
  plannedDate: string;
  link: string;
  locale?: TranslationLocale;
  /** Client report 18 Dec 2026 (I16): the company logo (inline image): its URL, or the company to read it from. */
  logoUrl?: string | null;
  companyId?: unknown;
}) {
  const subject = translate(locale, 'billing.email.proposalSubject', { project: projectLabel });
  const messageBody = translate(locale, 'billing.email.proposalBody', { step: stepLabel, date: plannedDate, project: projectLabel });
  const details = [
    { label: translate(locale, 'billing.email.proposalStepLabel'), value: stepLabel },
    { label: translate(locale, 'billing.email.proposalDateLabel'), value: plannedDate },
  ];
  const html = buildDocumentEmailTemplate({
    showLogo: true,
    logoUrl,
    subject,
    companyName,
    clientName: recipientName,
    documentLabel: translate(locale, 'billing.email.proposalDocumentLabel'),
    documentNumber: projectLabel,
    details,
    messageBody,
    locale,
    ctaLabel: translate(locale, 'billing.email.openLabel'),
    ctaUrl: link,
    showPdfAttached: false,
  });
  const text = [messageBody, '', ...details.map((detail) => `${detail.label}: ${detail.value}`), '', `${translate(locale, 'billing.email.openLabel')}: ${link}`].join('\n');
  await sendLayoutEmail({ companyName, to, subject, html, text, logoUrl, companyId });
}
// end M07/B5

// M07/B4
/**
 * M07/B4: amendment approval email (pattern of sendSignLink): one message to every recipient with the amendment PDF
 * attached and the public link `${APP_URL}/amendment/<token>` (the raw token exists only here; only its SHA-256 is
 * stored). Amount = the amendment's signed total incl. VAT (cents). Texts in amendments.email.* (EN/FR by locale).
 */
export async function sendAmendmentEmail({
  to,
  clientName,
  companyName,
  amendmentNumber,
  projectName,
  totalInclTax,
  validUntil,
  url,
  messageBody = null,
  locale = 'fr',
  pdfBuffer,
  projectTermLabel = null,
  garage = false,
  logoUrl = null,
  cc = [],
  pixelUrls = {},
}: {
  /** Client spec 21 Dec 2026 §1.3 (G3): the first address is the main recipient (the only one with the signing link). */
  to: string[];
  /** Copies: the PDF, no signing link (one e-mail each). */
  cc?: string[];
  pixelUrls?: Record<string, string>;
  clientName: string;
  companyName: string;
  amendmentNumber: string;
  /** Garages: « Travaux supplémentaires » wording (garage.amendmentWording.email.*, automotive requirements §8). */
  garage?: boolean;
  projectName: string;
  /** M09/B7: company / template term for "project" (null = the built-in label). */
  projectTermLabel?: string | null;
  totalInclTax: number;
  validUntil: Date | string;
  url: string;
  messageBody?: string | null;
  locale?: TranslationLocale;
  /** Client report 17 Dec 2026 (I16). */
  logoUrl?: string | null;
  pdfBuffer: Buffer;
}) {
  const formatDay = (value: Date | string) =>
    new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value));
  const formattedTotal = new Intl.NumberFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { style: 'currency', currency: 'EUR' }).format(totalInclTax / 100);
  const subject = amendmentText(locale, 'amendments.email.subject', garage, { number: amendmentNumber, project: projectName });
  const body = messageBody?.trim() ? messageBody.trim() : amendmentText(locale, 'amendments.email.body', garage, { number: amendmentNumber, project: projectName });
  const details = [
    { label: projectTermLabel || translate(locale, 'amendments.email.projectLabel'), value: projectName },
    { label: translate(locale, 'amendments.email.amountLabel'), value: formattedTotal },
    { label: translate(locale, 'amendments.email.validUntilLabel'), value: formatDay(validUntil) },
  ];
  const build = (withLink: boolean, notice: string | null) => {
    const message = notice ? `${notice}\n\n${body}` : body;
    const html = buildDocumentEmailTemplate({
      logoUrl: logoUrl,
      subject,
      companyName,
      clientName,
      documentLabel: amendmentText(locale, 'amendments.email.documentLabel', garage),
      documentNumber: amendmentNumber,
      details,
      messageBody: message,
      locale,
      ...(withLink
        ? { ctaLabel: amendmentText(locale, 'amendments.email.ctaLabel', garage), ctaUrl: url, ctaNote: translate(locale, 'amendments.email.ctaNote') }
        : {}),
    });
    const text = [message, '', ...details.map((detail) => `${detail.label}: ${detail.value}`), ...(withLink ? ['', url] : [])].join('\n');
    return { html, text };
  };
  // Client spec 21 Dec 2026 §1.3 (G3): only the main recipient can sign; copies get the PDF without the link.
  const [main, ...legacyCopies] = to;
  const copies = [...new Set([...legacyCopies, ...cc])].filter((email) => email !== main);
  const mainMail = build(true, null);
  await sendDocumentEmail({ logoUrl, to: main, subject, html: mainMail.html, text: mainMail.text, companyName, attachmentFilename: `${amendmentNumber}.pdf`, pdfBuffer, trackingPixelUrl: pixelUrls[main] ?? null });
  for (const copy of copies) {
    const copyMail = build(false, translate(locale, 'sendDialog.copyNotice', { to: main }));
    await sendDocumentEmail({ logoUrl, to: copy, subject, html: copyMail.html, text: copyMail.text, companyName, attachmentFilename: `${amendmentNumber}.pdf`, pdfBuffer, trackingPixelUrl: pixelUrls[copy] ?? null });
  }
}
// end M07/B4

// M07/B6
/**
 * M07/B6: completion report emails. kind "request": the secure signing link (`${APP_URL}/completion/<token>`, the
 * raw token exists only here), no attachment. kind "signed": the signed PDF attached (copy for the customer).
 * EN/FR texts in completion.email.*.
 */
export async function sendCompletionEmail({
  kind,
  to,
  clientName,
  companyName,
  projectName,
  completionDate,
  url = null,
  expiresAt = null,
  messageBody = null,
  pdfBuffer = null,
  attachmentFilename = 'completion-report.pdf',
  locale = 'fr',
  garage = false,
  logoUrl = null,
}: {
  kind: 'request' | 'signed';
  to: string[];
  clientName: string;
  companyName: string;
  projectName: string;
  completionDate: Date;
  url?: string | null;
  expiresAt?: Date | null;
  messageBody?: string | null;
  pdfBuffer?: Buffer | null;
  attachmentFilename?: string;
  locale?: TranslationLocale;
  /** Client report 17 Dec 2026 (I16). */
  logoUrl?: string | null;
  /** Garage trade (§14): « Contrôle et restitution » wording. */
  garage?: boolean;
}) {
  const ct = (key: string, vars?: Record<string, string | number>) => completionText(locale, `completion.email.${key}`, garage, vars);
  const vars = { company: companyName || 'ROBY-HUB', project: projectName };
  const subject = ct(kind === 'request' ? 'requestSubject' : 'signedSubject', vars);
  const body = messageBody?.trim() ? messageBody.trim() : ct(kind === 'request' ? 'requestBody' : 'signedBody', vars);
  const day = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(completionDate);
  const details = [{ label: ct('dateLabel'), value: day }];
  if (kind === 'request' && expiresAt) details.push({ label: ct('expiresLabel'), value: formatDateTime(expiresAt, locale) });
  const html = buildDocumentEmailTemplate({
    logoUrl: logoUrl,
    subject,
    companyName,
    clientName,
    documentLabel: ct('documentLabel'),
    documentNumber: projectName,
    details,
    messageBody: body,
    ...(kind === 'request' && url
      ? { ctaLabel: ct('ctaLabel'), ctaUrl: url, ctaNote: ct('ctaNote') }
      : {}),
    showPdfAttached: kind === 'signed',
    locale,
  });
  const text = [body, '', ...details.map((detail) => `${detail.label}: ${detail.value}`), ...(kind === 'request' && url ? ['', url] : [])].join('\n');
  return sendDocumentEmail({
    logoUrl: logoUrl,
    to: to.join(', '),
    subject,
    html,
    text,
    companyName,
    attachmentFilename,
    pdfBuffer: kind === 'signed' && pdfBuffer ? pdfBuffer : undefined,
  });
}
// end M07/B6

// M09/B4
export type LicenceEmailEvent = 'trial_ended' | 'period_ended' | 'grace_ended' | 'expired' | 'renewal';

/**
 * M09/B4: licence notice to a company administrator (daily licence cron, lib/cron/licence-pass.ts): trial ended,
 * grace period started, account suspended, cancelled licence ended, renewal in 7 days. `date` / `accessEndsAt` are
 * already formatted in the recipient's locale. Texts in adminCommercial.licence.* (EN/FR by locale).
 */
export async function sendLicenceEmail({
  to,
  recipientName,
  companyName,
  event,
  date,
  accessEndsAt = '',
  planLabel = '',
  link,
  locale = 'fr',
}: {
  to: string;
  recipientName: string;
  companyName: string;
  event: LicenceEmailEvent;
  date: string;
  accessEndsAt?: string;
  planLabel?: string;
  link: string;
  locale?: TranslationLocale;
}) {
  const subject = translate(locale, `adminCommercial.licence.subject_${event}`);
  const messageBody = translate(locale, `adminCommercial.licence.${event}`, { date, accessEndsAt });
  const details = [{ label: translate(locale, 'adminCommercial.licence.dateLabel'), value: date }];
  if (planLabel) details.push({ label: translate(locale, 'adminCommercial.licence.planLabel'), value: planLabel });
  const html = buildDocumentEmailTemplate({
    // Client report 18 Dec 2026 (I16): a message of ROBY-HUB itself carries the platform logo, inline.
    platformLogo: true,
    subject,
    companyName,
    clientName: recipientName,
    documentLabel: translate(locale, 'adminCommercial.licence.documentLabel'),
    documentNumber: companyName,
    details,
    messageBody,
    locale,
    ctaLabel: translate(locale, 'adminCommercial.licence.openLabel'),
    ctaUrl: link,
    showPdfAttached: false,
  });
  const text = [messageBody, '', ...details.map((detail) => `${detail.label}: ${detail.value}`), '', `${translate(locale, 'adminCommercial.licence.openLabel')}: ${link}`].join('\n');
  const emailTransporter = await ConnectEmailClient();
  if (!emailTransporter) {
    throw new Error('Failed to connect to email service');
  }
  await emailTransporter.sendMail({
    from: `"ROBY-HUB" <${process.env.EMAIL_USER_V2 || process.env.EMAIL_USER}>`,
    to,
    subject,
    html,
    text,
    attachments: platformLogoAttachments(html),
  });
}
// end M09/B4
