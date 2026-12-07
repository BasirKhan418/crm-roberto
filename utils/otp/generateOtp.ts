import ConnectDb from "@/db/connectDb";
import OneTimeCode from "@/db/models/OneTimeCode";
import { createI18nKey } from "@/lib/i18n/messages";
import { hashOneTimeCode } from "./codeHash";

const RATE_LIMIT_WINDOW_SECONDS = 5 * 60;
const MAX_OTP_REQUESTS_PER_WINDOW = 5;
const RESEND_COOLDOWN_SECONDS = 30;
const PURGE_GRACE_MS = 60 * 60_000;

type GenerateOtpSuccessResult = {
    success: true;
    message: string;
};

type GenerateOtpErrorReason = "rate_limit" | "cooldown" | "store_unavailable";

type GenerateOtpErrorResult = {
    success: false;
    reason: GenerateOtpErrorReason;
    message: string;
    retryAfterSeconds?: number;
};

export type GenerateOtpResult = GenerateOtpSuccessResult | GenerateOtpErrorResult;

type CodeRow = { windowStartedAt: Date; windowCount?: number; cooldownUntil?: Date | null };

const secondsUntil = (date: Date, now: Date) => Math.max(1, Math.ceil((date.getTime() - now.getTime()) / 1000));

/**
 * Stores a new code for `key` (it replaces the previous one), valid `ttl` seconds. At most 5 codes per 5 minutes and one
 * every 30 seconds per key; a refused request does not count.
 */
export const generateOtp = async (key: string, otp: string, ttl: number, now: Date = new Date()): Promise<GenerateOtpResult> => {
    try {
        await ConnectDb();
        const row = await OneTimeCode.findOne({ key }).select("windowStartedAt windowCount cooldownUntil").lean<CodeRow | null>();

        if (row?.cooldownUntil && row.cooldownUntil > now) {
            const seconds = secondsUntil(row.cooldownUntil, now);
            return { message: createI18nKey("serverMessages.otpCooldown", { seconds }), success: false, reason: "cooldown", retryAfterSeconds: seconds };
        }

        const windowEnd = row ? new Date(row.windowStartedAt.getTime() + RATE_LIMIT_WINDOW_SECONDS * 1000) : null;
        const windowOpen = Boolean(windowEnd && windowEnd > now);
        if (windowOpen && windowEnd && (row?.windowCount ?? 0) >= MAX_OTP_REQUESTS_PER_WINDOW) {
            return {
                message: createI18nKey("serverMessages.tooManyOtpRequestsMax5Requests"),
                success: false,
                reason: "rate_limit",
                retryAfterSeconds: secondsUntil(windowEnd, now),
            };
        }

        const windowStartedAt = windowOpen && row ? row.windowStartedAt : now;
        const expiresAt = new Date(now.getTime() + ttl * 1000);
        const purgeAfter = Math.max(expiresAt.getTime(), windowStartedAt.getTime() + RATE_LIMIT_WINDOW_SECONDS * 1000);
        try {
            await OneTimeCode.updateOne(
                { key },
                {
                    $set: {
                        codeHash: hashOneTimeCode(key, otp),
                        expiresAt,
                        attempts: 0,
                        windowStartedAt,
                        windowCount: windowOpen ? (row?.windowCount ?? 0) + 1 : 1,
                        cooldownUntil: new Date(now.getTime() + RESEND_COOLDOWN_SECONDS * 1000),
                        purgeAt: new Date(purgeAfter + PURGE_GRACE_MS),
                    },
                },
                { upsert: true }
            );
        } catch (error) {
            if ((error as { code?: number } | null)?.code !== 11000) throw error;
            // A simultaneous request for the same email just stored its own code.
            return { message: createI18nKey("serverMessages.otpCooldown", { seconds: RESEND_COOLDOWN_SECONDS }), success: false, reason: "cooldown", retryAfterSeconds: RESEND_COOLDOWN_SECONDS };
        }

        return { message: createI18nKey("serverMessages.otpGeneratedAndStoredSuccessfully"), success: true };
    }
    catch(error){
        console.error("Error generating OTP:", error);
        return {
            message: createI18nKey("serverMessages.otpServiceIsTemporarilyUnavailablePleaseTry"),
            success: false,
            reason: "store_unavailable",
        };
    }
}
