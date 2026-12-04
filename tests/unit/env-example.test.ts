/**
 * M10/B1 (agent E): env audit. Every environment variable the code reads (process.env.X, process.env["X"],
 * `const { X } = process.env`, and `env.X` / `env["X"]` inside helpers that take `env = process.env`) must be listed in
 * .env.example (an assignment `X=` or a commented `# X=` line), so a production install knows every switch.
 */
import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCAN_DIRS = ["app", "lib", "db", "utils", "workers", "cron", "scripts", "hooks", "components", "validators"];
const SCAN_FILES = ["proxy.ts", "next.config.ts"];
const SOURCE_FILE = /\.(ts|tsx|js|mjs|cjs)$/;

/** Variables set by the platform or the test harness, never by an operator in .env (each with its reason). */
const ALLOWED_UNLISTED: Record<string, string> = {
  NODE_ENV: "set by Node / Next.js (development, production, test)",
  CI: "set by the CI provider",
  PW_DEV: "Playwright harness switch (next dev instead of a build), test runs only",
};
const ALLOWED_PREFIXES: Record<string, string> = {
  VERCEL: "VERCEL* variables are injected by the Vercel platform",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (SOURCE_FILE.test(name)) out.push(full);
  }
  return out;
}

function referencedEnvVars(source: string): string[] {
  const names = new Set<string>();
  const patterns = [
    /process\.env\.([A-Z_][A-Z0-9_]*)/g,
    /process\.env\[\s*["'`]([A-Z_][A-Z0-9_]*)["'`]\s*\]/g,
    // helpers such as getSmsProvider(env = process.env) read env.X / env["X"]
    /\benv\.([A-Z_][A-Z0-9_]*)/g,
    /\benv\[\s*["'`]([A-Z_][A-Z0-9_]*)["'`]\s*\]/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) names.add(match[1]);
  }
  for (const match of source.matchAll(/\{([^}]*)\}\s*=\s*process\.env\b/g)) {
    for (const part of match[1].split(",")) {
      const name = part.split(":")[0].split("=")[0].trim();
      if (/^[A-Z_][A-Z0-9_]*$/.test(name)) names.add(name);
    }
  }
  return [...names];
}

function codeEnvVars(): Map<string, string> {
  const found = new Map<string, string>();
  const files = [
    ...SCAN_DIRS.filter((dir) => {
      try {
        return statSync(path.join(ROOT, dir)).isDirectory();
      } catch {
        return false;
      }
    }).flatMap((dir) => walk(path.join(ROOT, dir))),
    ...SCAN_FILES.map((file) => path.join(ROOT, file)).filter((file) => {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    }),
  ];
  for (const file of files) {
    for (const name of referencedEnvVars(readFileSync(file, "utf8"))) {
      if (!found.has(name)) found.set(name, path.relative(ROOT, file));
    }
  }
  return found;
}

function exampleEnvVars(): Set<string> {
  const text = readFileSync(path.join(ROOT, ".env.example"), "utf8");
  const names = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*#?\s*([A-Z_][A-Z0-9_]*)=/.exec(line);
    if (match) names.add(match[1]);
  }
  return names;
}

function isAllowed(name: string): boolean {
  return name in ALLOWED_UNLISTED || Object.keys(ALLOWED_PREFIXES).some((prefix) => name.startsWith(prefix));
}

describe(".env.example lists every env var the code reads (M10/B1)", () => {
  it("finds the env reads of the code base", () => {
    const vars = codeEnvVars();
    expect(vars.has("MONGO_URI")).toBe(true);
    expect(vars.has("JWT_SECRET")).toBe(true);
  });

  it("parses every read form", () => {
    expect(
      referencedEnvVars(
        'process.env.A_ONE; process.env["B_TWO"]; const { C_THREE, D_FOUR: d = "x" } = process.env; env.E_FIVE; env[\'F_SIX\'];'
      ).sort()
    ).toEqual(["A_ONE", "B_TWO", "C_THREE", "D_FOUR", "E_FIVE", "F_SIX"]);
  });

  it("has no env var missing from .env.example", () => {
    const example = exampleEnvVars();
    const missing = [...codeEnvVars()]
      .filter(([name]) => !example.has(name) && !isAllowed(name))
      .map(([name, file]) => `${name}  (first read in ${file})`)
      .sort();
    expect(missing, `Add these to .env.example with a placeholder and a one-line comment:\n${missing.join("\n")}`).toEqual([]);
  });

  it("keeps the production AWS region example (eu-west-3)", () => {
    expect(readFileSync(path.join(ROOT, ".env.example"), "utf8")).toMatch(/^AWS_REGION=eu-west-3$/m);
  });
});
