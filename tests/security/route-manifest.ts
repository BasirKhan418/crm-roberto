/**
 * Auto-discovers every API route handler (app/api/**\/route.ts) and its exported HTTP methods.
 * URL rules: strip route groups like "(auth)", decode escaped segments ("%5F" → "_"), keep [param].
 */
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export type RouteEntry = { file: string; url: string; methods: HttpMethod[] };

const ROOT = process.cwd();
const API_DIR = path.join(ROOT, "app", "api");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (name === "route.ts" || name === "route.tsx" || name === "route.js") {
      out.push(full);
    }
  }
  return out;
}

export function fileToUrl(relativeFile: string): string {
  const segments = relativeFile
    .replace(/\\/g, "/")
    .replace(/^app\//, "")
    .split("/")
    .slice(0, -1) // drop route.ts
    .filter((segment) => !/^\(.*\)$/.test(segment))
    .map((segment) => decodeURIComponent(segment));
  return `/${segments.join("/")}`;
}

export function readExportedMethods(source: string): HttpMethod[] {
  const found = new Set<HttpMethod>();
  const direct = /export\s+(?:async\s+)?(?:function|const|let)\s+(GET|POST|PUT|PATCH|DELETE)\b/g;
  for (const match of source.matchAll(direct)) found.add(match[1] as HttpMethod);
  const reExport = /export\s*\{([^}]*)\}/g;
  for (const match of source.matchAll(reExport)) {
    for (const part of match[1].split(",")) {
      const exported = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (exported && (HTTP_METHODS as readonly string[]).includes(exported)) found.add(exported as HttpMethod);
    }
  }
  return HTTP_METHODS.filter((method) => found.has(method));
}

export function discoverRoutes(): RouteEntry[] {
  return walk(API_DIR)
    .map((full) => {
      const file = path.relative(ROOT, full).replace(/\\/g, "/");
      return { file, url: fileToUrl(file), methods: readExportedMethods(readFileSync(full, "utf8")) };
    })
    .sort((a, b) => a.url.localeCompare(b.url));
}

export const ROUTES: RouteEntry[] = discoverRoutes();
