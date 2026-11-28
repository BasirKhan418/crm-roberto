import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";

import ConnectDb from "@/db/connectDb";

let replSet: MongoMemoryReplSet | null = null;

/** Starts a 1-member in-memory replica set and connects the app's shared Mongoose connection to it. */
export async function startMongo(): Promise<string> {
  if (!replSet) {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: "wiredTiger" },
      // Several integration files start their own replica set in parallel; the 10 s default
      // launch timeout is too short on a loaded machine.
      instanceOpts: [{ launchTimeout: 60_000 }],
    });
  }
  const uri = replSet.getUri();
  process.env.MONGO_URI = uri;
  await ConnectDb();
  return uri;
}

export async function stopMongo(): Promise<void> {
  await mongoose.disconnect();
  const cache = (globalThis as { _mongooseCache?: { conn: unknown; promise: unknown } })._mongooseCache;
  if (cache) {
    cache.conn = null;
    cache.promise = null;
  }
  if (replSet) {
    await replSet.stop();
    replSet = null;
  }
}

/** Deletes every document in every collection (keeps indexes). */
export async function clearDb(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;
  const collections = await db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}
