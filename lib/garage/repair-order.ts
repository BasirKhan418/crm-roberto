/**
 * Garage sector (automotive requirements §5): pure helpers of the repair-order form and the availability warning.
 */
import type { BusyItem, WorkshopAvailabilityData } from '@/hooks/useWorkshop';

/** "YYYY-MM-DDTHH:mm" in local time of an ISO date ('' when none). */
export function toLocalInput(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Local "YYYY-MM-DDTHH:mm" → ISO string (null when empty or invalid). */
export function fromLocalInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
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

