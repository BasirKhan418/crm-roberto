/**
 * M10/F2 (final UI polish, static checks): the hard-coded English strings removed by the pass stay gone, every new
 * `releasePolish.*` key resolves in EN and FR through translate(), the new data-testids of primary actions are present,
 * and the Super Admin licence badge uses the same tone helper as the company Settings → Modules card.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { m10Messages } from "@/lib/i18n/m10-messages";
import { translate } from "@/lib/i18n/messages";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

function leaves(value: unknown, prefix: string, out: string[] = []): string[] {
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) leaves(child, `${prefix}.${key}`, out);
  } else {
    out.push(prefix);
  }
  return out;
}

const REMOVED: Array<[file: string, text: string]> = [
  ["app/(auth)/workspace-setup/page.tsx", 'aria-label="toggle password visibility"'],
  ["app/(auth)/workspace-setup/page.tsx", 'aria-label="toggle confirm password visibility"'],
  ["components/providers/suspension-sse-listener.tsx", "Your account has been suspended. Please contact support."],
];

const TESTIDS: Array<[file: string, testId: string]> = [
  ["components/tasks/TaskWorkspace.tsx", "task-quick-add-submit"],
  ["components/tasks/TaskDetailPanel.tsx", "task-comment-edit-save"],
  ["app/(crm)/tenders/[id]/review/page.tsx", "review-open-quote"],
  ["components/projects/billing/ProjectBillingTab.tsx", "billing-over-invoiced-hint"],
];

describe("M10/F2 polish", () => {
  it("no longer hard-codes the English strings moved to i18n", () => {
    for (const [file, text] of REMOVED) expect(read(file), `${file} still contains ${text}`).not.toContain(text);
  });

  it("every releasePolish key resolves to a real text in EN and FR (not the key itself)", () => {
    const keys = leaves(m10Messages.en.releasePolish, "releasePolish");
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      const en = translate("en", key);
      const fr = translate("fr", key);
      expect(en, key).not.toBe(key);
      expect(fr, key).not.toBe(key);
      expect(fr, key).not.toBe(en);
    }
  });

  it("the components use the new keys", () => {
    expect(read("app/(auth)/workspace-setup/page.tsx")).toContain("releasePolish.workspaceSetup.togglePassword");
    expect(read("app/(auth)/workspace-setup/page.tsx")).toContain("releasePolish.workspaceSetup.toggleConfirmPassword");
    expect(read("components/projects/billing/ProjectBillingTab.tsx")).toContain("releasePolish.billing.overInvoicedHint");
    expect(read("components/providers/suspension-sse-listener.tsx")).toContain('"auth.accountSuspended"');
  });

  it("the over-invoiced hint (M07-D23) names the credit note in both languages and says HT in French", () => {
    expect(translate("en", "releasePolish.billing.overInvoicedHint")).toMatch(/credit note/i);
    expect(translate("fr", "releasePolish.billing.overInvoicedHint")).toMatch(/avoir/);
    expect(translate("fr", "releasePolish.billing.overInvoicedHint")).toMatch(/\bHT\b/);
  });

  it("primary actions carry their data-testid", () => {
    for (const [file, testId] of TESTIDS) expect(read(file), `${file} lacks ${testId}`).toContain(`data-testid="${testId}"`);
  });

  it("the admin companies search and status filter have accessible names", () => {
    const source = read("app/admin/companies/page.tsx");
    expect(source).toContain("placeholder={t.search} aria-label={t.search}");
    expect(source).toContain('<SelectTrigger className="h-11 w-full rounded-xl" aria-label={t.status}>');
  });

  it("the admin licence badge shares the company-side licence tone helper", () => {
    const source = read("components/admin/commercial/shared.tsx");
    expect(source).toContain("TONE_CLASSES[licenceStatusTone(status)]");
    expect(source).not.toContain("STATUS_TONES");
  });
});
