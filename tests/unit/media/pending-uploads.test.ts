/**
 * Client report 17 Dec 2026 I13/R27: "Save the report" uploads the files still queued in the photo uploader first,
 * then saves with the new media ids; a failed file blocks the save and is named.
 */
import { describe, expect, it, vi } from "vitest";

import { uploadPendingThenSave, type PendingUploadOutcome } from "@/lib/media/pending-uploads";

describe("uploadPendingThenSave", () => {
  it("uploads the queued files BEFORE saving and saves with the new ids (no duplicates, order kept)", async () => {
    const calls: string[] = [];
    const uploadPending = vi.fn(async (): Promise<PendingUploadOutcome> => {
      calls.push("upload");
      return { mediaIds: ["m2", "m3"], failedNames: [], error: null };
    });
    const save = vi.fn(async (ids: string[]) => {
      calls.push("save");
      return { ok: true, ids };
    });
    const result = await uploadPendingThenSave({ mediaIds: ["m1", "m2"], uploadPending, save });
    expect(calls).toEqual(["upload", "save"]);
    expect(save).toHaveBeenCalledWith(["m1", "m2", "m3"]);
    expect(result).toEqual({ status: "saved", mediaIds: ["m1", "m2", "m3"], result: { ok: true, ids: ["m1", "m2", "m3"] } });
  });

  it("does not save when a file failed, names it and keeps the media already uploaded", async () => {
    const save = vi.fn();
    const result = await uploadPendingThenSave({
      mediaIds: ["m1"],
      uploadPending: async () => ({ mediaIds: ["m2"], failedNames: ["toit.jpg"], error: null }),
      save,
    });
    expect(save).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "uploadFailed", mediaIds: ["m1", "m2"], failedNames: ["toit.jpg"], error: null });
  });

  it("does not save when the uploader details are invalid", async () => {
    const save = vi.fn();
    const result = await uploadPendingThenSave({
      mediaIds: [],
      uploadPending: async () => ({ mediaIds: [], failedNames: ["a.jpg"], error: "Catégorie invalide" }),
      save,
    });
    expect(save).not.toHaveBeenCalled();
    expect(result.status).toBe("uploadFailed");
  });

  it("saves directly without an uploader", async () => {
    const save = vi.fn(async (ids: string[]) => ids.length);
    expect(await uploadPendingThenSave({ mediaIds: ["m1"], uploadPending: null, save })).toEqual({ status: "saved", mediaIds: ["m1"], result: 1 });
  });
});
