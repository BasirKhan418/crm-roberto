/**
 * M05-D17: in-process push outbox used only when PUSH_TRANSPORT === "memory" (tests), the push twin of
 * lib/testing/outbox.ts. Stored on globalThis so every route bundle in the same Node process shares it.
 * Read through GET /api/__test__/push-outbox (test-only).
 */
import type { PushPayload, PushUrgency } from "@/lib/push/constants";

export type PushOutboxMessage = {
  id: string;
  sentAt: string;
  companyId: string;
  userId: string;
  endpoint: string;
  urgency: PushUrgency;
  ttl: number;
  payload: PushPayload;
};

const MAX_PUSH_OUTBOX = 500;

type PushOutboxGlobal = typeof globalThis & { __robyTestPushOutbox?: PushOutboxMessage[] };

function store(): PushOutboxMessage[] {
  const g = globalThis as PushOutboxGlobal;
  if (!g.__robyTestPushOutbox) g.__robyTestPushOutbox = [];
  return g.__robyTestPushOutbox;
}

export function pushPushOutboxMessage(message: PushOutboxMessage): void {
  const outbox = store();
  outbox.push(message);
  if (outbox.length > MAX_PUSH_OUTBOX) outbox.splice(0, outbox.length - MAX_PUSH_OUTBOX);
}

export function getPushOutbox(): PushOutboxMessage[] {
  return [...store()];
}

export function clearPushOutbox(): void {
  store().length = 0;
}
