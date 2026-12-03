/**
 * M06/B6 (T2 "digest throttling"): a message from someone of the company in an external thread emails the thread's
 * active external participants — at most one email per participant per 15 minutes (fake Date), the next digest lists
 * what was written while throttled, revoked / expired / non-member participants are never emailed, concurrent posts
 * send one email, messages from externals or in internal threads send none. EN/FR by the company owner's locale;
 * display names only (never internal emails).
 */
import { mkdtemp, rm } from "fs/promises";
import os from "os";
import path from "path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as postRoute } from "@/app/api/projects/[id]/threads/[threadId]/messages/route";
import ExternalParticipant from "@/db/models/ExternalParticipant";
import { claimDigest } from "@/lib/chat/digest";
import { sendExternalDigestEmail } from "@/lib/email";
import { getOutbox } from "@/lib/testing/outbox";
import { clearDb, startMongo, stopMongo } from "@/tests/setup/mongo";

import { ctxOf, participant, request, seedChatTenant, session, thread, type ChatTenant } from "./helpers";

// The real email function, wrapped so one test can make a send fail.
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  return { ...actual, sendExternalDigestEmail: vi.fn(actual.sendExternalDigestEmail) };
});

vi.mock("@/utils/middlewares/useMe", async () => {
  const { session: current } = await import("./helpers");
  const getMe = async () => (current.user ? { success: true, message: "ok", user: current.user } : { success: false, message: "Unauthorized" });
  return { default: getMe, useMe: getMe };
});

let A: ChatTenant;
let storageDir = "";
const originalStorageDir = process.env.LOCAL_STORAGE_DIR;
const T0 = new Date("2026-12-02T09:00:00.000Z");
const minutes = (count: number) => new Date(T0.getTime() + count * 60_000);

const post = (threadId: string, body: string) =>
  postRoute(request(`http://localhost/api/projects/${A.projectId}/threads/${threadId}/messages`, "POST", { body }), ctxOf({ id: A.projectId, threadId }));
const mailsTo = (email: string) => getOutbox().filter((mail) => mail.to.includes(email));

beforeAll(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "roby-chat-digest-"));
  process.env.LOCAL_STORAGE_DIR = storageDir;
  await startMongo();
});

afterAll(async () => {
  await stopMongo();
  if (originalStorageDir === undefined) delete process.env.LOCAL_STORAGE_DIR;
  else process.env.LOCAL_STORAGE_DIR = originalStorageDir;
  await rm(storageDir, { recursive: true, force: true });
});

