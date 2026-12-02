/**
 * M04/F1: /tenders page access (construction feature explicitly ON + tenders:view) and the upload dialog's file
 * checks (type by extension first, empty file, 30 MB).
 */
import { describe, expect, it } from "vitest";

import { getDefaultModulePermissions, type ModulePermissionsMap } from "@/lib/permissions";
import { canAccessCrmPath } from "@/lib/route-access";
import { TENDER_MAX_UPLOAD_BYTES } from "@/lib/tenders/constants";
import { tenderFileMimeType, tenderFileProblem } from "@/lib/tenders/upload";

const ROLES = ["administrator", "manager", "standard_user", "secretary", "technician", "read_only"] as const;

describe("canAccessCrmPath('/tenders')", () => {
  it.each(ROLES)("%s: follows the default tenders:view permission when construction is on", (role) => {
    const expected = getDefaultModulePermissions(role, "tenders").canView;
    expect(canAccessCrmPath("/tenders", role, null, { construction: true })).toBe(expected);
    expect(canAccessCrmPath("/tenders/abc/review", role, null, { construction: true })).toBe(expected);
  });

  it("defaults: administrator, manager, secretary and read_only see tenders; standard_user and technician do not", () => {
    const visible = ROLES.filter((role) => canAccessCrmPath("/tenders", role, null, { construction: true }));
    expect(visible).toEqual(["administrator", "manager", "secretary", "read_only"]);
  });

  it("is closed when construction is off or unknown (paid module, default off)", () => {
    expect(canAccessCrmPath("/tenders", "administrator", null, { construction: false })).toBe(false);
    expect(canAccessCrmPath("/tenders", "administrator", null, {})).toBe(false);
    expect(canAccessCrmPath("/tenders", "administrator", null, null)).toBe(false);
  });

  it("uses the live role-matrix permissions when given", () => {
    const denied = { tenders: { canView: false, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false } } as unknown as ModulePermissionsMap;
    expect(canAccessCrmPath("/tenders", "administrator", denied, { construction: true })).toBe(false);
    const granted = { tenders: { canView: true, canCreate: false, canEdit: false, canDelete: false, canExport: false, canManage: false } } as unknown as ModulePermissionsMap;
    expect(canAccessCrmPath("/tenders", "technician", granted, { construction: true })).toBe(true);
  });

  it("does not match a longer path that only starts with the same letters", () => {
    expect(canAccessCrmPath("/tendersx", "technician", null, { construction: false })).toBe(true);
  });
});

describe("tender upload file checks", () => {
  it.each([
    ["dpgf.xlsx", "", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["dqe.CSV", "application/vnd.ms-excel", "text/csv"],
    ["photo.heic", "", "image/heic"],
    ["scan.pdf", "application/pdf", "application/pdf"],
    ["bordereau.docx", "application/octet-stream", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["IMG_0001", "image/jpeg", "image/jpeg"],
    ["notes.txt", "text/plain", "text/plain"],
    ["no-extension", "", "application/octet-stream"],
  ])("%s (%s) → %s", (name, type, expected) => {
    expect(tenderFileMimeType({ name, type })).toBe(expected);
  });

  it("refuses other types, empty files and files over 30 MB", () => {
    expect(tenderFileProblem({ name: "notes.txt", type: "text/plain", size: 10 })).toBe("type");
    expect(tenderFileProblem({ name: "archive.zip", type: "application/zip", size: 10 })).toBe("type");
    expect(tenderFileProblem({ name: "dpgf.xlsx", type: "", size: 0 })).toBe("empty");
    expect(tenderFileProblem({ name: "dpgf.xlsx", type: "", size: TENDER_MAX_UPLOAD_BYTES + 1 })).toBe("size");
    expect(tenderFileProblem({ name: "dpgf.xlsx", type: "", size: TENDER_MAX_UPLOAD_BYTES })).toBeNull();
  });
});
