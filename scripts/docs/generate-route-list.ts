/**
 * M10/B7: prints the API route reference (markdown) used in docs/api-reference.md §"Route list".
 *
 * Read only: no DB, no network, no env. Sources:
 *  - tests/security/route-manifest.ts   every app/api/**\/route.ts and its exported HTTP methods
 *  - tests/security/route-classification.ts   the auth class of every route
 *  - the route file itself: the authorizeCompanyRoute({ moduleKey, action, feature }) call (or the shared wrapper)
 *    inside each exported handler.
 *
 * Usage: npx tsx scripts/docs/generate-route-list.ts > /tmp/routes.md
 * then paste the output between the "BEGIN GENERATED ROUTE LIST" / "END GENERATED ROUTE LIST" markers.
 */
import { existsSync, readFileSync } from "fs";
import path from "path";

import { ROUTE_CLASSIFICATION } from "../../tests/security/route-classification";
import { HTTP_METHODS, ROUTES, type HttpMethod } from "../../tests/security/route-manifest";

const ROOT = process.cwd();

type Access = { moduleKey: string; action: string; feature: string };

/** Shared wrappers that call authorizeCompanyRoute with fixed arguments (read from their source files). */
const WRAPPERS: Record<string, (arg: string) => Access> = {
  // app/api/tickets/_shared.ts
  authorizeTicketRoute: (arg) => ({ moduleKey: "tickets", action: arg === "view" ? "view" : "manage", feature: "tickets" }),
  // app/api/expenses/_shared.ts
  authorizeExpenseRoute: (arg) => ({
    moduleKey: "expenses",
    action: arg === "view" ? "view" : arg === "delete" ? "delete" : "manage",
    feature: "expenses",
  }),
  // app/api/exports/_shared.ts (allowAfterLicenceEnd: true, M09-D22)
  authorizeCompanyExportRoute: () => ({ moduleKey: "financialDashboard", action: "export", feature: "exports" }),
};

const CLASS_ACCESS: Record<string, string> = {
  "company-self": "own session (authorizeSelfRoute / session)",
  admin: "Super Admin session (admin-token cookie)",
  accountant: "accountant session (accountant-token cookie)",
  "public-token": "token in URL / body",
  public: "none",
  cron: "CRON_SECRET",
  webhook: "signature / shared secret",
  "test-only": "404 unless NODE_ENV=test or ENABLE_TEST_ROUTES=1",
};

function resolveImportPath(fromFile: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : path.resolve(path.dirname(fromFile), spec);
  for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Initializer text of `const NAME = …` in the file, or in the file NAME is imported from. */
function resolveConst(name: string, file: string, depth = 0): string | null {
  const source = readFileSync(file, "utf8");
  const local = new RegExp(`const\\s+${name}\\b[^=]*=\\s*([^;]+);`).exec(source);
  if (local) return local[1].trim();
  if (depth > 2) return null;
  const importRe = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(importRe)) {
    const names = match[1].split(",").map((part) => part.trim().split(/\s+as\s+/).pop()?.trim());
    if (!names.includes(name)) continue;
    const target = resolveImportPath(file, match[2]);
    if (target) return resolveConst(name, target, depth + 1);
  }
  return null;
}

