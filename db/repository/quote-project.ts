/**
 * Test report C5: the project created from a quote (project.sourceQuoteId = the quote). Once it exists the work is
 * billed from the project (deposits and progress invoices), so the quote is not converted into one full invoice,
 * and the quote pages offer "Open project" instead of "Create project". Deleted projects do not count.
 * Every query is scoped by companyId (first argument).
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Project from "@/db/models/Project";

type Id = mongoose.Types.ObjectId | string;

const validIds = (ids: Id[]) => ids.map(String).filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id));

/** The id of the live project created from this quote, or null. */
export async function sourceProjectIdOf(companyId: Id, quoteId: Id): Promise<string | null> {
  const [id] = validIds([quoteId]);
  if (!id || !mongoose.isValidObjectId(String(companyId))) return null;
  await ConnectDb();
  const project = await Project.findOne({ companyId: new mongoose.Types.ObjectId(String(companyId)), sourceQuoteId: id, deletedAt: null })
    .select("_id")
    .lean<{ _id: mongoose.Types.ObjectId } | null>();
  return project ? String(project._id) : null;
}

/** quote id → id of the live project created from it, for the quotes given (one query). */
export async function sourceProjectIdsByQuote(companyId: Id, quoteIds: Id[]): Promise<Map<string, string>> {
  const ids = validIds(quoteIds);
  const out = new Map<string, string>();
  if (ids.length === 0 || !mongoose.isValidObjectId(String(companyId))) return out;
  await ConnectDb();
  const projects = await Project.find({ companyId: new mongoose.Types.ObjectId(String(companyId)), sourceQuoteId: { $in: ids }, deletedAt: null })
    .select("_id sourceQuoteId")
    .lean<Array<{ _id: mongoose.Types.ObjectId; sourceQuoteId: mongoose.Types.ObjectId }>>();
  for (const project of projects) out.set(String(project.sourceQuoteId), String(project._id));
  return out;
}

/** Ids of the company's quotes that have a live project created from them. */
export async function quoteIdsWithSourceProject(companyId: Id): Promise<mongoose.Types.ObjectId[]> {
  if (!mongoose.isValidObjectId(String(companyId))) return [];
  await ConnectDb();
  const ids = await Project.distinct("sourceQuoteId", {
    companyId: new mongoose.Types.ObjectId(String(companyId)),
    deletedAt: null,
    sourceQuoteId: { $type: "objectId" },
  });
  return ids as mongoose.Types.ObjectId[];
}
