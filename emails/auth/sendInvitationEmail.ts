import ConnectEmailClient from "../connectEmailClient";
import { authEmailLayout } from "./authEmailLayout";
import { emailLogoImg, withInlineLogo } from "@/lib/email-logo";

type Locale = "en" | "fr";

type SendInvitationEmailParams = {
  email: string;
  invitationUrl: string;
  invitedByName?: string;
  inviteeName?: string;
  role: string;
  expiresAt?: Date | string | null;
  companyName?: string;
  companyLogoUrl?: string;
  locale?: Locale;
  /** The email already has a ROBY-HUB login: it joins with its usual password. */
  hasAccount?: boolean;
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const roleLabels: Record<Locale, Record<string, string>> = {
  en: {
    administrator: "Admin",
    manager: "Manager",
    standard_user: "Standard user",
    secretary: "Secretary",
    technician: "Technician",
    read_only: "Read-only user",
    external_accountant: "Accountant",
  },
  fr: {
    administrator: "Admin",
    manager: "Manager",
    standard_user: "Utilisateur standard",
    secretary: "Secretaire",
    technician: "Technicien",
    read_only: "Lecture seule",
    external_accountant: "Comptable",
  },
};

const t = {
  en: {
    subject: (workspaceName: string) => `You are invited to join ${workspaceName}`,
    heading: (workspaceName: string) => `Invitation to ${workspaceName}`,
    greeting: (name?: string) => (name ? `Hello ${name},` : "Hello,"),
    intro: (workspaceName: string) => `You have been invited to join the ${workspaceName} workspace on ROBY-HUB.`,
    existingAccount:
      "You already have a ROBY-HUB account with this email address: open the invitation and enter your usual password. Forgot it? Use “Forgot your password?” on the invitation page, you will come straight back to it. You can also simply sign in to ROBY-HUB: the invitation is offered there.",
    workspace: (workspaceName: string) => `Workspace: ${workspaceName}`,
    invitedBy: (name: string) => `Invited by: ${name}`,
    role: (role: string) => `Assigned role: ${role}`,
    expiresAt: (value: string) => `Invitation expires: ${value}`,
    cta: "Accept invitation",
    fallback:
      "If the button does not work, copy and paste this URL in your browser:",
    ignore: "If you were not expecting this invitation, you can ignore this email.",
    plainText: (params: {
      inviteeName?: string;
      invitationUrl: string;
      roleLabel: string;
      workspaceName: string;
      invitedByName?: string;
      expiresAt?: string;
      existingAccount?: string;
    }) => {
      const intro = params.inviteeName ? `Hello ${params.inviteeName},` : "Hello,";
      const invitedByLine = params.invitedByName ? `Invited by: ${params.invitedByName}\n` : "";
      const expiresLine = params.expiresAt ? `Invitation expires: ${params.expiresAt}\n` : "";
      const accountLine = params.existingAccount ? `${params.existingAccount}\n\n` : "";
      return `${intro}\n\nYou have been invited to join the ${params.workspaceName} workspace on ROBY-HUB.\n\nWorkspace: ${params.workspaceName}\nAssigned role: ${params.roleLabel}\n${invitedByLine}${expiresLine}\nAccept invitation: ${params.invitationUrl}\n\n${accountLine}If you were not expecting this invitation, you can ignore this email.`;
    },
  },
  fr: {
    subject: (workspaceName: string) => `Vous êtes invité à rejoindre ${workspaceName}`,
    heading: (workspaceName: string) => `Invitation à ${workspaceName}`,
    greeting: (name?: string) => (name ? `Bonjour ${name},` : "Bonjour,"),
    intro: (workspaceName: string) => `Vous avez été invité à rejoindre l'espace ${workspaceName} sur ROBY-HUB.`,
    existingAccount:
      "Vous avez déjà un compte ROBY-HUB avec cette adresse e-mail : ouvrez l'invitation et saisissez votre mot de passe habituel. Vous l'avez oublié ? Utilisez « Mot de passe oublié ? » sur la page de l'invitation, vous y reviendrez directement. Vous pouvez aussi simplement vous connecter à ROBY-HUB : l'invitation vous y est proposée.",
    workspace: (workspaceName: string) => `Espace : ${workspaceName}`,
    invitedBy: (name: string) => `Invité par : ${name}`,
    role: (role: string) => `Rôle attribué : ${role}`,
    expiresAt: (value: string) => `Invitation valide jusqu'au : ${value}`,
    cta: "Accepter l'invitation",
    fallback:
      "Si le bouton ne fonctionne pas, copiez-collez ce lien dans votre navigateur :",
    ignore: "Si vous n'attendiez pas cette invitation, vous pouvez ignorer cet e-mail.",
    plainText: (params: {
      inviteeName?: string;
      invitationUrl: string;
      roleLabel: string;
      workspaceName: string;
      invitedByName?: string;
      expiresAt?: string;
      existingAccount?: string;
    }) => {
      const intro = params.inviteeName ? `Bonjour ${params.inviteeName},` : "Bonjour,";
      const invitedByLine = params.invitedByName ? `Invité par : ${params.invitedByName}\n` : "";
      const expiresLine = params.expiresAt ? `Invitation valide jusqu'au : ${params.expiresAt}\n` : "";
      const accountLine = params.existingAccount ? `${params.existingAccount}\n\n` : "";
      return `${intro}\n\nVous avez été invité à rejoindre l'espace ${params.workspaceName} sur ROBY-HUB.\n\nEspace : ${params.workspaceName}\nRôle attribué : ${params.roleLabel}\n${invitedByLine}${expiresLine}\nAccepter l'invitation : ${params.invitationUrl}\n\n${accountLine}Si vous n'attendiez pas cette invitation, vous pouvez ignorer cet e-mail.`;
    },
  },
} as const;

function formatExpiry(value: Date | string | null | undefined, locale: Locale) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const formatLocale = locale === "fr" ? "fr-FR" : "en-GB";
  return new Intl.DateTimeFormat(formatLocale, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export async function sendInvitationEmail({
  email,
  invitationUrl,
  invitedByName,
  inviteeName,
  role,
  expiresAt,
  companyName,
  companyLogoUrl,
  locale = "fr",
  hasAccount = false,
}: SendInvitationEmailParams) {
  try {
    const emailTransporter = await ConnectEmailClient();

    if (!emailTransporter) {
      return { success: false, message: "Failed to connect to email client" };
    }

    const labels = t[locale];
    const workspaceName = companyName?.trim() || "ROBY-HUB";
    const subject = labels.subject(workspaceName);
    const heading = labels.heading(workspaceName);
    const roleLabel = roleLabels[locale][role] || role;
    const formattedExpiry = formatExpiry(expiresAt, locale);

    const detailRows: string[] = [
      `<p style="margin:0 0 8px;font-size:14px;color:#374151;line-height:1.6;">${escapeHtml(labels.workspace(workspaceName))}</p>`,
      `<p style="margin:0 0 8px;font-size:14px;color:#374151;line-height:1.6;">${escapeHtml(labels.role(roleLabel))}</p>`,
    ];

    if (invitedByName) {
      detailRows.push(
        `<p style="margin:0 0 8px;font-size:14px;color:#374151;line-height:1.6;">${escapeHtml(labels.invitedBy(invitedByName))}</p>`
      );
    }

    if (formattedExpiry) {
      detailRows.push(
        `<p style="margin:0 0 8px;font-size:14px;color:#374151;line-height:1.6;">${escapeHtml(labels.expiresAt(formattedExpiry))}</p>`
      );
    }

    const logoMarkup = companyLogoUrl
      ? `
      <div style="margin:0 0 16px;">
        ${emailLogoImg(escapeHtml(workspaceName), "max-height:56px;width:auto;display:block;border:0;")}
      </div>
      `
      : "";

    const content = `
      ${logoMarkup}
      <h2 style="margin:0 0 6px;font-size:18px;font-weight:700;color:#1a2e44;">${escapeHtml(heading)}</h2>
      <div style="height:1px;background:#e2e5e9;margin:16px 0;"></div>

      <p style="margin:0 0 14px;font-size:14px;color:#374151;line-height:1.6;">${escapeHtml(labels.greeting(inviteeName))}</p>
      <p style="margin:0 0 14px;font-size:14px;color:#374151;line-height:1.6;">${escapeHtml(labels.intro(workspaceName))}</p>

      ${detailRows.join("")}

      <table cellpadding="0" cellspacing="0" style="margin:18px 0 20px;">
        <tr>
          <td style="background:#1a2e44;padding:12px 28px;">
            <a href="${escapeHtml(invitationUrl)}" target="_blank" class="cta-button" style="color:#ffffff !important;text-decoration:none;font-size:14px;font-weight:600;display:block;">
              ${escapeHtml(labels.cta)}
            </a>
          </td>
        </tr>
      </table>

      <p style="margin:0 0 8px;font-size:13px;color:#6b7280;">${escapeHtml(labels.fallback)}</p>
      <p style="margin:0 0 18px;font-size:12px;word-break:break-all;color:#1f2937;">${escapeHtml(invitationUrl)}</p>
      ${hasAccount ? `<p style="margin:0 0 18px;font-size:13px;color:#374151;line-height:1.6;">${escapeHtml(labels.existingAccount)}</p>` : ""}

      <p style="margin:0;font-size:13px;color:#6b7280;">${escapeHtml(labels.ignore)}</p>
    `;

    // Client report 17 Dec 2026 (I16 follow-up): the workspace logo is attached inline (read from storage), never a
    // bucket URL the mail app may not load; without a readable logo the block is removed.
    const sent = await withInlineLogo(authEmailLayout({ title: subject, locale, content }), companyLogoUrl);
    await emailTransporter.sendMail({
      from: `"ROBY-HUB" <${process.env.EMAIL_USER_V2 || process.env.EMAIL_USER}>`,
      to: email,
      subject,
      html: sent.html,
      attachments: sent.attachments,
      text: labels.plainText({
        inviteeName,
        invitationUrl,
        workspaceName,
        roleLabel,
        invitedByName,
        expiresAt: formattedExpiry || undefined,
        existingAccount: hasAccount ? labels.existingAccount : undefined,
      }),
    });

    return { success: true, message: "Invitation email sent successfully" };
  } catch (error) {
    console.error("Error sending invitation email:", error);
    return { success: false, message: "Error sending invitation email" };
  }
}
