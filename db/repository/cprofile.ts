import ConnectDb from "../connectDb";
import CompanyProfile from "../models/CompanyProfile";
import { CreateCompanyProfileDTO, UpdateCompanyProfileDTO } from "../../validators/cprofile.schema";
import User from "../models/User";
import { formatStructuredAddress } from "@/lib/address";
import { scopedFilter, type TenantScope } from "@/lib/tenant";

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
        return { message: "Company profile created successfully", success: true, profile: newProfile };
    }
    catch(error){
        console.error("Error creating company profile:", error);
        return { message: "Error creating company profile: " + error, success: false };
    }
}

export const getCompanyProfileByUserId = async (scope: TenantScope, userId: string) => {
    try {
        await ConnectDb();
        const profile = await CompanyProfile.findOne(scopedFilter(scope, "user", { user: userId })).lean();
        if (!profile) {
            return { message: "Company profile not found", success: false };
        }
        return { message: "Company profile fetched successfully", success: true, profile };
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
        const profile = await CompanyProfile.findOneAndUpdate(
            scopedFilter(scope, "user", { user: userId }),
            updateData,
          { returnDocument: 'after', runValidators: true }
        ).lean();

        if (!profile) {
            return { message: "Company profile not found", success: false };
        }

        return { message: "Company profile updated successfully", success: true, profile };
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
    const profile = await CompanyProfile.findOneAndUpdate(
      scopedFilter(scope, "user", { user: userId }),
      { logoUrl, logoKey },
      { returnDocument: 'after' }
    ).lean();

    if (!profile) {
      return { message: 'Company profile not found', success: false };
    }

    return { message: 'Logo updated successfully', success: true, profile };
  } catch (error) {
    console.error('Error updating company logo:', error);
    return { message: 'Error updating company logo: ' + error, success: false };
  }
}