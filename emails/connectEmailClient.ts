import nodemailer from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer';

import { pushOutboxMessage, type OutboxMessage } from '@/lib/testing/outbox';

type JsonAddress = { address?: string; name?: string } | string;

function toAddressList(value: unknown): string[] {
  if (!value) return [];
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((entry: JsonAddress) => (typeof entry === 'string' ? entry : entry?.address || ''))
    .filter(Boolean);
}

/**
 * Test-only transport (EMAIL_TRANSPORT=memory). Messages are rendered by Nodemailer's
 * jsonTransport and captured in the in-process outbox instead of being sent.
 */
function createMemoryTransporter() {
  const transporter = nodemailer.createTransport({ jsonTransport: true });
  const send = transporter.sendMail.bind(transporter) as (mail: Mail.Options) => Promise<{ message: string; messageId?: string }>;

  const sendMail = async (mail: Mail.Options) => {
    // Read attachment metadata before sending: jsonTransport rewrites attachment content in place.
    const attachments = (Array.isArray(mail.attachments) ? mail.attachments : []).map((attachment) => ({
      filename: attachment.filename ? String(attachment.filename) : undefined,
      contentType: attachment.contentType,
      ...(attachment.cid ? { cid: String(attachment.cid) } : {}),
      size: Buffer.isBuffer(attachment.content)
        ? attachment.content.length
        : typeof attachment.content === 'string'
          ? Buffer.byteLength(attachment.content)
          : undefined,
    }));
    const info = await send(mail);
    const parsed = JSON.parse(info.message) as Record<string, unknown>;
    const message: OutboxMessage = {
      id: info.messageId || crypto.randomUUID(),
      sentAt: new Date().toISOString(),
      from: toAddressList(parsed.from)[0] ?? null,
      to: toAddressList(parsed.to),
      cc: toAddressList(parsed.cc),
      bcc: toAddressList(parsed.bcc),
      subject: typeof parsed.subject === 'string' ? parsed.subject : null,
      text: typeof mail.text === 'string' ? mail.text : null,
      html: typeof mail.html === 'string' ? mail.html : null,
      attachments,
    };
    pushOutboxMessage(message);
    return info;
  };

  (transporter as unknown as { sendMail: typeof sendMail }).sendMail = sendMail;
  return transporter;
}

const ConnectEmailClient = async () => {
  try {
    if (process.env.EMAIL_TRANSPORT === 'memory') {
      return createMemoryTransporter();
    }

    const emailHost = process.env.EMAIL_HOST;
    const emailUser = process.env.EMAIL_USER;
    const emailPassword = process.env.EMAIL_PASSWORD;
    const emailPort = process.env.EMAIL_PORT ? Number(process.env.EMAIL_PORT) : 587;
    const isSecurePort = emailPort === 465;

    if (!emailHost || !emailUser || !emailPassword) {
      throw new Error('Missing required email environment variables: EMAIL_HOST, EMAIL_USER, EMAIL_PASSWORD');
    }

    if (Number.isNaN(emailPort)) {
      throw new Error('EMAIL_PORT must be a valid number');
    }

    const transporter = nodemailer.createTransport({
      host: emailHost,
      port: emailPort,
      secure: isSecurePort,
      auth: {
        user: emailUser,
        pass: emailPassword,
      },
    });

    console.info('[email] transporter-ready', {
      host: emailHost,
      port: emailPort,
      secure: isSecurePort,
      hasUser: Boolean(emailUser),
      hasPassword: Boolean(emailPassword),
    });
    return transporter;
  } catch (error) {
    console.error("Error connecting to email client:", error);
  }
};

export default ConnectEmailClient;
