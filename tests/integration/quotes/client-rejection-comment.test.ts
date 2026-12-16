/**
 * Client report 16 Dec 2026: a client who refuses a quote on the signing page must give a reason; the CRM shows it
 * on the quote (detail API) and in the conversation.
 */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Quote from "@/db/models/Quote";
import { makeClient, makeCompany, makeQuote, makeUser, setCompanyOwner } from "@/tests/setup/factories";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

const session: { user: Record<string, unknown> | null } = { user: null };
vi.mock("@/utils/middlewares/useMe", () => {
  const getMe = async () => (session.user ? { success: true, message: "ok", user: session.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendQuoteRejectionNotification: vi.fn(async () => undefined),
}));

beforeAll(async () => {
  await startMongo();
});
afterAll(async () => {
  await stopMongo();
});
beforeEach(async () => {
  await clearDb();
});

describe("client refusal of a quote", () => {
  it("stores the reason and returns it on the quote detail", async () => {
    const company = await makeCompany({ name: "Bâti SARL" });
    const owner = await makeUser({ companyId: company._id, role: "administrator" });
    await setCompanyOwner(company._id, owner._id);
    const client = await makeClient({ userId: owner._id, companyId: company._id });
    const quote = await makeQuote({ userId: owner._id, companyId: company._id, client, status: "sent", sequence: 1 });
    const token = "reject-token-0001";
    await Quote.updateOne({ _id: quote._id }, { $set: { signatureToken: token, signatureTokenExpiry: new Date(Date.now() + 86_400_000) } });

    const { PATCH } = await import("@/app/api/sign/[token]/route");
    const response = await PATCH(
      new NextRequest(new URL(`/api/sign/${token}`, "http://localhost:3100"), {
        method: "PATCH",
        body: JSON.stringify({ comment: "  Le prix est trop élevé.  " }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ token }) }
    );
    expect(response.status).toBe(200);

    session.user = { id: String(owner._id), name: owner.name, email: owner.email, role: "administrator", companyId: String(company._id) };
    const { GET } = await import("@/app/api/quotes/[id]/route");
    const detail = await GET(new NextRequest(new URL(`/api/quotes/${quote._id}`, "http://localhost:3100")), { params: Promise.resolve({ id: String(quote._id) }) });
    const payload = (await detail.json()) as { data: { status: string; rejectionComment?: string | null; conversationMessages?: Array<{ role: string; text: string }> } };
    expect(payload.data.status).toBe("rejected");
    expect(payload.data.rejectionComment).toBe("Le prix est trop élevé.");
    expect(payload.data.conversationMessages?.[0]).toMatchObject({ role: "client", text: "Le prix est trop élevé." });
  });

  it("refuses a refusal without a reason (the signing page asks for one)", async () => {
    const company = await makeCompany({ name: "Bâti SARL" });
    const owner = await makeUser({ companyId: company._id, role: "administrator" });
    const client = await makeClient({ userId: owner._id, companyId: company._id });
    const quote = await makeQuote({ userId: owner._id, companyId: company._id, client, status: "sent", sequence: 2 });
    const token = "reject-token-0002";
    await Quote.updateOne({ _id: quote._id }, { $set: { signatureToken: token, signatureTokenExpiry: new Date(Date.now() + 86_400_000) } });

    const { PATCH } = await import("@/app/api/sign/[token]/route");
    const response = await PATCH(
      new NextRequest(new URL(`/api/sign/${token}`, "http://localhost:3100"), { method: "PATCH", body: JSON.stringify({ comment: " " }), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ token }) }
    );
    expect(response.status).toBe(400);
    const stored = await Quote.findById(quote._id).lean<{ status: string } | null>();
    expect(stored?.status).toBe("sent");
  });
});
