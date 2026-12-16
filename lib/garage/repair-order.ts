/**
 * Garage sector (automotive requirements §5): pure helpers of the repair-order form and the availability warning.
 */
import type { BusyItem, WorkshopAvailabilityData } from '@/hooks/useWorkshop';
import { zonedDay, zonedTime, zonedWallTimeToUtc } from '@/lib/calendar/view';

/**
 * "YYYY-MM-DDTHH:mm" (datetime-local input) of an ISO instant, in Luxembourg time like the calendar and the rest of
 * the platform (BUSINESS_TIME_ZONE), whatever the browser's time zone ('' when none or invalid).
 */
export function toLocalInput(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${zonedDay(date)}T${zonedTime(date)}`;
}

/** Luxembourg "YYYY-MM-DDTHH:mm" (datetime-local input) → ISO instant (null when empty or invalid). */
export function fromLocalInput(value: string): string | null {
  const match = value?.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!match) return null;
  const date = zonedWallTimeToUtc(match[1], match[2]);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Overlaps of one resource and the chosen mechanics, as text lines (pure: unit-tested). */
export function availabilityConflicts(
  availability: WorkshopAvailabilityData | null,
  selection: { resourceId?: string | null; userIds?: readonly string[] },
): { resource: BusyItem[]; users: Array<{ userId: string; name: string; items: BusyItem[] }> } {
  if (!availability) return { resource: [], users: [] };
  const resource = selection.resourceId ? availability.resources.find((entry) => entry.resourceId === selection.resourceId)?.items ?? [] : [];
  const wanted = new Set(selection.userIds ?? []);
  const users = availability.users.filter((entry) => wanted.has(entry.userId) && entry.items.length > 0);
  return { resource, users };
}

