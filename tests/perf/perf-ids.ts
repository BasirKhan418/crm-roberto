/**
 * Deterministic ids shared by tests/perf/seed-perf.ts (writes them) and tests/perf/run-latency.ts
 * (sends them in request bodies and paths). Same hashing as tests/setup/factories.ts seedObjectId(), kept
 * dependency-free so the latency runner does not load the Mongoose models.
 */
import { createHash } from "crypto";

export function perfObjectIdHex(label: string): string {
  return createHash("sha1").update(label).digest("hex").slice(0, 24);
}

/** Quotes 0…PERF_WORKFLOW_QUOTES-1 of the Perf company are moved through the perf quote workflow. */
export const PERF_WORKFLOW_QUOTES = 1_050;

export const perfQuoteIdHex = (index: number) => perfObjectIdHex(`quote:perf:${index}`);

/** M03/T7: projects, tasks and users of the Perf company have deterministic ids. */
export const perfProjectIdHex = (index: number) => perfObjectIdHex(`project:perf:${index}`);
export const perfTaskIdHex = (index: number) => perfObjectIdHex(`task:perf:${index}`);

/** Tasks 0…PERF_CYCLE_TASKS-1 are open tasks of the perf admin, moved todo ⇄ in_progress by the status cycle (D54). */
export const PERF_CYCLE_TASKS = 1_050;

/** The perf admin's raw ICS feed token (only its SHA-256 hash is stored, like real tokens). 43 characters. */
export const PERF_ICS_TOKEN = "perfIcsFeedToken-".padEnd(43, "0");

/** Named record sets a budget `cycle` can reference (tests/perf/budgets.json). */
export const PERF_RECORD_SETS: Record<string, () => string[]> = {
  workflowQuotes: () => Array.from({ length: PERF_WORKFLOW_QUOTES }, (_, index) => perfQuoteIdHex(index)),
  cycleTasks: () => Array.from({ length: PERF_CYCLE_TASKS }, (_, index) => perfTaskIdHex(index)),
};

/** First and last day ("YYYY-MM-DD") of the Europe/Luxembourg calendar month containing `now`. */
export function luxembourgMonthRange(now: Date = new Date()): { from: string; to: string } {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Luxembourg", year: "numeric", month: "2-digit" })
    .format(now)
    .split("-")
    .map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  return { from: `${prefix}-01`, to: `${prefix}-${String(lastDay).padStart(2, "0")}` };
}

/**
 * M03-D69: budget paths may carry placeholders, resolved when the runner starts:
 *   {{id:<label>}}  → perfObjectIdHex(label) (e.g. {{id:project:perf:0}}),
 *   {{monthFrom}} / {{monthTo}} → the current Luxembourg month (the perf data is dated relative to the seed time),
 *   {{icsToken}}    → PERF_ICS_TOKEN.
 * `{{recordId}}` is left for the cycle runner. Unknown placeholders throw.
 */
export function resolvePerfPath(path: string, now: Date = new Date()): string {
  const month = luxembourgMonthRange(now);
  return path.replace(/\{\{([^}]+)\}\}/g, (match, key: string) => {
    if (key === "recordId") return match;
    if (key.startsWith("id:")) return perfObjectIdHex(key.slice(3));
    if (key === "monthFrom") return month.from;
    if (key === "monthTo") return month.to;
    if (key === "icsToken") return PERF_ICS_TOKEN;
    throw new Error(`Unknown perf path placeholder ${match}`);
  });
}

/**
 * M04/T7: the Perf company's construction volume (tests/perf/seed-perf.ts): a 2,000-row tender in review and a
 * project created from a 500-line accepted quote, with its 500 work items. Budget paths reach them through
 * {{id:tender:perf:big}} and {{id:project:perf:workitems}}.
 */
export const PERF_TENDER_LABEL = "tender:perf:big";
export const PERF_TENDER_ROWS = 2_000;
export const PERF_WORK_ITEMS_PROJECT_LABEL = "project:perf:workitems";
export const PERF_WORK_ITEMS_QUOTE_LABEL = "quote:perf:workitems";
export const PERF_WORK_ITEMS = 500;

/**
 * M04/T7: rows of the perf tender, in source order: lots of 50 rows (1 section "<lot>" at level 0, 48 items
 * "<lot>.<n>" at level 1, 1 unnumbered note). Pure, so the CSV original and the seeded extracted rows describe
 * the same document.
 */
