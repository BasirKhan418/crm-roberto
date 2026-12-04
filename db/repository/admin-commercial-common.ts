/**
 * M09/B4: shared pieces of the Super Admin commercial repositories (admin-modules, admin-plans, subscriptions).
 * - CommercialError: a business refusal with its HTTP status and i18n message (mapped by lib/modules/commercial-http.ts).
 * - PLATFORM_AUDIT_COMPANY_ID: AuditLog.companyId is required; module / plan rows are platform-level (no company), so
 *   their audit entries use the zero ObjectId (never a real company; the Super Admin audit list filters by it).
 * - SYSTEM_ACTOR_ID: actor of the licence cron's audit entries (AuditLog.performedBy is required).
 * - the merged module graph (code catalogue + ModuleDefinition rows) every validation reads.
 */
import mongoose from "mongoose";

import ModuleDefinition from "@/db/models/ModuleDefinition";
import { createI18nKey } from "@/lib/i18n/messages";
import { MODULE_CATALOGUE } from "@/lib/modules/catalogue";

export const PLATFORM_AUDIT_COMPANY_ID = "000000000000000000000000";
export const SYSTEM_ACTOR_ID = "000000000000000000000000";

export class CommercialError extends Error {
  constructor(
    public readonly status: number,
    public readonly i18nKey: string,
    public readonly extra: Record<string, unknown> = {}
  ) {
    super(i18nKey);
    this.name = "CommercialError";
  }

  get messageKey(): string {
    return createI18nKey(this.i18nKey);
  }
}

export type ModuleGraphNode = { key: string; category: "core" | "addon" | "premium"; dependsOn: string[]; isActive: boolean };

/** Code catalogue merged with the DB rows by key (the code decides what is core, like the entitlement resolver). */
export async function loadModuleGraph(): Promise<Map<string, ModuleGraphNode>> {
  const graph = new Map<string, ModuleGraphNode>();
  for (const row of MODULE_CATALOGUE) graph.set(row.key, { key: row.key, category: row.category, dependsOn: [...row.dependsOn], isActive: true });
  const rows = await ModuleDefinition.find({})
    .select("key category dependsOn isActive")
    .lean<Array<{ key: string; category: "core" | "addon" | "premium"; dependsOn?: string[]; isActive?: boolean }>>();
  for (const row of rows) {
    const base = graph.get(row.key);
    graph.set(row.key, {
      key: row.key,
      category: base?.category === "core" ? "core" : row.category === "core" ? "addon" : row.category,
      dependsOn: row.dependsOn ?? base?.dependsOn ?? [],
      isActive: row.isActive ?? true,
    });
  }
  return graph;
}

/** Throws 400 when a key is unknown and 409 when it names a core module (core is always included). */
export function assertSellableModuleKeys(graph: Map<string, ModuleGraphNode>, keys: string[]): void {
  for (const key of keys) {
    const node = graph.get(key);
    if (!node) throw new CommercialError(400, "adminCommercial.errors.unknownModule", { moduleKey: key });
    if (node.category === "core") throw new CommercialError(409, "adminCommercial.errors.coreModuleNotSellable", { moduleKey: key });
  }
}

export function toObjectId(value: string): mongoose.Types.ObjectId {
  return new mongoose.Types.ObjectId(value);
}

export function actorObjectId(actorId: string): mongoose.Types.ObjectId | null {
  return /^[a-f0-9]{24}$/i.test(actorId) ? new mongoose.Types.ObjectId(actorId) : null;
}
