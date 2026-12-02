/**
 * M05 E2E helpers: own planned projects (created draft → planned, removed through cancelled → delete), assignments and
 * absences cleaned up through the API, and pure day helpers (Luxembourg calendar days "YYYY-MM-DD").
 * Never touches the shared seed (planning.technicianToday, absences.pending, checklists.today).
 */
import { expect, type APIRequestContext, type APIResponse } from "@playwright/test";

const DAY_MS = 24 * 60 * 60 * 1000;

export function addDays(day: string, count: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + count * DAY_MS).toISOString().slice(0, 10);
}

/** Monday of the ISO week of `day`. */
export function mondayOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00.000Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

/** A Monday `weeks` weeks after the first Monday of `year` (far-future ranges keep journeys off the seed). */
export function futureMonday(year: number, weeks: number): string {
  return addDays(mondayOf(`${year}-01-10`), weeks * 7);
}

export function randomInt(maxExclusive: number): number {
  return Math.floor(Math.random() * maxExclusive);
}

/** Luxembourg calendar day and wall time ("HH:mm") of an instant. */
export function luxembourgDayAndTime(instant: Date): { day: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Luxembourg", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(instant)
      .map((part) => [part.type, part.value])
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** Creates a project of Alpha's client 1 as draft and moves it to planned (planning only shows planned / in progress). */
export async function createPlannedProject(api: APIRequestContext, body: { name: string; clientId: string; startDate: string; endDate: string; supervisorId?: string }): Promise<string> {
  const created = await api.post("/api/projects", { data: body });
  expect(created.status(), await created.text()).toBe(201);
  const id = ((await created.json()) as { item: { _id: string } }).item._id;
  const planned = await api.post(`/api/projects/${id}/status`, { data: { to: "planned" } });
  expect(planned.status(), await planned.text()).toBe(200);
  return id;
}

/**
 * Deletes the project's live assignments, cancels it and deletes it (only draft / cancelled projects can be deleted).
 * Every step runs even when an earlier one fails (a leaked project would shift shared lists); failures are reported
 * together at the end.
 */
export async function removeProject(api: APIRequestContext, id: string) {
  const problems: string[] = [];
  const attempt = async (label: string, run: () => Promise<APIResponse>, accepted: number[]) => {
    try {
      const response = await run();
      if (!accepted.includes(response.status())) problems.push(`${label}: ${response.status()} ${await response.text()}`);
    } catch (error) {
      problems.push(`${label}: ${String(error)}`);
    }
  };
  try {
    const list = await api.get(`/api/projects/${id}/assignments`);
    if (list.status() === 200) {
      for (const item of ((await list.json()) as { items: Array<{ _id: string }> }).items) {
        await attempt(`delete assignment ${item._id}`, () => api.delete(`/api/projects/${id}/assignments/${item._id}`), [200, 404]);
      }
    }
  } catch (error) {
    problems.push(`list assignments: ${String(error)}`);
  }
  await attempt("cancel project", () => api.post(`/api/projects/${id}/status`, { data: { to: "cancelled" } }), [200, 404, 409]);
  await attempt("delete project", () => api.delete(`/api/projects/${id}`), [200, 404]);
  expect(problems, `cleanup of project ${id}`).toEqual([]);
}

/** Cancels an absence with a manager's session (absences cannot be deleted; a note is required once approved). */
export async function cancelAbsence(managerApi: APIRequestContext, id: string) {
  const response = await managerApi.post(`/api/absences/${id}/cancel`, { data: { note: "E2E cleanup" } });
  expect([200, 409], await response.text()).toContain(response.status());
}
