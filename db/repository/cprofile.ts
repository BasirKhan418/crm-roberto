import ConnectDb from "../connectDb";
import CompanyProfile from "../models/CompanyProfile";
import { CreateCompanyProfileDTO, UpdateCompanyProfileDTO } from "../../validators/cprofile.schema";
import Company from "../models/Company";
import CompanyRegistration from "../models/CompanyRegistration";
import User from "../models/User";
import { formatStructuredAddress } from "@/lib/address";
import { scopedFilter, type TenantScope } from "@/lib/tenant";
import { createI18nKey } from "@/lib/i18n/messages";

// M01: the company profile stays keyed by the company owner's user id (`user`), and every
// read/update is also restricted to the caller's company (scope first, 00-GROUND-RULES §3).

export const createCompanyProfile = async (data: CreateCompanyProfileDTO) => {
    try{
         await ConnectDb();
        const address = formatStructuredAddress(data) ?? undefined;
        const newProfile = new CompanyProfile({ ...data, ...(address ? { address } : {}) });
        await newProfile.save();
        // M10/B1: scoped to the profile's company (stamped from the same owner), no findByIdAndUpdate.
        await User.updateOne({ _id: data.user, companyId: newProfile.companyId }, { $set: { isOnboardingComplete: true } });
        return { message: createI18nKey("serverMessages.companyProfileCreatedSuccessfully"), success: true, profile: newProfile };
    }
    catch(error){
        console.error("Error creating company profile:", error);
        return { message: "Error creating company profile: " + error, success: false };
    }
}

/**
 * The profile of a company whose owner never filled in the onboarding form (an owner invited by the Super Admin goes
 * straight to the dashboard): created from what is already known (company name, owner, sign-up details), so the
 * profile page, the logo upload and the PDFs work from the first day. Nothing is created while the owner still has the
 * onboarding form to fill in, and an existing profile is never touched. Never throws.
 */
export const ensureCompanyProfile = async (params: { companyId: unknown; ownerUserId: unknown; beforeInvitationAccepted?: boolean }): Promise<boolean> => {
    try {
        await ConnectDb();
        if (await CompanyProfile.exists({ user: params.ownerUserId })) return true;
        const company = await Company.findOne({ _id: params.companyId, ownerUserId: params.ownerUserId, deletedAt: null }).select("name").lean<{ name?: string } | null>();
        const owner = await User.findOne({ _id: params.ownerUserId, companyId: params.companyId })
            .select("name email isOnboardingComplete")
            .lean<{ name?: string; email: string; isOnboardingComplete?: boolean } | null>();
        if (!company || !owner || (!owner.isOnboardingComplete && !params.beforeInvitationAccepted)) return false;
        const signup = await CompanyRegistration.findOne({ companyId: params.companyId })
            .select("phone vatNumber country")
            .lean<{ phone?: string | null; vatNumber?: string | null; country?: string | null } | null>();
        const ownerName = owner.name?.trim() || owner.email;
        await CompanyProfile.create({
            companyId: params.companyId,
            user: params.ownerUserId,
            companyName: company.name?.trim() || ownerName,
            ownerName,
            businessEmail: owner.email,
            phone: signup?.phone ?? "",
            vatNumber: signup?.vatNumber ?? "",
            country: signup?.country || null,
        });
        return true;
    } catch (error) {
        // Created by a concurrent request (unique user index).
        if ((error as { code?: number })?.code === 11000) return true;
        console.error("ensureCompanyProfile failed", error);
        return false;
    }
}

export const getCompanyProfileByUserId = async (scope: TenantScope, userId: string) => {
    try {
        await ConnectDb();
        const find = () => CompanyProfile.findOne(scopedFilter(scope, "user", { user: userId })).lean();
        let profile = await find();
        if (!profile && (await ensureCompanyProfile({ companyId: scope.companyId, ownerUserId: userId }))) profile = await find();
        if (!profile) {
            return { message: createI18nKey("serverMessages.companyProfileNotFound"), success: false };
        }
        return { message: createI18nKey("serverMessages.companyProfileFetchedSuccessfully"), success: true, profile };
    }
    catch (error) {
        console.error("Error fetching company profile:", error);
        return { message: "Error fetching company profile: " + error, success: false };
    }
}

export const updateCompanyProfileByUserId = async (scope: TenantScope, userId: string, data: UpdateCompanyProfileDTO) => {
    try {
        await ConnectDb();
        const hasAddressField = 'streetNumber' in data || 'streetName' in data || 'postalCode' in data || 'city' in data || 'country' in data;
        const updateData = hasAddressField
          ? { ...data, address: formatStructuredAddress(data) }
          : data;
        await ensureCompanyProfile({ companyId: scope.companyId, ownerUserId: userId });
        const profile = await CompanyProfile.findOneAndUpdate(
            scopedFilter(scope, "user", { user: userId }),
            updateData,
          { returnDocument: 'after', runValidators: true }
        ).lean();

        if (!profile) {
            return { message: createI18nKey("serverMessages.companyProfileNotFound"), success: false };
        }

        return { message: createI18nKey("serverMessages.companyProfileUpdatedSuccessfully"), success: true, profile };
    }
    catch (error) {
        console.error("Error updating company profile:", error);
        return { message: "Error updating company profile: " + error, success: false };
    }
}

export const updateCompanyLogoByUserId = async (
  scope: TenantScope,
  userId: string,
  logoUrl: string | null,
  logoKey: string | null
) => {
  try {
    await ConnectDb();
    await ensureCompanyProfile({ companyId: scope.companyId, ownerUserId: userId });
    const profile = await CompanyProfile.findOneAndUpdate(
      scopedFilter(scope, "user", { user: userId }),
      { logoUrl, logoKey },
      { returnDocument: 'after' }
    ).lean();

    if (!profile) {
      return { message: createI18nKey("serverMessages.companyProfileNotFound"), success: false };
    }

    return { message: createI18nKey("serverMessages.logoUpdatedSuccessfully"), success: true, profile };
  } catch (error) {
    console.error('Error updating company logo:', error);
    return { message: 'Error updating company logo: ' + error, success: false };
  }
}