/**
 * Client report 27 Dec 2026: duplicate-send protection, server side. The first request takes the lock of the
 * document; a second one started before the first has finished gets `ran: false` (the route answers 409).
 */
import { randomUUID } from "node:crypto";

import ConnectDb from "@/db/connectDb";
import SendLock from "@/db/models/SendLock";
import type { SendDocType } from "@/lib/send/recipients";

/** Longer than the slowest inline send (PDF + SMTP); only reached when the process died during a send. */
const SEND_LOCK_MS = 2 * 60 * 1000;

function isDuplicateKey(error: unknown): boolean {
  return (error as { code?: number } | null)?.code === 11000;
}

export async function withSendLock<T>(docType: SendDocType, docId: string, work: () => Promise<T>, now: Date = new Date()): Promise<{ ran: true; result: T } | { ran: false }> {
  await ConnectDb();
  const key = `${docType}:${docId}`;
  const owner = randomUUID();
  try {
    // No free lock matches while another request holds it: the upsert then hits the unique _id (E11000).
    await SendLock.findOneAndUpdate({ _id: key, lockedUntil: { $lte: now } }, { $set: { lockedUntil: new Date(now.getTime() + SEND_LOCK_MS), owner } }, { upsert: true });
  } catch (error) {
    if (isDuplicateKey(error)) return { ran: false };
    throw error;
  }
  try {
    return { ran: true, result: await work() };
  } finally {
    await SendLock.deleteOne({ _id: key, owner }).catch(() => undefined);
  }
}
