import { NextRequest, NextResponse } from "next/server";

import ConnectDb from "@/db/connectDb";
import Quote from "@/db/models/Quote";
import QuoteSignature from "@/db/models/QuoteSignature";
import { resolveQuoteTenantScope } from "@/db/repository/quote";
import { renderQuotePdf } from "@/lib/pdf/render-quote";
import { scopedFilter } from "@/lib/tenant";
import { isTokenExpired } from "@/lib/tokens";

export const runtime = "nodejs";

interface RouteParams {
  params: Promise<{ token: string }>;
}

type TokenQuote = { _id: unknown; companyId?: unknown; user?: unknown; status?: string; signatureTokenExpiry?: Date | null };

/**
 * GET /api/sign/[token]/pdf?locale=fr|en (public, token), v3 I26: the quote PDF behind a signing link, the same
 * PDF as in the CRM (renderQuotePdf). Works while the link is open and, after signing, with the link that was used
 * (the signed copy). Unknown, expired or withdrawn links → 404 / 410; the company always comes from the quote.
 */
export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    await ConnectDb();
    const { token } = await params;
    if (!token || token.length < 16 || token.length > 200) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const locale: "en" | "fr" = request.nextUrl.searchParams.get("locale") === "en" ? "en" : "fr";

    let quote = (await Quote.findOne({ signatureToken: token }).select("_id companyId user status signatureTokenExpiry").lean()) as TokenQuote | null;
    if (quote) {
      if (quote.status === "draft") return NextResponse.json({ error: "link_no_longer_valid" }, { status: 410 });
      if (isTokenExpired(quote.signatureTokenExpiry ?? null)) return NextResponse.json({ error: "expired" }, { status: 410 });
    } else {
      const signature = await QuoteSignature.findOne({ token, isUsed: true }).select("quoteId companyId userId").lean<{ quoteId: unknown; companyId?: unknown; userId?: unknown } | null>();
      if (!signature) return NextResponse.json({ error: "not_found" }, { status: 404 });
      const scope = await resolveQuoteTenantScope({ companyId: (signature.companyId as string | null) ?? null, user: (signature.userId as string | null) ?? null });
      quote = scope ? ((await Quote.findOne(scopedFilter(scope, "user", { _id: signature.quoteId })).select("_id companyId user status").lean()) as TokenQuote | null) : null;
      if (!quote) return NextResponse.json({ error: "not_found" }, { status: 404 });
    }

    const scope = await resolveQuoteTenantScope({ companyId: (quote.companyId as string | null) ?? null, user: (quote.user as string | null) ?? null });
    if (!scope) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const rendered = await renderQuotePdf({ tenant: scope, companyId: String(scope.companyId), userId: String(quote.user), quoteId: String(quote._id), locale });
    if (!rendered) return NextResponse.json({ error: "not_found" }, { status: 404 });

    return new NextResponse(new Uint8Array(rendered.buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${rendered.fileName.replace(/[^\w.-]+/g, "_")}"`,
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (error) {
    console.error("[GET /api/sign/[token]/pdf]", error);
    return NextResponse.json({ error: "unknown" }, { status: 500 });
  }
}
