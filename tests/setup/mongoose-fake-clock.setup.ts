/**
 * M08-D23 (lead): Mongoose's "stale connection" heuristic vs frozen test clocks.
 *
 * Mongoose (lib/connection.js, the readyState getter) reports DISCONNECTED when
 * `Date.now() - _lastHeartbeatAt >= 2 × heartbeatFrequencyMS` (meant for frozen AWS Lambda containers). Several
 * integration files freeze Date (`vi.useFakeTimers({ toFake: ["Date"] })` + `vi.setSystemTime(<a fixed instant>)`):
 * heartbeats then record the frozen instant, and once the real clock is past it, any Date reading that is not the
 * frozen one (real timers between tests, another instant set by the test) makes the connection look stale, so every
 * operation buffers until the next heartbeat (up to 10 s) and hits the 10 s buffering timeout under parallel load.
 * Symptom: "Connection operation buffering timed out after 10000ms" in b5-* / m07-t2-* transaction tests, only after
 * 10:00 UTC on 2026-12-04 (the frozen instant), only with several workers.
 *
 * Tests run against an in-memory replica set that is never frozen, so the heuristic is switched off in tests only by
 * keeping `_lastHeartbeatAt` null on the default connection (the check requires it to be non-null). Production code
 * and the driver's own monitoring are unchanged.
 */
import mongoose from "mongoose";

Object.defineProperty(mongoose.connection, "_lastHeartbeatAt", {
  configurable: true,
  get: () => null,
  set: () => undefined,
});
