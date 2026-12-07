import { NextResponse,NextRequest } from "next/server";
import { createConnectionLog } from "@/db/repository/connection-log";
import { loginSchema } from "@/validators/auth.schema";
import { loginUser } from "@/db/repository/auth";
import { buildValidationError } from "@/utils/api/validation";
import { cookies } from "next/headers";
import { startSession } from "@/lib/session";
import { createI18nKey as i18nKey } from "@/lib/i18n/messages";
import { getClientIp } from "@/utils/api/request";
export async function POST(request: NextRequest) {
    try{
        const cookieStore = await cookies();
        const {email, password } = await request.json();
        const ipAddress = getClientIp(request);
        const userAgent = request.headers.get('user-agent');
        //validate input
        const validation = loginSchema.safeParse({ email, password });
        if (!validation.success) {
            return NextResponse.json(buildValidationError(validation.error), { status: 400 });
        }
       
        const result = await loginUser(email, password);
        if(result.success){
            await startSession(result.user);
            void createConnectionLog({
                userId: result.user.id,
                companyId: result.user.companyId,
                role: result.user.role,
                eventType: 'login_success',
                ipAddress,
                userAgent,
            });
            return NextResponse.json({
                message: result.message,
                success: true,
                isOnboardingComplete: result.user.isOnboardingComplete,
            });
        }
        cookieStore.delete("token");
        void createConnectionLog({
            role: null,
            eventType: 'login_failed',
            ipAddress,
            userAgent,
        });
        return NextResponse.json(result, { status: 401 });
    }
    catch(error){
        console.error("POST /api/(auth)/login failed", error);
        return NextResponse.json({ message: i18nKey("auth.loginError"), success: false }, { status: 500 });
    }
}