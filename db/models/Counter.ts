import mongoose, { type Model } from "mongoose";

/**
 * Atomic per-company sequences (00-GROUND-RULES.md §6). Keys: "invoice:<year>", "quote:<year>",
 * later "project:<year>", "po:<year>", "amendment:<year>". Allocate only through db/repository/counter.ts.
 */
export interface CounterDocument {
  companyId: mongoose.Types.ObjectId;
  key: string;
  seq: number;
  createdAt?: Date;
  updatedAt?: Date;
}

const CounterSchema = new mongoose.Schema<CounterDocument>(
  {
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: "Company", required: true, index: true },
    key: { type: String, required: true, trim: true },
    seq: { type: Number, default: 0 },
  },
  { timestamps: true }
);

CounterSchema.index({ companyId: 1, key: 1 }, { unique: true, name: "unique_company_counter_key" });

const Counter: Model<CounterDocument> =
  (mongoose.models.Counter as Model<CounterDocument>) || mongoose.model<CounterDocument>("Counter", CounterSchema);

export default Counter;
