import { describe, expect, it } from "vitest";

import { feedbackModuleKey, isFeedbackScreenshotType } from "@/lib/feedback/constants";
import { feedbackNotifyEmails } from "@/lib/feedback/notify-recipients";
import { feedbackCreateSchema } from "@/lib/feedback/schemas";
import { translate } from "@/lib/i18n/messages";

describe("support requests (ROBYGEST feedback)", () => {
  it("names the module from the page", () => {
    expect(feedbackModuleKey("/dashboard")).toBe("dashboard");
    expect(feedbackModuleKey("/projects/abc?tab=tasks")).toBe("projects");
    expect(feedbackModuleKey("/settings/modules")).toBe("settings");
    expect(feedbackModuleKey("/team/absences")).toBe("absences");
    expect(feedbackModuleKey("/unknown")).toBe("application");
    for (const key of ["dashboard", "projects", "absences", "application"]) {
      expect(translate("fr", `feedback.modules.${key}`)).not.toContain("feedback.");
    }
  });

  it("reads comma- or semicolon-separated inboxes and drops invalid ones", () => {
    expect(feedbackNotifyEmails(" a@x.lu; b@y.lu ,nope,, a@x.lu")).toEqual(["a@x.lu", "b@y.lu"]);
    expect(feedbackNotifyEmails("")).toEqual([]);
    expect(feedbackNotifyEmails(undefined)).toEqual([]);
  });

  it("accepts images only, at most 5 screenshots and 5000 characters", () => {
    expect(isFeedbackScreenshotType("image/PNG")).toBe(true);
    expect(isFeedbackScreenshotType("application/pdf")).toBe(false);
    const base = { feedbackType: "bug", message: "It breaks", modulePath: "/dashboard" };
    expect(feedbackCreateSchema.safeParse(base).success).toBe(true);
    expect(feedbackCreateSchema.safeParse({ ...base, feedbackType: "other" }).success).toBe(false);
    expect(feedbackCreateSchema.safeParse({ ...base, message: "x".repeat(5001) }).success).toBe(false);
    const shot = { originalName: "a.png", mimeType: "image/png", sizeBytes: 10, storageKey: "companies/x/feedback/a.png" };
    expect(feedbackCreateSchema.safeParse({ ...base, screenshots: Array(6).fill(shot) }).success).toBe(false);
  });
});
