/**
 * Client report 17 Dec 2026 I13/R27: "Save the report" uploads the files still queued in the photo uploader first,
 * then saves with the new media ids; a failed file blocks the save and is named.
 */
import { describe, expect, it, vi } from "vitest";

import { unsavedPhotoCount, uploadAllPending, uploadPendingThenSave, type PendingUploadOutcome } from "@/lib/media/pending-uploads";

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

/**
 * Client report 18 Dec 2026 I13: what the embedded uploader does when the form saves (uploadAllPending), including the
 * race "Retry on one file, then Save at once", and the count the panel uses to ask before closing.
 */
describe("uploadAllPending (I13, 18 Dec 2026)", () => {
  type Chip = { id: string; name: string; status: "queued" | "uploading" | "saving" | "done" | "failed" };
  const chip = (id: string, status: Chip["status"]): Chip => ({ id, name: `${id}.jpg`, status });

  it("nothing waiting and nothing running: no run, no failure", async () => {
    const run = vi.fn();
    const result = await uploadAllPending<Chip>({ settleInFlight: async () => [], chips: () => [chip("a", "done")], invalidDetails: () => null, run });
    expect(run).not.toHaveBeenCalled();
    expect(result).toEqual({ mediaIds: [], failedNames: [], error: null });
  });

  it("RACE: a retry still running when Save is clicked is awaited; its media is saved and the file is not sent twice", async () => {
    const chips: Chip[] = [chip("a", "uploading")];
    const order: string[] = [];
    let finishRetry: () => void = () => undefined;
    const retry = new Promise<void>((resolve) => {
      finishRetry = () => {
        chips[0] = chip("a", "done");
        resolve();
      };
    });
    const run = vi.fn(async () => ({ mediaIds: [] as string[] }));
    const save = vi.fn(async (ids: string[]) => {
      order.push(`save:${ids.join(",")}`);
      return { ok: true };
    });
    const saving = uploadPendingThenSave({
      mediaIds: ["m0"],
      uploadPending: () =>
        uploadAllPending<Chip>({
          settleInFlight: async () => {
            await retry;
            order.push("retry settled");
            return ["m-retry"];
          },
          chips: () => chips,
          invalidDetails: () => null,
          run,
        }),
      save,
    });
    await Promise.resolve();
    expect(save).not.toHaveBeenCalled();
    finishRetry();
    const outcome = await saving;
    expect(order).toEqual(["retry settled", "save:m0,m-retry"]);
    expect(run).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ status: "saved", mediaIds: ["m0", "m-retry"] });
  });

  it("RACE: the retry fails → the file is uploaded again by the save; if it fails again the save is blocked and names it", async () => {
    const chips: Chip[] = [chip("a", "failed"), chip("b", "queued")];
    const run = vi.fn(async (targets: Chip[]) => {
      expect(targets.map((target) => target.id)).toEqual(["a", "b"]);
      chips[1] = chip("b", "done");
      return { mediaIds: ["m-b"] };
    });
    const result = await uploadAllPending<Chip>({ settleInFlight: async () => [], chips: () => chips, invalidDetails: () => null, run });
    expect(result).toEqual({ mediaIds: ["m-b"], failedNames: ["a.jpg"], error: null });

    const save = vi.fn();
    const outcome = await uploadPendingThenSave({ mediaIds: [], uploadPending: async () => result, save });
    expect(save).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ status: "uploadFailed", mediaIds: ["m-b"], failedNames: ["a.jpg"] });
  });

  it("reads the chips AFTER the running uploads settled (never a stale snapshot)", async () => {
    let chips: Chip[] = [chip("a", "uploading"), chip("b", "queued")];
    const run = vi.fn(async (targets: Chip[]) => {
      chips = chips.map((row) => (targets.some((target) => target.id === row.id) ? chip(row.id, "done") : row));
      return { mediaIds: targets.map((target) => `m-${target.id}`) };
    });
    const result = await uploadAllPending<Chip>({
      settleInFlight: async () => {
        if (chips[0].status === "uploading") {
          chips = [chip("a", "done"), chips[1]];
          return ["m-a"];
        }
        return [];
      },
      chips: () => chips,
      invalidDetails: () => null,
      run,
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0].map((target: Chip) => target.id)).toEqual(["b"]);
    expect(result).toEqual({ mediaIds: ["m-a", "m-b"], failedNames: [], error: null });
  });

  it("invalid uploader details: nothing is sent, every waiting file is named, the media already created are kept", async () => {
    const run = vi.fn();
    const result = await uploadAllPending<Chip>({
      settleInFlight: async () => ["m-a"],
      chips: () => [chip("a", "done"), chip("b", "queued")],
      invalidDetails: () => "Choose a category",
      run,
    });
    expect(run).not.toHaveBeenCalled();
    expect(result).toEqual({ mediaIds: ["m-a"], failedNames: ["b.jpg"], error: "Choose a category" });
  });

  it("a file skipped by the run for any reason still blocks the save", async () => {
    const chips: Chip[] = [chip("a", "queued")];
    const result = await uploadAllPending<Chip>({ settleInFlight: async () => [], chips: () => chips, invalidDetails: () => null, run: async () => ({ mediaIds: [] }) });
    expect(result.failedNames).toEqual(["a.jpg"]);
  });
});

describe("unsavedPhotoCount (I13, 18 Dec 2026)", () => {
  it("counts the files not uploaded yet and the uploaded media the report was not saved with", () => {
    expect(unsavedPhotoCount({ pendingFiles: 0, mediaIds: ["m1"], savedMediaIds: ["m1"] })).toBe(0);
    expect(unsavedPhotoCount({ pendingFiles: 2, mediaIds: ["m1"], savedMediaIds: ["m1"] })).toBe(2);
    expect(unsavedPhotoCount({ pendingFiles: 1, mediaIds: ["m1", "m2", "m3"], savedMediaIds: ["m1"] })).toBe(3);
    // Removing a saved photo is not a photo that would be lost.
    expect(unsavedPhotoCount({ pendingFiles: 0, mediaIds: [], savedMediaIds: ["m1"] })).toBe(0);
    expect(unsavedPhotoCount({ pendingFiles: -1, mediaIds: [], savedMediaIds: [] })).toBe(0);
  });
});
