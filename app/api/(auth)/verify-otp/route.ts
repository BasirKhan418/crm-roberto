import { NextResponse,NextRequest } from "next/server";
import { verifyOtp } from "@/utils/otp/verifyotp";
import { markEmailAsVerified, openCrmMembership } from "@/db/repository/auth";
import { buildValidationError } from "@/utils/api/validation";
import { z } from "zod";
import { startSession } from "@/lib/session";

const verifyOtpSchema = z.object({
    email: z.string().email("Invalid email"),
    otp: z.string().length(6, "OTP must be 6 digits").regex(/^\d+$/, "OTP must be numeric"),
});

export async function POST(request: NextRequest) {
    try{
        const body = await request.json();
        const parsed = verifyOtpSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(buildValidationError(parsed.error), { status: 400 });
        }
        const { email, otp } = parsed.data;

        const result = await verifyOtp(email, otp);
        if(result.success){
            await markEmailAsVerified(email);

            const opened = await openCrmMembership(email, { createIfMissing: false });
            if (opened?.success) await startSession(opened.user);
        }
        return NextResponse.json(result,{ status: result.success ? 200 : 400 });
    }
    catch(error){
        return NextResponse.json({ message: "Error verifying OTP: "+error, success: false },{ status: 500 });
    }
}