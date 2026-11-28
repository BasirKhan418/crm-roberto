import mongoose from "mongoose";

/**
 * M01 safety net for legacy models (records owned by a user field that now also carry companyId).
 * Before validation of a NEW document (save/create), if companyId is still empty, it is resolved
 * from the owner user's companyId. Callers should still pass the session's / parent record's
 * companyId explicitly; this only guarantees that no new record is written without its company
 * (e.g. background jobs or paths added later). It never overwrites a companyId that is already set,
 * and it does not run for updateOne/findOneAndUpdate upserts (those set companyId explicitly).
 */
export function companyIdFromOwnerPlugin(schema: mongoose.Schema, options: { ownerField: "user" | "userId" }) {
  schema.pre("validate", async function stampCompanyIdFromOwner() {
    const doc = this as mongoose.Document & Record<string, unknown>;
    if (!doc.isNew || doc.get("companyId")) return;

    const owner = doc.get(options.ownerField) as unknown;
    const ownerId = owner instanceof mongoose.Types.ObjectId ? owner : null;
    if (!ownerId) return;

    const db = mongoose.connection.db;
    if (!db) return;

    const user = await db
      .collection("users")
      .findOne({ _id: ownerId }, { projection: { companyId: 1 } });
    const companyId = user?.companyId;
    if (companyId instanceof mongoose.Types.ObjectId) {
      doc.set("companyId", companyId);
    }
  });
}
