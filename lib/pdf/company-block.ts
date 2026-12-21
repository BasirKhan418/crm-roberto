/**
 * The company's letterhead for the documents of the waterproofing spec (offer letter, client progress report, site
 * sheet): name, address / phone / e-mail / VAT rows and logo from the company owner's profile. Server-only.
 */
import mongoose from "mongoose";

import { resolveCompanyOwnerUserId } from "@/db/repository/company-owner";
import { getCompanyProfileByUserId } from "@/db/repository/cprofile";
import { formatStructuredAddress } from "@/lib/address";
import { loadTenantScope } from "@/lib/company-scope";

type IdLike = string | mongoose.Types.ObjectId;
const has = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

export type CompanyBlock = { name: string; rows: string[]; logoUrl: string | null; city: string | null; email: string | null; phone: string | null; address: string | null };

export async function companyBlock(companyId: IdLike): Promise<CompanyBlock> {
  const scope = await loadTenantScope(companyId);
  const owner = await resolveCompanyOwnerUserId({ userId: String(companyId), companyId: new mongoose.Types.ObjectId(String(companyId)) });
  const result = await getCompanyProfileByUserId(scope, owner);
  const profile = (result.success ? result.profile : null) as Record<string, string | null | undefined> | null;
  const address =
    formatStructuredAddress({ streetNumber: profile?.streetNumber, streetName: profile?.streetName, postalCode: profile?.postalCode, city: profile?.city, country: profile?.country }) ?? profile?.address ?? null;
  return {
    name: profile?.companyName || "",
    rows: [address, profile?.phone, profile?.businessEmail, profile?.vatNumber ? `TVA ${profile.vatNumber}` : null].filter(has),
    logoUrl: profile?.logoUrl || null,
    city: profile?.city || null,
    email: profile?.businessEmail || null,
    phone: profile?.phone || null,
    address,
  };
}
