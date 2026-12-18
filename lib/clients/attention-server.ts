/**
 * Garage report 18 Dec 2026 (FG1): the « À l'attention de » line of a document, read from the contact (server only).
 * Never throws: a document is printed without the line when the contact cannot be read.
 */
import mongoose from "mongoose";

import ConnectDb from "@/db/connectDb";
import Client from "@/db/models/Client";
import { attentionLine, type ContactPersonLike } from "@/lib/clients/attention";

export async function loadAttentionLine(companyId: unknown, clientId: unknown, locale: "en" | "fr"): Promise<string | null> {
  const company = companyId ? String(companyId) : "";
  const client = clientId ? String(clientId) : "";
  if (!mongoose.Types.ObjectId.isValid(company) || !mongoose.Types.ObjectId.isValid(client)) return null;
  try {
    await ConnectDb();
    const row = await Client.findOne({ _id: client, companyId: company }).select("clientType title firstName lastName jobTitle").lean<ContactPersonLike | null>();
    return attentionLine(row, locale);
  } catch {
    return null;
  }
}
