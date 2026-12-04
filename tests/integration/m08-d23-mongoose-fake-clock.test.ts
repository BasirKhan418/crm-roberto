/**
 * M08-D23 (lead): a Date frozen in the past (as b5-* / m07-t2-* do) must not make the in-memory connection look stale
 * once the real clock moves on (Mongoose's heartbeat heuristic, see tests/setup/mongoose-fake-clock.setup.ts).
 */
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { startMongo, stopMongo } from "@/tests/setup/mongo";

beforeAll(startMongo);
afterAll(async () => {
  vi.useRealTimers();
  await stopMongo();
});

describe("M08-D23 frozen Date vs Mongoose heartbeat staleness", () => {
  it("a heartbeat recorded under a Date frozen one day back leaves the connection connected under the real clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.now() - 24 * 60 * 60 * 1000));
    // What the driver's serverHeartbeatSucceeded listener does (node-mongodb-native/connection.js).
    (mongoose.connection as unknown as { _lastHeartbeatAt: number | null })._lastHeartbeatAt = Date.now();
    vi.useRealTimers();
    expect(mongoose.connection.readyState).toBe(mongoose.ConnectionStates.connected);
    const session = await mongoose.startSession();
    await session.endSession();
  });
});
