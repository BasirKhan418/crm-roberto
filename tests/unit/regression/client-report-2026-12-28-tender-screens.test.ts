/**
 * Client report 27/28 Dec 2026, tender screens: the steps, the introductory paragraphs shown together, and the badge of
 * a tender without any line left to check (BUG-02).
 */
import { describe, expect, it } from "vitest";

import { tenderDisplay } from "@/components/tenders/TenderStatusBadge";
import { translate } from "@/lib/i18n/messages";
import { groupNotes, paragraphCount } from "@/lib/tenders/note-groups";
import { computeTenderStats } from "@/lib/tenders/stats";
import { tenderSteps, type TenderStepInput } from "@/lib/tenders/steps";

const row = (rowId: string, kind: string, extra: Record<string, unknown> = {}) => ({ rowId, kind, ...extra });

describe("groupNotes", () => {
  it("puts the introduction in one entry and leaves a single remark alone", () => {
    const rows = [row("n1", "note"), row("n2", "note"), row("n3", "note"), row("s1", "section"), row("i1", "item"), row("n4", "note"), row("i2", "item"), row("n5", "note"), row("n6", "note")];
    const entries = groupNotes(rows);
    expect(entries.map((entry) => (entry.type === "group" ? `group:${entry.group.id}:${paragraphCount(entry.group)}:${entry.group.introductory}` : entry.row.rowId))).toEqual(["group:n1:3:true", "s1", "i1", "n4", "i2", "group:n5:2:false"]);
    // Nothing is lost.
    expect(entries.flatMap((entry) => (entry.type === "group" ? entry.group.rows : [entry.row]))).toEqual(rows);
  });

  it("keeps a paragraph with an alert, or taken out by the user, on its own line", () => {
    const rows = [row("n1", "note"), row("n2", "note", { issues: ["text_mismatch"] }), row("n3", "note"), row("n4", "note", { hidden: true, hiddenReason: "user_deleted" })];
    expect(groupNotes(rows).every((entry) => entry.type === "row")).toBe(true);
  });
});

describe("tenderSteps", () => {
  const input: TenderStepInput = { screen: "price", unchecked: 0, missingPrices: 0, previewed: false, responseStatus: "pricing" };
  const current = (patch: Partial<TenderStepInput>) => tenderSteps({ ...input, ...patch }).find((step) => step.state === "current")?.key ?? null;
  it("goes import → check → price → preview → send", () => {
    expect(tenderSteps(input).map((step) => step.key)).toEqual(["import", "check", "price", "preview", "send"]);
    expect(current({ screen: "check", unchecked: 3 })).toBe("check");
    expect(current({ missingPrices: 2 })).toBe("price");
    expect(current({})).toBe("preview");
    expect(current({ previewed: true })).toBe("send");
    expect(current({ responseStatus: "answered" })).toBeNull();
  });
  it("does not call the lines checked while some are left", () => {
    expect(tenderSteps({ ...input, unchecked: 1 })[1]).toEqual({ key: "check", state: "todo" });
  });
});

describe("BUG-02: « À vérifier »", () => {
  it("is not shown when no line is left to check", () => {
    expect(tenderDisplay("review", { itemCount: 7, issueCount: 2 })).toMatchObject({ key: "tenders.ui.toCheckBadge", vars: { count: 2 } });
    const none = tenderDisplay("review", { itemCount: 7, issueCount: 0 })!;
    expect(translate("fr", none.key)).toBe("Lignes vérifiées");
  });
  it("counts an article left without its quantity", () => {
    expect(computeTenderStats([{ kind: "item", quantity: null }, { kind: "item", quantity: 2 }, { kind: "item", quantity: null, option: true }, { kind: "item", quantity: null, mention: "pm" }]).issueCount).toBe(1);
  });
});
