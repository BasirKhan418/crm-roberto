const MS_PER_DAY = 24 * 60 * 60 * 1000;

function startOfDay(value: Date): Date {
  const normalized = new Date(value);
  normalized.setHours(0, 0, 0, 0);
  return normalized;
}

export function parseInvoiceDueDate(value?: string | Date | null): Date | null {
  if (!value) {
    return null;
  }

  const parsed = value instanceof Date ? new Date(value) : new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

export function getStartOfTomorrow(now = new Date()): Date {
  const tomorrow = startOfDay(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return tomorrow;
}

export function getInvoiceDueDayOffset(value?: string | Date | null, now = new Date()): number | null {
  const dueDate = parseInvoiceDueDate(value);
  if (!dueDate) {
    return null;
  }

  return Math.round((startOfDay(now).getTime() - startOfDay(dueDate).getTime()) / MS_PER_DAY);
}

export function getInvoiceDaysOverdue(value?: string | Date | null, now = new Date()): number {
  return Math.max(0, getInvoiceDueDayOffset(value, now) ?? 0);
}

/**
 * Client report 18 Dec 2026 (I15, choice 3): THE "late" rule of the whole application. An invoice is late from the
 * day after its due date; an invoice due today is not late yet. Lists, tabs, cards, dashboards, reminders and exports
 * all use this (or overdueInvoiceMongoFilter / getStartOfToday for database filters).
 */
export function isInvoicePastDue(value?: string | Date | null, now = new Date()): boolean {
  const dueDayOffset = getInvoiceDueDayOffset(value, now);
  return dueDayOffset !== null && dueDayOffset > 0;
}

/** Start of the current day: a due date strictly before it is late (`dueDate: { $lt: getStartOfToday() }`). */
export function getStartOfToday(now = new Date()): Date {
  return startOfDay(now);
}

/**
 * Client report B6: the ONE "overdue invoice" rule for Mongo queries (dashboard alert, KPI card): not fully paid and
 * the due date is before today (an invoice due today is not late yet). Credit notes are excluded by the caller.
 */
export function overdueInvoiceMongoFilter(now = new Date()): Record<string, unknown> {
  return { status: { $in: ['unpaid', 'partial_paid', 'overdue'] }, dueDate: { $ne: null, $lt: startOfDay(now) } };
}
