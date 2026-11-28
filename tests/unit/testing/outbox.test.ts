import { afterEach, beforeEach, describe, expect, it } from "vitest";

import ConnectEmailClient from "@/emails/connectEmailClient";
import { clearOutbox, getOutbox } from "@/lib/testing/outbox";

describe("memory email transport", () => {
  const original = process.env.EMAIL_TRANSPORT;

  beforeEach(() => {
    process.env.EMAIL_TRANSPORT = "memory";
    clearOutbox();
  });

  afterEach(() => {
    process.env.EMAIL_TRANSPORT = original;
    clearOutbox();
  });

  it("captures a sent email in the outbox instead of sending it", async () => {
    const transporter = await ConnectEmailClient();
    expect(transporter).toBeDefined();

    await transporter!.sendMail({
      from: '"Alpha" <noreply@alpha.test>',
      to: "client@example.test",
      subject: "Devis DEV-2026-001",
      text: "Bonjour, voici votre devis.",
      html: "<p>Bonjour, voici votre devis.</p>",
      attachments: [{ filename: "devis.pdf", content: Buffer.from("%PDF-1.4"), contentType: "application/pdf" }],
    });

    const outbox = getOutbox();
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toEqual(["client@example.test"]);
    expect(outbox[0].from).toBe("noreply@alpha.test");
    expect(outbox[0].subject).toBe("Devis DEV-2026-001");
    expect(outbox[0].html).toContain("voici votre devis");
    expect(outbox[0].attachments[0]).toMatchObject({ filename: "devis.pdf", contentType: "application/pdf", size: 8 });
  });

  it("clearOutbox empties the outbox", async () => {
    const transporter = await ConnectEmailClient();
    await transporter!.sendMail({ from: "a@a.test", to: "b@b.test", subject: "x", text: "y" });
    expect(getOutbox()).toHaveLength(1);
    clearOutbox();
    expect(getOutbox()).toHaveLength(0);
  });

  it("does not use the memory transport when EMAIL_TRANSPORT is unset", async () => {
    delete process.env.EMAIL_TRANSPORT;
    const saved = { host: process.env.EMAIL_HOST, user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASSWORD };
    delete process.env.EMAIL_HOST;
    delete process.env.EMAIL_USER;
    delete process.env.EMAIL_PASSWORD;
    try {
      // Production path: without SMTP env vars it fails exactly as before (returns undefined).
      const transporter = await ConnectEmailClient();
      expect(transporter).toBeUndefined();
      expect(getOutbox()).toHaveLength(0);
    } finally {
      if (saved.host !== undefined) process.env.EMAIL_HOST = saved.host;
      if (saved.user !== undefined) process.env.EMAIL_USER = saved.user;
      if (saved.pass !== undefined) process.env.EMAIL_PASSWORD = saved.pass;
    }
  });
});
