/**
 * M10/F1: pure helpers of the Super Admin "Data export" panel (lib/exports/export-ui.ts).
 */
import { describe, expect, it } from "vitest";

import { canDownloadExport, EXPORT_POLL_MS, exportRefreshInterval, formatExportDate, formatExportSize, isExportPending } from "@/lib/exports/export-ui";

const now = new Date("2026-12-05T10:00:00.000Z");

describe("polling", () => {
  it("polls every 5 s while an export is queued or running, else stops", () => {
    expect(EXPORT_POLL_MS).toBe(5_000);
    expect(exportRefreshInterval(undefined)).toBe(0);
    expect(exportRefreshInterval([])).toBe(0);
    expect(exportRefreshInterval([{ id: "a", status: "ready", expiresAt: null }, { id: "b", status: "failed", expiresAt: null }])).toBe(0);
    expect(exportRefreshInterval([{ id: "a", status: "ready", expiresAt: null }, { id: "b", status: "queued", expiresAt: null }])).toBe(5_000);
    expect(exportRefreshInterval([{ id: "b", status: "running", expiresAt: null }])).toBe(5_000);
    expect(isExportPending("expired")).toBe(false);
  });
});

describe("canDownloadExport", () => {
  it("only ready and not expired", () => {
    expect(canDownloadExport({ id: "a", status: "ready", expiresAt: "2026-12-12T10:00:00.000Z" }, now)).toBe(true);
    expect(canDownloadExport({ id: "a", status: "ready", expiresAt: "2026-12-05T10:00:00.000Z" }, now)).toBe(false);
    expect(canDownloadExport({ id: "a", status: "ready", expiresAt: "not a date" }, now)).toBe(false);
    expect(canDownloadExport({ id: "a", status: "ready", expiresAt: null }, now)).toBe(true);
    for (const status of ["queued", "running", "failed", "expired"] as const) {
      expect(canDownloadExport({ id: "a", status, expiresAt: "2026-12-12T10:00:00.000Z" }, now)).toBe(false);
    }
  });
});

describe("formatting", () => {
  it.each([
    [0, "0 B", "0 o"],
    [512, "512 B", "512 o"],
    [1536, "1.5 KB", "1,5 Ko"],
    [12.3 * 1024 * 1024, "12.3 MB", "12,3 Mo"],
    [150 * 1024 * 1024, "150 MB", "150 Mo"],
    [1.25 * 1024 ** 3, "1.3 GB", "1,3 Go"],
    [-5, "0 B", "0 o"],
  ])("%d bytes → %s / %s", (bytes, en, fr) => {
    expect(formatExportSize(bytes, "en")).toBe(en);
    expect(formatExportSize(bytes, "fr")).toBe(fr);
  });

  it("formats dates and falls back to a dash", () => {
    expect(formatExportDate(null, "en")).toBe("-");
    expect(formatExportDate("nope", "fr")).toBe("-");
    expect(formatExportDate("2026-12-05T10:00:00.000Z", "en")).toMatch(/2026/);
    expect(formatExportDate("2026-12-05T10:00:00.000Z", "fr")).toMatch(/déc\.? 2026/);
  });
});
