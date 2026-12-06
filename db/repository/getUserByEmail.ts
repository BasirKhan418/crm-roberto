
import ConnectDb from "../connectDb";
import User from "../models/User";
import { ensureUserCompanyContext } from "@/db/repository/company";
import { createI18nKey } from "@/lib/i18n/messages";
const getUserByEmail = async (email: string) => {
    try{
        await ConnectDb();
        const user = await User.findOne({ email ,isEmailVerified: true }).select(
            "name email locale isOnboardingComplete isEmailVerified role companyId"
        );
        if (!user) {
            return { message: createI18nKey("serverMessages.userNotFound"), success: false };
        }

        const ensuredCompany = await ensureUserCompanyContext({
            userId: String(user._id),
            fallbackName: user.name,
            fallbackEmail: user.email,
            createIfMissing: false,
        });

        if (!ensuredCompany.success) {
            return { message: ensuredCompany.message, success: false };
        }

        user.role = ensuredCompany.role;
        if (ensuredCompany.companyId) user.companyId = ensuredCompany.companyId;
        return { message: createI18nKey("serverMessages.userFetchedSuccessfully"), success: true, user };
    }
    catch(error){
        return { message: "Error fetching user by email"+error, success: false };
    }
}

export default getUserByEmail;