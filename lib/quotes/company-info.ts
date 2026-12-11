/**
 * Test report C8: a quote (or invoice) must show the issuing company's phone, address and VAT number. The send
 * modal warns, with a link to the company profile, while one of them is empty (pure, client-safe).
 */
import { hasStructuredAddress, type AddressDetails } from "@/lib/address";

export const COMPANY_INFO_FIELDS = ["phone", "address", "vatNumber"] as const;
export type CompanyInfoField = (typeof COMPANY_INFO_FIELDS)[number];

export type CompanyInfoSource = AddressDetails & {
  phone?: string | null;
  address?: string | null;
  vatNumber?: string | null;
};

/** Where the company profile is edited. */
export const COMPANY_PROFILE_PATH = "/profile#company-profile";

const filled = (value: unknown) => typeof value === "string" && value.trim().length > 0;

/** The required company details that are empty, in display order (all three without a profile). */
export function missingCompanyInfo(profile: CompanyInfoSource | null | undefined): CompanyInfoField[] {
  if (!profile) return [...COMPANY_INFO_FIELDS];
  const missing: CompanyInfoField[] = [];
  if (!filled(profile.phone)) missing.push("phone");
  if (!filled(profile.address) && !hasStructuredAddress(profile)) missing.push("address");
  if (!filled(profile.vatNumber)) missing.push("vatNumber");
  return missing;
}
