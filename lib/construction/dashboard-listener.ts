/**
 * M08/B3: activity-bus listener of the construction dashboard cache (server-only, imported by the dashboard route).
 *
 * lib/activity-events.ts events carry only { userId, type } (no company, no entity type), so every created / updated
 * / deleted activity of a user bumps the dashboard version of that user's company (resolved once per user and kept
 * in memory). Activity events are IN-PROCESS only: this listener is a second line of defence; the write paths call
 * invalidateConstructionDashboard() directly (M08 §10). Registered once per process (globalThis flag), never throws.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import User from "@/db/models/User";
import { onActivityChanged, type ActivityChangedEvent } from "@/lib/activity-events";
import { invalidateConstructionDashboard } from "@/lib/construction/dashboard-cache";

const COMPANY_CACHE_MAX = 5000;
const companyOfUser = new Map<string, string | null>();

type ListenerGlobal = typeof globalThis & { __constructionDashboardListener?: () => void };
const globalForListener = globalThis as ListenerGlobal;

async function companyIdOf(userId: string): Promise<string | null> {
  if (companyOfUser.has(userId)) return companyOfUser.get(userId) ?? null;
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  await ConnectDb();
  const row = await User.findOne({ _id: new mongoose.Types.ObjectId(userId) }).select("companyId").lean<{ companyId?: mongoose.Types.ObjectId | null } | null>();
  const companyId = row?.companyId ? String(row.companyId) : null;
  if (companyOfUser.size >= COMPANY_CACHE_MAX) companyOfUser.clear();
  companyOfUser.set(userId, companyId);
  return companyId;
}

export async function handleDashboardActivity(event: Pick<ActivityChangedEvent, "userId" | "type">): Promise<void> {
  try {
    if (event.type === "read_all" || !event.userId) return;
    const companyId = await companyIdOf(String(event.userId));
    if (companyId) await invalidateConstructionDashboard(companyId);
  } catch (error) {
    console.warn("[construction dashboard] activity listener failed", { error: error instanceof Error ? error.message : String(error) });
  }
}

/** Idempotent: one listener per process. */
export function registerConstructionDashboardListener(): void {
  if (globalForListener.__constructionDashboardListener) return;
  globalForListener.__constructionDashboardListener = onActivityChanged((event) => {
    void handleDashboardActivity(event);
  });
}

/** Test helper. */
export function unregisterConstructionDashboardListener(): void {
  globalForListener.__constructionDashboardListener?.();
  globalForListener.__constructionDashboardListener = undefined;
  companyOfUser.clear();
}