beforeEach(async () => {
  await clearDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  A = await seedChatTenant("Alpha", { ownerLocale: "fr" });
  session.user = A.users.manager;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("external digest emails", () => {
  it("one email per participant per 15 minutes; the next one lists what was written meanwhile", async () => {
    const active = await participant(A);
    const external = await thread(A, "external", { title: "Suivi client", externalParticipantIds: [active.row._id] });
    const threadId = String(external._id);

    expect((await post(threadId, "Premier message")).status).toBe(201);
    expect(mailsTo(active.row.email)).toHaveLength(1);
    const first = mailsTo(active.row.email)[0];
    expect(first.subject).toBe("Nouveaux messages de Alpha concernant Alpha Site");
    expect(first.text).toContain("Suivi client · Alpha manager: Premier message");
    expect(first.text).not.toContain(A.users.manager.email);
    expect(first.text).not.toContain("/external/");

    vi.setSystemTime(minutes(5));
    expect((await post(threadId, "Deuxième message")).status).toBe(201);
    vi.setSystemTime(minutes(14));
    expect((await post(threadId, "Troisième message")).status).toBe(201);
    expect(mailsTo(active.row.email)).toHaveLength(1);

    vi.setSystemTime(minutes(15));
    expect((await post(threadId, "Quatrième message")).status).toBe(201);
    const mails = mailsTo(active.row.email);
    expect(mails).toHaveLength(2);
    expect(mails[1].text).toContain("Deuxième message");
    expect(mails[1].text).toContain("Troisième message");
    expect(mails[1].text).toContain("Quatrième message");
    expect(mails[1].text).not.toContain("Premier message");
    const stored = await ExternalParticipant.findOne({ _id: active.row._id }).lean<{ lastEmailedAt: Date }>();
    expect(stored?.lastEmailedAt.toISOString()).toBe(minutes(15).toISOString());
  });

  it("never emails revoked, expired or non-member participants", async () => {
    const member = await participant(A);
    const revoked = await participant(A, { revokedAt: minutes(-60) });
    const expired = await participant(A, { tokenExpiresAt: minutes(-1) });
    const notMember = await participant(A);
    const external = await thread(A, "external", { externalParticipantIds: [member.row._id, revoked.row._id, expired.row._id] });
    expect((await post(String(external._id), "Hello")).status).toBe(201);
    expect(mailsTo(member.row.email)).toHaveLength(1);
    expect(mailsTo(revoked.row.email)).toHaveLength(0);
    expect(mailsTo(expired.row.email)).toHaveLength(0);
    expect(mailsTo(notMember.row.email)).toHaveLength(0);
  });

  it("internal threads never email externals", async () => {
    const guest = await participant(A);
    const internal = await thread(A, "internal");
    expect((await post(String(internal._id), "Team only")).status).toBe(201);
    expect(mailsTo(guest.row.email)).toHaveLength(0);
  });

  it("5 concurrent posts send exactly one email", async () => {
    const guest = await participant(A);
    const external = await thread(A, "external", { externalParticipantIds: [guest.row._id] });
    const responses = await Promise.all(Array.from({ length: 5 }, (_, index) => post(String(external._id), `Parallel ${index}`)));
    expect(responses.map((response) => response.status)).toEqual(Array(5).fill(201));
    expect(mailsTo(guest.row.email)).toHaveLength(1);
  });

  it("claimDigest: one winner among concurrent claims; due again after 15 minutes", async () => {
    const guest = await participant(A);
    const claims = await Promise.all(Array.from({ length: 8 }, () => claimDigest(guest.row._id, A.companyId, T0)));
    expect(claims.filter((claim) => claim.claimed)).toHaveLength(1);
    expect((await claimDigest(guest.row._id, A.companyId, minutes(14))).claimed).toBe(false);
    expect(await claimDigest(guest.row._id, A.companyId, minutes(15))).toEqual({ claimed: true, previous: T0 });
  });

  it("a failed send releases the claim: the next message emails at once, the post itself succeeds", async () => {
    const guest = await participant(A);
    const external = await thread(A, "external", { externalParticipantIds: [guest.row._id] });
    vi.mocked(sendExternalDigestEmail).mockRejectedValueOnce(new Error("SMTP down"));
    expect((await post(String(external._id), "Lost email")).status).toBe(201);
    expect(mailsTo(guest.row.email)).toHaveLength(0);
    expect((await ExternalParticipant.findOne({ _id: guest.row._id }).lean<{ lastEmailedAt: Date | null }>())?.lastEmailedAt).toBeNull();
    vi.setSystemTime(minutes(1));
    expect((await post(String(external._id), "Second try")).status).toBe(201);
    const mails = mailsTo(guest.row.email);
    expect(mails).toHaveLength(1);
    expect(mails[0].text).toContain("Lost email");
    expect(mails[0].text).toContain("Second try");
  });

  it("English owner → English digest", async () => {
    const tenant = await seedChatTenant("Gamma", { ownerLocale: "en" });
    const guest = await participant(tenant);
    const external = await thread(tenant, "external", { externalParticipantIds: [guest.row._id] });
    session.user = tenant.users.manager;
    const response = await postRoute(request(`http://localhost/api/projects/${tenant.projectId}/threads/${String(external._id)}/messages`, "POST", { body: "Hi" }), ctxOf({ id: tenant.projectId, threadId: String(external._id) }));
    expect(response.status).toBe(201);
    expect(mailsTo(guest.row.email)[0].subject).toBe("New messages from Gamma about Gamma Site");
  });
});