function stringValue(raw: string, file: string): string {
  const literal = /^["'`]([^"'`]*)["'`]/.exec(raw.trim());
  if (literal) return literal[1];
  const ident = /^[A-Za-z_$][\w$]*$/.exec(raw.trim());
  if (ident) {
    const resolved = resolveConst(ident[0], file);
    const inner = resolved ? /^["'`]([^"'`]*)["'`]/.exec(resolved) : null;
    if (inner) return inner[1];
    return `${ident[0]} (dynamic)`;
  }
  return `${raw.trim()} (dynamic)`;
}

function parseOptionsObject(text: string, file: string): Access {
  const field = (key: string) => {
    const match = new RegExp(`${key}\\s*:\\s*([^,}]+)`).exec(text);
    return match ? stringValue(match[1], file) : key === "feature" ? "—" : "?";
  };
  return { moduleKey: field("moduleKey"), action: field("action"), feature: field("feature") };
}

function accessesIn(segment: string, file: string): Access[] {
  const out: Access[] = [];
  const direct = /authorizeCompanyRoute\(\s*(\{[^}]*\}|[A-Za-z_$][\w$]*)/g;
  for (const match of segment.matchAll(direct)) {
    const arg = match[1];
    const objectText = arg.startsWith("{") ? arg : resolveConst(arg, file);
    out.push(objectText ? parseOptionsObject(objectText, file) : { moduleKey: `${arg} (dynamic)`, action: "?", feature: "?" });
  }
  for (const [name, toAccess] of Object.entries(WRAPPERS)) {
    const re = new RegExp(`${name}\\(\\s*["']?([\\w]*)["']?`, "g");
    for (const match of segment.matchAll(re)) out.push(toAccess(match[1]));
  }
  if (/authorizeCompanyRouteAny\(/.test(segment)) {
    out.push({ moduleKey: "any of the entity's modules (authorizeCompanyRouteAny)", action: "see route", feature: "see route" });
  }
  return out;
}

/** Source text of one exported handler: from its definition to the next top-level declaration. */
function handlerSegment(source: string, method: HttpMethod): string {
  const lines = source.split("\n");
  let start = lines.findIndex((line) => new RegExp(`^export\\s+(async\\s+)?function\\s+${method}\\b`).test(line));
  if (start < 0) {
    // `export const GET = runCron;` or `export const GET = withX(handler)` → the referenced function.
    const alias = new RegExp(`^export\\s+const\\s+${method}\\s*=\\s*(?:[\\w$]+\\()?([A-Za-z_$][\\w$]*)`).exec(
      lines.find((line) => new RegExp(`^export\\s+const\\s+${method}\\b`).test(line)) ?? "",
    );
    if (alias) start = lines.findIndex((line) => new RegExp(`^(export\\s+)?(async\\s+)?function\\s+${alias[1]}\\b`).test(line));
    if (start < 0) start = lines.findIndex((line) => new RegExp(`^export\\s+const\\s+${method}\\b`).test(line));
  }
  if (start < 0) return "";
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^(export\s|async\s+function\s|function\s|const\s|type\s|interface\s)/.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

function moduleOf(url: string): string {
  const parts = url.split("/").filter(Boolean).slice(1); // drop "api"
  if (parts[0] === "admin" || parts[0] === "accountant" || parts[0] === "cron" || parts[0] === "public") {
    return parts[0];
  }
  const authAndSession = ["login", "signup", "forgot", "reset", "verify-otp", "workspace-setup", "change-password", "logout", "hello", "health", "me", "onboarding"];
  if (parts[0] && authAndSession.includes(parts[0])) return "auth & session";
  return parts[0] ?? "(root)";
}

function formatAccess(list: Access[]): string {
  if (list.length === 0) return "—";
  const unique = [...new Map(list.map((a) => [`${a.moduleKey}|${a.action}|${a.feature}`, a])).values()];
  return unique.map((a) => `${a.moduleKey}:${a.action}`).join(", ");
}

function formatFeature(list: Access[]): string {
  const features = [...new Set(list.map((a) => a.feature))].filter((f) => f !== "—");
  return features.length ? features.join(", ") : "—";
}

function main() {
  const groups = new Map<string, string[]>();
  let total = 0;
  for (const route of ROUTES) {
    let full = path.join(ROOT, route.file);
    let source = readFileSync(full, "utf8");
    // `export { POST } from "@/app/api/…/route"`: document the handler of the re-exported file.
    const reExport = /export\s*\{[^}]*\}\s*from\s*["']([^"']+)["']/.exec(source);
    const reExportTarget = reExport ? resolveImportPath(full, reExport[1]) : null;
    if (reExportTarget) {
      full = reExportTarget;
      source = readFileSync(full, "utf8");
    }
    const routeClass = ROUTE_CLASSIFICATION[route.url] ?? "UNCLASSIFIED";
    const fileAccess = accessesIn(source, full);
    for (const method of HTTP_METHODS.filter((m) => route.methods.includes(m))) {
      let access = accessesIn(handlerSegment(source, method), full);
      // Auth done in a helper of the same file: fall back to the file's calls.
      if (access.length === 0 && routeClass.startsWith("company")) access = fileAccess;
      const segment = handlerSegment(source, method);
      const selfOnly = access.length === 0 && (/authorizeSelfRoute\(/.test(segment) || /authorizeSelfRoute\(/.test(source));
      const permission =
        routeClass === "company"
          ? selfOnly
            ? "session (authorizeSelfRoute) + checks in the handler"
            : formatAccess(access)
          : CLASS_ACCESS[routeClass] ?? "—";
      const feature = routeClass === "company" ? formatFeature(access) : "—";
      const row = `| ${method} | \`${route.url}\` | ${routeClass} | ${permission} | ${feature} |`;
      const key = moduleOf(route.url);
      groups.set(key, [...(groups.get(key) ?? []), row]);
      total += 1;
    }
  }
  const out: string[] = [];
  out.push(`${ROUTES.length} route files, ${total} method handlers (generated by \`npx tsx scripts/docs/generate-route-list.ts\`).`);
  out.push("");
  out.push("Columns: permission = role-matrix `moduleKey:action` checked by `authorizeCompanyRoute` (company routes) or the");
  out.push("auth mechanism of the class; feature = company feature flag that must be on. Project routes additionally check");
  out.push("project membership for field staff inside the repositories (lib/projects/access.ts, M06-D6).");
  for (const key of [...groups.keys()].sort()) {
    out.push("");
    out.push(`#### ${key}`);
    out.push("");
    out.push("| Method | Path | Auth class | Permission (moduleKey:action) | Feature |");
    out.push("|---|---|---|---|---|");
    out.push(...(groups.get(key) ?? []));
  }
  process.stdout.write(`${out.join("\n")}\n`);
}

main();
