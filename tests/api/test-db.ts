/**
 * Direct access to the TEST server's database: MONGO_URI written to .env.test.local by tests/setup/test-server.ts, always
 * a local in-memory replica set. Only for records the calling spec created.
 */
import { readFileSync } from "fs";
import path from "path";

import { expect } from "@playwright/test";
import mongoose from "mongoose";

function testMongoUri(): string {
  const env = readFileSync(path.join(process.cwd(), ".env.test.local"), "utf8");
  const raw = env.match(/^MONGO_URI=(.*)$/m)?.[1] ?? "";
  const uri = raw.startsWith('"') ? (JSON.parse(raw) as string) : raw;
  // Never anything but the local in-memory test database.
  expect(uri).toMatch(/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/);
  return uri;
}

/** Runs `fn` against the test server's database (a short-lived connection, closed afterwards). */
export async function withTestDb<T>(fn: (db: mongoose.Connection) => Promise<T>): Promise<T> {
  const connection = await mongoose.createConnection(testMongoUri()).asPromise();
  try {
    return await fn(connection);
  } finally {
    await connection.close();
  }
}
