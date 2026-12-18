/**
 * Client report 18 Dec 2026 (deployment): which build is running. The client re-tested an old build without anyone
 * noticing, so every process now says which commit it runs:
 *  - the web app: next.config.ts calls computeBuildStamp() at build time and inlines NEXT_PUBLIC_BUILD_ID /
 *    NEXT_PUBLIC_BUILD_DATE (shown in the sidebar and returned by GET /api/health, see lib/build-info.ts);
 *  - the workers (run from their own checkout with tsx): logBuildStamp() at start.
 * Node only (reads git). It never throws: without git (Docker build, Vercel) the id comes from BUILD_ID or
 * VERCEL_GIT_COMMIT_SHA, else "dev".
 *
 * No "@/…" import here: next.config.ts loads this file before the path aliases exist.
 */
import { execSync } from "child_process";

export type BuildStamp = { id: string; date: string };

function git(command: string): string {
  try {
    return execSync(`git ${command}`, { stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).toString().trim();
  } catch {
    return "";
  }
}

/** UTC "yyyy-mm-dd HH:mm". */
export function formatBuildDate(date: Date): string {
  return date.toISOString().slice(0, 16).replace("T", " ");
}

function shortCommit(value: string | undefined): string {
  const commit = (value ?? "").trim();
  return /^[0-9a-f]{7,40}$/i.test(commit) ? commit.slice(0, 8).toLowerCase() : commit.slice(0, 40);
}

/** The commit of the code (short), with "+" when tracked files differ from it; "dev" when it cannot be known. */
export function computeBuildId(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = shortCommit(env.BUILD_ID) || shortCommit(env.VERCEL_GIT_COMMIT_SHA);
  if (fromEnv) return fromEnv;
  const commit = git("rev-parse --short=8 HEAD");
  if (!commit) return "dev";
  const dirty = git("status --porcelain --untracked-files=no") !== "";
  return dirty ? `${commit}+` : commit;
}

/** The stamp of a build made now (the web app's `next build`). */
export function computeBuildStamp(env: NodeJS.ProcessEnv = process.env, now: Date = new Date()): BuildStamp {
  return { id: computeBuildId(env), date: (env.BUILD_DATE ?? "").trim() || formatBuildDate(now) };
}

/** Workers: one line at start, e.g. "[tender-extraction] build 1ad762b1 (commit of 2026-12-18 14:02 UTC)". */
export function logBuildStamp(processName: string): void {
  const id = computeBuildId();
  const committed = git("log -1 --format=%cI");
  const when = committed && !Number.isNaN(Date.parse(committed)) ? ` (commit of ${formatBuildDate(new Date(committed))} UTC)` : "";
  console.log(`[${processName}] build ${id}${when}`);
}
