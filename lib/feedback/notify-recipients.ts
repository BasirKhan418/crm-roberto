/**
 * Inboxes that receive the support requests: FEEDBACK_NOTIFY_EMAILS, comma- or semicolon-separated
 * (e.g. support@roby.lu;product@roby.lu). Empty = requests are only stored.
 */
export function feedbackNotifyEmails(raw: string | undefined = process.env.FEEDBACK_NOTIFY_EMAILS): string[] {
  return [...new Set((raw ?? "").split(/[,;]/).map((email) => email.trim()).filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))];
}
