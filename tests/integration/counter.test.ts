import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import Counter from "@/db/models/Counter";
import { ensureSequenceAtLeast, nextSequence, peekSequence } from "@/db/repository/counter";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(async () => {
  await startMongo();
  await Counter.init();
});

afterAll(async () => {
  await stopMongo();
});

beforeEach(async () => {
  await clearDb();
});

describe("db/repository/counter", () => {
  it("returns exactly 1..100 for 100 parallel allocations of the same company and key", async () => {
    const companyId = new mongoose.Types.ObjectId();
    const values = await Promise.all(Array.from({ length: 100 }, () => nextSequence({ companyId, key: "invoice:2026" })));
    expect([...values].sort((a, b) => a - b)).toEqual(Array.from({ length: 100 }, (_, index) => index + 1));
    expect(new Set(values).size).toBe(100);
    expect(await Counter.countDocuments({ companyId })).toBe(1);
  });

  it("keeps two companies independent", async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    expect(await nextSequence({ companyId: a, key: "invoice:2026" })).toBe(1);
    expect(await nextSequence({ companyId: a, key: "invoice:2026" })).toBe(2);
    expect(await nextSequence({ companyId: b, key: "invoice:2026" })).toBe(1);
    expect(await peekSequence({ companyId: a, key: "invoice:2026" })).toBe(2);
    expect(await peekSequence({ companyId: b, key: "invoice:2026" })).toBe(1);
  });

  it("keeps keys of the same company independent", async () => {
    const companyId = String(new mongoose.Types.ObjectId());
    await nextSequence({ companyId, key: "invoice:2026" });
    expect(await nextSequence({ companyId, key: "quote:2026" })).toBe(1);
    expect(await nextSequence({ companyId, key: "invoice:2027" })).toBe(1);
  });

  it("peekSequence returns 0 for an unused key and does not consume", async () => {
    const companyId = new mongoose.Types.ObjectId();
    expect(await peekSequence({ companyId, key: "quote:2026" })).toBe(0);
    expect(await peekSequence({ companyId, key: "quote:2026" })).toBe(0);
    expect(await Counter.countDocuments({})).toBe(0);
    expect(await nextSequence({ companyId, key: "quote:2026" })).toBe(1);
  });

  it("ensureSequenceAtLeast raises the value and never decreases it", async () => {
    const companyId = new mongoose.Types.ObjectId();
    expect(await ensureSequenceAtLeast({ companyId, key: "invoice:2026", value: 41 })).toBe(41);
    expect(await nextSequence({ companyId, key: "invoice:2026" })).toBe(42);
    expect(await ensureSequenceAtLeast({ companyId, key: "invoice:2026", value: 10 })).toBe(42);
    expect(await peekSequence({ companyId, key: "invoice:2026" })).toBe(42);
    expect(await ensureSequenceAtLeast({ companyId, key: "invoice:2026", value: 50 })).toBe(50);
    expect(await nextSequence({ companyId, key: "invoice:2026" })).toBe(51);
  });

  it("rejects an invalid company id and an empty key", async () => {
    await expect(nextSequence({ companyId: "not-an-id", key: "invoice:2026" })).rejects.toThrow(/companyId/);
    await expect(nextSequence({ companyId: new mongoose.Types.ObjectId(), key: "  " })).rejects.toThrow(/key/);
  });
});