export type PerfTenderRow = {
  kind: "section" | "item" | "note";
  number: string | null;
  level: number;
  description: string;
  unit: string | null;
  quantity: number | null;
};

const PERF_UNITS = ["m²", "ml", "m³", "U", "ens", "forfait", "kg", "h"] as const;
const PERF_WORKS = [
  "Béton armé pour semelles filantes, dosé à 350 kg/m³, y compris coffrage et ferraillage",
  "Maçonnerie de blocs béton creux de 20 cm, hourdés au mortier bâtard",
  "Enduit monocouche gratté fin, teinte au choix du maître d'œuvre",
  "Fourniture et pose de regards de visite préfabriqués 40x40 avec tampon fonte",
  "Chape fluide anhydrite, épaisseur 5 cm, sur isolant thermique",
  "Isolation thermique par l'extérieur en polystyrène graphité de 16 cm",
  "Dépose et évacuation des menuiseries existantes en décharge agréée",
  "Étanchéité bicouche élastomère sous protection lourde gravillonnée",
] as const;

export function perfTenderRows(count: number = PERF_TENDER_ROWS): PerfTenderRow[] {
  const rows: PerfTenderRow[] = [];
  for (let index = 0; index < count; index += 1) {
    const lot = Math.floor(index / 50) + 1;
    const position = index % 50;
    if (position === 0) {
      rows.push({ kind: "section", number: String(lot), level: 0, description: `LOT ${lot} – OUVRAGES DE GROS ŒUVRE ET FINITIONS`, unit: null, quantity: null });
    } else if (position === 49) {
      rows.push({ kind: "note", number: null, level: 1, description: `Prestations du lot ${lot} conformes au CCTP et aux DTU en vigueur`, unit: null, quantity: null });
    } else {
      rows.push({
        kind: "item",
        number: `${lot}.${position}`,
        level: 1,
        description: `${PERF_WORKS[index % PERF_WORKS.length]} (poste ${lot}.${position})`,
        unit: PERF_UNITS[index % PERF_UNITS.length],
        quantity: ((index * 37) % 4_000) / 4 + 1,
      });
    }
  }
  return rows;
}

