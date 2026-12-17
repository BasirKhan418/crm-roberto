import { emailLogoImg } from '@/lib/email-logo';
interface QuoteEmailData {
  messageBody: string;
  subject: string;
  company: {
    companyName: string;
    ownerName: string;
    address: string;
    phone: string;
    email: string;
    vatNumber: string;
    logoUrl: string | null;
  } | null;
  client: {
    fullName: string;
    companyName: string | null;
    email: string | null;
  };
  quote: {
    quoteNumber: string;
    date: string;
    totalIncludingTax: string;
    validityDays: number;
    /** v3 I25: the quote's subject, shown in the summary. */
    subject?: string | null;
  };
  locale: 'en' | 'fr';
  signLinkUrl?: string | null;
  /** v3 I25: Reply-To is the company: the footer says the client can answer this e-mail. */
  canReply?: boolean;
}

/** v3 I25: the company's message already greets the client ("Bonjour Jean,"): no second greeting then. */
export function startsWithGreeting(message: string): boolean {
  return /^\s*(bonjour|bonsoir|madame|monsieur|mesdames|messieurs|cher|chère|chers|hello|hi|dear|good (morning|afternoon|evening))\b/i.test(message);
}

const t = {
  en: {
    greeting: 'Hello',
    preheader: 'Your quote is ready. Review the attached PDF and sign securely online.',
    quoteLabel: 'Quote',
    dateLabel: 'Date',
    amountLabel: 'Total incl. tax',
    validityLabel: 'Validity',
    days: 'days',
    ctaLabel: 'Review and sign the quote',
    ctaNote: 'Secure link, valid for 30 days.',
    fallbackLabel: 'If the button does not work, open this link:',
    pdfNote: 'The quote is attached to this e-mail as a PDF.',
    subjectLabel: 'Subject',
    colon: ':',
    replyNote: 'You can reply directly to this e-mail.',
    sentBy: 'Sent by',
    phoneLabel: 'Phone',
    emailLabel: 'Email',
    addressLabel: 'Address',
    vatLabel: 'VAT',
    footerNote: 'This email was sent automatically. Please do not reply directly to this address.',
  },
  fr: {
    greeting: 'Bonjour',
    preheader: 'Votre devis est prêt. Consultez le PDF en pièce jointe et signez en ligne via un lien sécurisé.',
    quoteLabel: 'Devis',
    dateLabel: 'Date',
    amountLabel: 'Total TTC',
    validityLabel: 'Validité',
    days: 'jours',
    ctaLabel: 'Consulter et signer le devis',
    ctaNote: 'Lien sécurisé, valable 30 jours.',
    fallbackLabel: 'Si le bouton ne fonctionne pas, ouvrez ce lien\u00a0:',
    pdfNote: 'Le devis est joint à cet e-mail au format PDF.',
    subjectLabel: 'Objet',
    colon: '\u00a0:',
    replyNote: 'Vous pouvez répondre directement à cet e-mail.',
    sentBy: 'Envoyé par',
    phoneLabel: 'Téléphone',
    emailLabel: 'E-mail',
    addressLabel: 'Adresse',
    vatLabel: 'TVA',
    footerNote: 'Cet e-mail a été envoyé automatiquement. Merci de ne pas y répondre directement.',
  },
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function getQuoteEmailTemplate(data: QuoteEmailData): string {
  const labels = t[data.locale];
  const company = data.company;
  const client = data.client;
  const quote = data.quote;

  const companyName = escapeHtml(company?.companyName || company?.ownerName || 'Our Company');
  const companyEmail = escapeHtml(company?.email || '');
  const companyPhone = escapeHtml(company?.phone || '');
  const companyAddress = escapeHtml(company?.address || '');
  const companyVat = company?.vatNumber ? escapeHtml(company.vatNumber) : '';
  const logoUrl = company?.logoUrl || '';

  const clientName = escapeHtml(client.fullName || '');
  const clientCompany = client.companyName ? escapeHtml(client.companyName) : '';

  const htmlBody = escapeHtml(data.messageBody).replace(/\n/g, '<br>');
  const signLinkUrl = data.signLinkUrl ? escapeHtml(data.signLinkUrl) : null;
  const greetingLine = startsWithGreeting(data.messageBody) ? '' : clientName ? `${labels.greeting} ${clientName},` : `${labels.greeting},`;
  const summaryRow = (label: string, value: string) =>
    `<tr><td style="padding:3px 12px 3px 0;font-size:13px;color:#64748b;white-space:nowrap;vertical-align:top;">${label}</td><td style="padding:3px 0;font-size:14px;font-weight:600;color:#0f172a;">${value}</td></tr>`;
  const summaryRows = [
    summaryRow(labels.quoteLabel, escapeHtml(quote.quoteNumber)),
    quote.subject ? summaryRow(labels.subjectLabel, escapeHtml(quote.subject)) : '',
    summaryRow(labels.dateLabel, escapeHtml(quote.date)),
    summaryRow(labels.amountLabel, escapeHtml(quote.totalIncludingTax)),
    summaryRow(labels.validityLabel, `${quote.validityDays} ${labels.days}`),
  ].filter(Boolean).join('\n');
  const preheader = escapeHtml(`${labels.preheader} ${labels.quoteLabel} ${quote.quoteNumber}.`);

  // Client report 17 Dec 2026 (I16): the logo is an inline attachment (cid), never the remote URL; when it cannot be
  // loaded lib/email-logo removes the block, and the company name below stays.
  const logoBlock = logoUrl
    ? `${emailLogoImg(companyName, 'display:block;max-width:180px;max-height:60px;height:auto;margin:0 0 8px;')}<div style="font-size:16px;font-weight:700;color:#1a2e44;letter-spacing:-0.2px;">${companyName}</div>`
    : `<div style="font-size:20px;font-weight:700;color:#1a2e44;letter-spacing:-0.3px;">${companyName}</div>`;

  const companyDetailsRows = [
    companyPhone ? `<tr><td style="padding:2px 0;color:#6b7280;font-size:12px;">${labels.phoneLabel}${labels.colon} ${companyPhone}</td></tr>` : '',
    companyEmail ? `<tr><td style="padding:2px 0;color:#6b7280;font-size:12px;">${labels.emailLabel}${labels.colon} ${companyEmail}</td></tr>` : '',
    companyAddress ? `<tr><td style="padding:2px 0;color:#6b7280;font-size:12px;">${labels.addressLabel}${labels.colon} ${companyAddress}</td></tr>` : '',
    companyVat ? `<tr><td style="padding:2px 0;color:#6b7280;font-size:12px;">${labels.vatLabel}${labels.colon} ${companyVat}</td></tr>` : '',
  ].filter(Boolean).join('\n');

  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="${data.locale}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <meta http-equiv="X-UA-Compatible" content="IE=edge">
  <meta name="x-apple-disable-message-reformatting">
  <meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
  <title>${escapeHtml(data.subject)}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:AllowPNG/>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
  <style type="text/css">
    /* === RESET === */
    body, table, td, p, a, li, blockquote {
      -webkit-text-size-adjust: 100%;
      -ms-text-size-adjust: 100%;
    }
    body {
      margin: 0 !important;
      padding: 0 !important;
      width: 100% !important;
      min-width: 100% !important;
      background: #eef2f6;
      font-family: 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    table {
      border-spacing: 0;
      border-collapse: collapse;
      mso-table-lspace: 0pt;
      mso-table-rspace: 0pt;
    }
    td { padding: 0; }
    img {
      border: 0;
      display: block;
      -ms-interpolation-mode: bicubic;
      max-width: 100%;
      height: auto;
    }
    /* Prevent iOS blue links */
    a[x-apple-data-detectors] {
      color: inherit !important;
      text-decoration: none !important;
      font-size: inherit !important;
      font-family: inherit !important;
      font-weight: inherit !important;
      line-height: inherit !important;
    }
    /* Gmail fix */
    u + #body a {
      color: inherit;
      text-decoration: none;
      font-size: inherit;
      font-family: inherit;
      font-weight: inherit;
      line-height: inherit;
    }

    .main-wrapper {
      width: 100%;
      max-width: 640px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #d8dee6;
    }

    /* Client report 16 Dec 2026: this rule said white background and dark text (#0f172a !important); mail apps
       that keep the class over the inline style drew dark text on the dark button. Same colours as the inline style. */
    /* Client report 17 Dec 2026 (I17): a visited / hovered link must stay white on the dark button. */
    a.cta-button, a.cta-button:link, a.cta-button:visited, a.cta-button:hover, a.cta-button:active,
    a.cta-button span { color: #ffffff !important; text-decoration: none !important; }

    .cta-button {
      display: inline-block;
      background: #0f172a;
      color: #ffffff !important;
      padding: 16px 28px;
      border-radius: 999px;
      text-decoration: none;
      font-size: 15px;
      font-weight: 700;
      mso-padding-alt: 0;
      text-align: center;
    }

    /* ============================
       MOBILE RESPONSIVE STYLES
       ============================ */

    /* Tablets & large phones (≤640px) */
    @media only screen and (max-width: 640px) {
      .main-wrapper {
        width: 100% !important;
        min-width: 100% !important;
        border-left: 0 !important;
        border-right: 0 !important;
      }
      .outer-padding {
        padding: 12px 0 !important;
      }
    }

    /* Standard phones (≤480px) */
    @media only screen and (max-width: 480px) {
      .section-pad {
        padding-left: 16px !important;
        padding-right: 16px !important;
      }
      .inner-pad {
        padding: 18px 16px !important;
      }
      .hero-pad {
        padding: 20px 16px !important;
      }
      .hero-title {
        font-size: 22px !important;
        line-height: 1.25 !important;
      }
      .hero-body {
        font-size: 14px !important;
      }
      /* Stack 2-col grid into single column */
      .half-col {
        display: block !important;
        width: 100% !important;
        max-width: 100% !important;
        padding-left: 0 !important;
        padding-right: 0 !important;
      }
      .half-col-spacer {
        display: block !important;
        height: 10px !important;
        width: 100% !important;
        font-size: 0 !important;
        line-height: 0 !important;
      }
      .stat-value {
        font-size: 16px !important;
      }
      /* Stack 3-col steps into single column */
      .step-col {
        display: block !important;
        width: 100% !important;
        max-width: 100% !important;
        padding-left: 0 !important;
        padding-right: 0 !important;
      }
      .step-spacer {
        display: block !important;
        height: 10px !important;
        width: 100% !important;
        font-size: 0 !important;
        line-height: 0 !important;
      }
      .step-inner {
        padding: 14px !important;
      }
      .step-num {
        width: 24px !important;
        height: 24px !important;
        line-height: 24px !important;
        font-size: 11px !important;
      }
      .step-title {
        font-size: 13px !important;
        margin-top: 10px !important;
      }
      .step-body {
        font-size: 12px !important;
      }
      /* CTA section */
      .cta-section-pad {
        padding: 20px 16px !important;
      }
      .cta-title {
        font-size: 20px !important;
      }
      .cta-button {
        display: block !important;
        width: 100% !important;
        padding: 16px 12px !important;
        text-align: center !important;
        box-sizing: border-box !important;
        font-size: 15px !important;
      }
      .fallback-box {
        padding: 12px !important;
      }
      .fallback-url {
        font-size: 12px !important;
      }
      /* Message section */
      .message-pad {
        padding: 18px 16px !important;
      }
      .message-body {
        font-size: 14px !important;
        line-height: 1.7 !important;
      }
      /* Footer */
      .footer-pad {
        padding: 18px 16px !important;
      }
      .footer-bar {
        padding: 16px !important;
      }
    }

    /* Small phones (≤375px — iPhone SE, older Androids) */
    @media only screen and (max-width: 375px) {
      .section-pad {
        padding-left: 12px !important;
        padding-right: 12px !important;
      }
      .inner-pad {
        padding: 14px 12px !important;
      }
      .hero-pad {
        padding: 16px 12px !important;
      }
      .hero-title {
        font-size: 20px !important;
      }
      .hero-body {
        font-size: 13px !important;
      }
      .badge {
        font-size: 10px !important;
        padding: 5px 10px !important;
      }
      .stat-label {
        font-size: 10px !important;
      }
      .stat-value {
        font-size: 15px !important;
      }
      .cta-title {
        font-size: 18px !important;
      }
      .cta-button {
        padding: 14px 10px !important;
        font-size: 14px !important;
      }
      .step-title {
        font-size: 12px !important;
      }
      .step-body {
        font-size: 11px !important;
      }
      .footer-bar {
        padding: 14px 12px !important;
      }
    }

    /* Extra-small phones (≤320px — iPhone 5/SE1, Galaxy S3) */
    @media only screen and (max-width: 320px) {
      .section-pad {
        padding-left: 10px !important;
        padding-right: 10px !important;
      }
      .hero-title {
        font-size: 18px !important;
      }
      .hero-body {
        font-size: 12px !important;
      }
      .stat-value {
        font-size: 14px !important;
      }
      .cta-title {
        font-size: 16px !important;
      }
      .cta-button {
        font-size: 13px !important;
        padding: 12px 8px !important;
      }
    }
  </style>
</head>
<body id="body" style="margin:0;padding:0;background:#eef2f6;width:100%;">
  <!--[if mso]><span style="display:none!important;">&#8199;</span><![endif]-->
  <span style="display:none!important;visibility:hidden;opacity:0;color:transparent;height:0;width:0;overflow:hidden;mso-hide:all;font-size:0;line-height:0;max-height:0;">${preheader}&#8199;&#65279;&#847; &#8199;&#65279;&#847; &#8199;&#65279;&#847; &#8199;&#65279;&#847; &#8199;&#65279;&#847; &#8199;&#65279;&#847; &#8199;&#65279;&#847; &#8199;&#65279;&#847;</span>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f6;">
    <tr>
      <td align="center" class="outer-padding" style="padding:24px 8px;">

        <!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0" align="center"><tr><td><![endif]-->
        <table role="presentation" class="main-wrapper" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #d8dee6;">

          <!-- === TOP ACCENT BAR === -->
          <tr>
            <td style="height:6px;background:#0f172a;font-size:0;line-height:0;" aria-hidden="true">&nbsp;</td>
          </tr>

          <!-- === LOGO === -->
          <tr>
            <td class="section-pad" style="padding:24px 32px 18px;border-bottom:1px solid #e2e8f0;">
              ${logoBlock}
            </td>
          </tr>

          <!-- === MESSAGE (v3 I25: one greeting, the company's message first) === -->
          <tr>
            <td class="section-pad" style="padding:24px 32px 8px;">
              ${clientCompany ? `<p style="margin:0 0 4px;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#64748b;">${clientCompany}</p>` : ''}
              ${greetingLine ? `<p style="margin:0 0 16px;font-size:16px;font-weight:700;color:#0f172a;">${greetingLine}</p>` : ''}
              <div class="message-body" style="font-size:15px;line-height:1.75;color:#334155;">
                ${htmlBody}
              </div>
            </td>
          </tr>

          <!-- === SUMMARY === -->
          <tr>
            <td class="section-pad" style="padding:16px 32px 8px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;">
                <tr>
                  <td class="inner-pad" style="padding:16px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                      ${summaryRows}
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- === BUTTON === -->
          ${signLinkUrl
            ? `<tr>
                <td class="section-pad" align="left" style="padding:16px 32px 4px;">
                  <!--[if mso]>
                  <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${signLinkUrl}" style="height:48px;v-text-anchor:middle;width:260px;" arcsize="50%" fillcolor="#0f172a">
                    <w:anchorlock/>
                    <center style="color:#ffffff;font-family:'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;font-weight:700;">${labels.ctaLabel}</center>
                  </v:roundrect>
                  <![endif]-->
                  <!--[if !mso]><!-->
                  <a href="${signLinkUrl}" class="cta-button" style="display:inline-block;background:#0f172a;color:#ffffff !important;padding:15px 28px;border-radius:999px;text-decoration:none;font-size:15px;font-weight:700;text-align:center;min-width:200px;-webkit-text-size-adjust:none;"><span style="color:#ffffff !important;">${labels.ctaLabel}</span></a>
                  <!--<![endif]-->
                  <p style="margin:10px 0 0;font-size:12px;color:#64748b;">${labels.ctaNote}</p>
                  <p class="fallback-url" style="margin:6px 0 0;font-size:12px;line-height:1.6;color:#64748b;word-break:break-all;overflow-wrap:break-word;">
                    ${labels.fallbackLabel} <a href="${signLinkUrl}" style="color:#0f172a;text-decoration:underline;">${signLinkUrl}</a>
                  </p>
                </td>
              </tr>`
            : ''}

          <!-- === PDF === -->
          <tr>
            <td class="section-pad" style="padding:16px 32px 24px;">
              <p style="margin:0;font-size:13px;line-height:1.7;color:#475569;">${labels.pdfNote}</p>
            </td>
          </tr>

          <!-- === DIVIDER === -->
          <tr>
            <td class="section-pad" style="padding:0 32px;">
              <div style="height:1px;background:#e2e8f0;font-size:0;line-height:0;" aria-hidden="true">&nbsp;</div>
            </td>
          </tr>

          <!-- === COMPANY FOOTER === -->
          <tr>
            <td class="footer-pad" style="padding:24px 32px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td>
                    <p style="margin:0 0 8px;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:1px;color:#64748b;">
                      ${labels.sentBy}
                    </p>
                    <p style="margin:0 0 8px;font-size:16px;font-weight:700;color:#0f172a;">
                      ${companyName}
                    </p>
                    <table role="presentation" cellpadding="0" cellspacing="0">
                      ${companyDetailsRows}
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- === BOTTOM BAR === -->
          <tr>
            <td class="footer-bar" style="background:#0f172a;padding:20px 32px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td style="font-size:12px;color:#cbd5e1;">
                    &copy; ${new Date().getFullYear()} ${companyName}
                  </td>
                </tr>
                <tr>
                  <td style="font-size:11px;line-height:1.6;color:#94a3b8;padding-top:6px;">
                    ${data.canReply ? labels.replyNote : labels.footerNote}
                  </td>
                </tr>
              </table>
            </td>
          </tr>

        </table>
        <!--[if mso]></td></tr></table><![endif]-->

      </td>
    </tr>
  </table>
</body>
</html>`;
}