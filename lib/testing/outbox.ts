/**
 * In-process email outbox used only when EMAIL_TRANSPORT === "memory" (tests).
 * Stored on globalThis so every route bundle in the same Node process shares one outbox.
 */
export type OutboxAttachment = {
  filename?: string;
  contentType?: string;
  size?: number;
  /** Client report 18 Dec 2026 (I16): Content-ID of an inline image (the logo), so tests can check it is embedded. */
  cid?: string;
};

export type OutboxMessage = {
  id: string;
  sentAt: string;
  from: string | null;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string | null;
  text: string | null;
  html: string | null;
  attachments: OutboxAttachment[];
};

const MAX_OUTBOX_MESSAGES = 500;

type OutboxGlobal = typeof globalThis & { __robyTestOutbox?: OutboxMessage[] };

function store(): OutboxMessage[] {
  const g = globalThis as OutboxGlobal;
  if (!g.__robyTestOutbox) {
    g.__robyTestOutbox = [];
  }
  return g.__robyTestOutbox;
}

export function pushOutboxMessage(message: OutboxMessage): void {
  const outbox = store();
  outbox.push(message);
  if (outbox.length > MAX_OUTBOX_MESSAGES) {
    outbox.splice(0, outbox.length - MAX_OUTBOX_MESSAGES);
  }
}

export function getOutbox(): OutboxMessage[] {
  return [...store()];
}

export function clearOutbox(): void {
  store().length = 0;
}
