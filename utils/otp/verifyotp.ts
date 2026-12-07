import ConnectDb from "@/db/connectDb";
import OneTimeCode from "@/db/models/OneTimeCode";
import { createI18nKey } from "@/lib/i18n/messages";
import { hashOneTimeCode, sameCodeHash } from "./codeHash";

// Maximum failed OTP attempts before the code is invalidated.
const MAX_OTP_ATTEMPTS = 5;

type VerifyOtpSuccessResult = {
    message: string;
    success: true;
};

type VerifyOtpErrorReason = "invalid_otp" | "otp_expired" | "too_many_attempts" | "store_unavailable";

type VerifyOtpErrorResult = {
    message: string;
    success: false;
    reason: VerifyOtpErrorReason;
};

export type VerifyOtpResult = VerifyOtpSuccessResult | VerifyOtpErrorResult;

type CodeRow = { codeHash?: string | null; expiresAt?: Date | null; attempts?: number };

const expired = (): VerifyOtpErrorResult => ({ message: createI18nKey("serverMessages.otpNotFoundOrExpired"), success: false, reason: "otp_expired" });
const tooManyAttempts = (): VerifyOtpErrorResult => ({ message: createI18nKey("serverMessages.tooManyFailedAttemptsPleaseRequestA"), success: false, reason: "too_many_attempts" });

/** Checks the code of `key`; a right code is used up, 5 wrong ones invalidate it. */
export const verifyOtp = async (key: string, otp: string, now: Date = new Date()): Promise<VerifyOtpResult> => {
    try {
        await ConnectDb();
        const row = await OneTimeCode.findOne({ key }).select("codeHash expiresAt attempts").lean<CodeRow | null>();
        if (!row?.codeHash || !row.expiresAt || row.expiresAt <= now) return expired();

        const invalidate = () => OneTimeCode.updateOne({ key, codeHash: row.codeHash }, { $set: { codeHash: null, expiresAt: null } });
        if ((row.attempts ?? 0) >= MAX_OTP_ATTEMPTS) {
            await invalidate();
            return tooManyAttempts();
        }

        if (!sameCodeHash(hashOneTimeCode(key, otp.trim()), row.codeHash)) {
            const after = await OneTimeCode.findOneAndUpdate({ key, codeHash: row.codeHash }, { $inc: { attempts: 1 } }, { returnDocument: "after" }).select("attempts").lean<CodeRow | null>();
            if ((after?.attempts ?? MAX_OTP_ATTEMPTS) >= MAX_OTP_ATTEMPTS) {
                await invalidate();
                return tooManyAttempts();
            }
            return { message: createI18nKey("serverMessages.invalidOtp"), success: false, reason: "invalid_otp" };
        }

        // Used once: a simultaneous second use finds it gone.
        const used = await OneTimeCode.updateOne({ key, codeHash: row.codeHash }, { $set: { codeHash: null, expiresAt: null, attempts: 0 } });
        if (used.modifiedCount !== 1) return expired();
        return { message: createI18nKey("serverMessages.otpVerifiedSuccessfully"), success: true };
    }
    catch(error){
        console.error("Error verifying OTP:", error);
        return {
            message: createI18nKey("serverMessages.otpVerificationServiceIsTemporarilyUnavailablePlease"),
            success: false,
            reason: "store_unavailable",
        };
    }
}
