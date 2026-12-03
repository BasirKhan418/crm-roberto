/**
 * M07/B6: security events. There is no SecurityEvent model yet (00-GROUND-RULES §5 lists it as optional for M01 and
 * it was never built), so an event is (1) one structured `[SecurityEvent]` error line for the log pipeline / alerts
 * and (2) an AuditLog entry on the entity (fieldName "security:<type>", source "system") so it is visible in the
 * record's history. Never throws: recording a security event must not hide the original error.
 */
import { recordAuditLog, type AuditEntity } from "@/db/repository/audit";

export type SecurityEventType = "pdf_hash_mismatch";

export async function recordSecurityEvent(event: {
  type: SecurityEventType;
  companyId: string;
  entityType: AuditEntity;
  entityId: string;
  /** The user who triggered the check (or the record's creator for system checks). */
  performedBy: string;
  ipAddress?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  console.error(
    "[SecurityEvent]",
    JSON.stringify({ type: event.type, companyId: event.companyId, entityType: event.entityType, entityId: event.entityId, at: new Date().toISOString(), ...(event.details ?? {}) })
  );
  try {
    await recordAuditLog({
      entityType: event.entityType,
      entityId: event.entityId,
      companyId: event.companyId,
      action: "accessed",
      fieldName: `security:${event.type}`,
      newValue: event.details ?? null,
      performedBy: event.performedBy,
      ipAddress: event.ipAddress ?? null,
      source: "system",
    });
  } catch (error) {
    console.error("[SecurityEvent] audit entry failed", error);
  }
}