/** The CSV original of the perf tender (";" separated, French decimal comma), one line per row after the header. */
export function perfTenderCsv(rows: readonly PerfTenderRow[] = perfTenderRows()): string {
  const cell = (value: string) => (/[;"\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
  return ["N°;Désignation;Unité;Quantité"]
    .concat(rows.map((row) => [row.number ?? "", cell(row.description), row.unit ?? "", row.quantity === null ? "" : String(row.quantity).replace(".", ",")].join(";")))
    .join("\n");
}

/** M04/T7: a small distinct CSV tender (its own sha256, so no duplicate warning) for the enqueue budget. */
export function perfUploadCsv(tag: string): string {
  return ["N°;Désignation;Unité;Quantité", `1;LOT PERF ${tag};;`, `1.1;Maçonnerie perf ${tag};m²;12,5`, `1.2;Enduit perf ${tag};ml;4`].join("\n");
}

/** Deals `items` round-robin to `connections` owners; owners that would get nothing are left out. */
export function splitAmongConnections<T>(items: readonly T[], connections: number): T[][] {
  const owners: T[][] = Array.from({ length: Math.max(1, Math.trunc(connections)) }, () => []);
  items.forEach((item, index) => owners[index % owners.length].push(item));
  return owners.filter((owned) => owned.length > 0);
}

/**
 * M04/T7: Cumulative Layout Shift as web-vitals computes it: shifts without recent input are grouped in session
 * windows (a gap < 1 s, a window ≤ 5 s); CLS is the largest window sum.
 */
export function cumulativeLayoutShift(shifts: ReadonlyArray<{ startTime: number; value: number; hadRecentInput?: boolean }>): number {
  let best = 0;
  let windowValue = 0;
  let windowStart = 0;
  let previous = Number.NEGATIVE_INFINITY;
  for (const shift of [...shifts].filter((entry) => !entry.hadRecentInput).sort((a, b) => a.startTime - b.startTime)) {
    if (shift.startTime - previous < 1_000 && shift.startTime - windowStart < 5_000) windowValue += shift.value;
    else {
      windowValue = shift.value;
      windowStart = shift.startTime;
    }
    previous = shift.startTime;
    best = Math.max(best, windowValue);
  }
  return best;
}

/**
 * M07/T7 (append only): the progress-batch budget (POST /api/projects/[id]/progress/batch, 300 entries) cycles over
 * PERF_M07_BATCH_PROJECTS dedicated projects with PERF_M07_BATCH_ITEMS work items each (one more project than the
 * 20 connections of budgets.json, the cycle runner's warm-up record). Work-item ids derive from the project id, so
 * the body builder below and tests/perf/seed-perf.ts seedPerfM07 agree without sharing state.
 */
export const PERF_M07_BATCH_PROJECTS = 21;
export const PERF_M07_BATCH_ITEMS = 300;
export const perfM07BatchProjectIdHex = (index: number) => perfObjectIdHex(`project:perf:m07:batch:${index}`);
export const perfM07BatchWorkItemIdHex = (projectIdHex: string, index: number) => perfObjectIdHex(`work-item:perf:m07:batch:${projectIdHex}:${index}`);

PERF_RECORD_SETS.m07BatchProjects = () => Array.from({ length: PERF_M07_BATCH_PROJECTS }, (_, index) => perfM07BatchProjectIdHex(index));

/**
 * M07/T7: a budget `cycle` may name a `bodyBuilder`: its `bodies` are then parameters, and the request body is
 * PERF_CYCLE_BODY_BUILDERS[name](recordId, parameters) (bodies too large or too record-specific for a
 * "{{recordId}}" template). m07ProgressBatch: every work item of the batch project at `percent` (cumulative), so
 * alternating two percents keeps every request a valid change (the lower one is a correction, M07 §B3).
 */
export const PERF_CYCLE_BODY_BUILDERS: Record<string, (recordId: string, parameters: Record<string, unknown>) => Record<string, unknown>> = {
  m07ProgressBatch: (recordId, parameters) => {
    const percent = Number(parameters.percent);
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error(`m07ProgressBatch needs a percent 0…100 (got ${String(parameters.percent)})`);
    return {
      entries: Array.from({ length: PERF_M07_BATCH_ITEMS }, (_, index) => ({ workItemId: perfM07BatchWorkItemIdHex(recordId, index), mode: "percent", value: percent })),
    };
  },
};

/**
 * M08/T7 (append only): ids of the construction-dashboard volume added by tests/perf/seed-perf.ts seedPerfM08 on the
 * Perf company (labels "…:perf:m08:…"): 7 more work items on each of the 300 perf projects, 400 material
 * requirements, 135 open purchase orders (one line each, on a shortage requirement) and the payments of the perf
 * project invoices.
 */
export const PERF_M08 = {
  extraWorkItemsPerProject: 7,
  firstExtraWorkItem: 60,
  requirements: 400,
  purchaseOrders: 135,
} as const;
export const perfM08WorkItemIdHex = (project: number, index: number) => perfObjectIdHex(`work-item:perf:m08:${project}:${index}`);
export const perfM08RequirementIdHex = (index: number) => perfObjectIdHex(`requirement:perf:m08:${index}`);
export const perfM08PurchaseOrderIdHex = (index: number) => perfObjectIdHex(`purchase-order:perf:m08:${index}`);
export const perfM08PurchaseOrderLineIdHex = (index: number) => perfObjectIdHex(`purchase-order-line:perf:m08:${index}`);
export const perfM08PaymentIdHex = (label: string) => perfObjectIdHex(`payment:perf:m08:${label}`);

/**
 * M09/T7 (append only): 1,000 licence companies for GET /api/admin/subscriptions (tests/perf/seed-perf.ts seedPerfM09)
 * and the perf Super Admin the latency runner logs in as for `auth: "admin"` budgets (app/api/admin/login).
 */
export const PERF_M09 = { companies: 1_000, maxUsersPerCompany: 5 } as const;
export const PERF_SUPER_ADMIN_EMAIL = "perf-superadmin@perf.test";
export const PERF_SUPER_ADMIN_PASSWORD = "Admin1234!";
export const perfM09CompanyIdHex = (index: number) => perfObjectIdHex(`company:perf:m09:${index}`);
export const perfM09SubscriptionIdHex = (index: number) => perfObjectIdHex(`subscription:perf:m09:${index}`);
export const perfM09UserIdHex = (index: number, user: number) => perfObjectIdHex(`user:perf:m09:${index}:${user}`);
